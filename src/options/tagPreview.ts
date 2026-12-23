import { tr } from '../shared/i18n';
import { evaluateTagRules, getCandidateDomRules, ruleNeedsDomCheck } from '../shared/tagEngine';
import type { TabNode, TagRule } from '../shared/types';
import { sameConditions } from './tagSuggestions';

export function putRule(rules: TagRule[], draft: TagRule, before?: string) {
  const list = rules.filter((r) => r.id !== draft.id);
  const index = rules.findIndex((r) => r.id === (before || draft.id));
  list.splice(index < 0 ? list.length : index, 0, draft);
  return list;
}

export function matchingPages(draft: TagRule, tabs: TabNode[]) {
  const rules = [{ ...draft, enabled: true }];
  const dom = new Set([draft.id]);
  return tabs.filter((t) => evaluateTagRules(t.url, t.title, rules, dom));
}

export function previewRule(rules: TagRule[], draft: TagRule, tabs: TabNode[], examples: URL[], promote: boolean) {
  const original = rules.find((r) => draft.id === r.id);
  const index = rules.findIndex((r) => draft.id === r.id);
  const prior = index < 0 ? rules : rules.slice(0, index);
  const test = { ...draft, enabled: true };
  const candidates = matchingPages(draft, tabs);
  const hits = new Set(candidates.map((t) => t.autoTag?.ruleId));
  const conflict = prior.find(
    (r) =>
      r.enabled &&
      (hits.has(r.id) ||
        candidates.some((t) => evaluateTagRules(t.url, t.title, [r])) ||
        (!r.titlePattern && examples.some((u) => evaluateTagRules(u.href, '', [r])))),
  );
  const before = promote ? conflict?.id : undefined;
  const order = putRule(rules, draft, before);
  const preceding = order.slice(0, order.indexOf(draft));
  const rows = candidates.map((tab) => {
    const { url, title } = tab;
    const dom = new Set<string>();
    if (tab.autoTag?.ruleId && (tab.autoTag.ruleId !== draft.id || (original && sameConditions(original, draft))))
      dom.add(tab.autoTag.ruleId);
    const priorHit = evaluateTagRules(url, title, preceding, dom);
    const reason = !draft.enabled
      ? tr("未启用")
      : tab.manualTag
        ? tr("手动标签")
        : priorHit
          ? tr("优先匹配「") + priorHit.label + '」'
          : (ruleNeedsDomCheck(test) && !dom.has(test.id)) ||
              getCandidateDomRules(url, title, preceding).some(
                (r) => !dom.has(r.id) && tab.autoTag?.ruleId !== draft.id,
              )
            ? tr("待核对页面内容")
            : '';
    return { tab, reason };
  });
  return { rows, before, conflict };
}
