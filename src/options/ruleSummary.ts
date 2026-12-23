import { tr } from '../shared/i18n';
import { DEFAULT_TAG_RULES, hasTagRuleCondition, ruleDisplayName } from '../shared/tagEngine';
import type { TagRule } from '../shared/types';

/**
 * Plain-language descriptions for built-in preset rules so everyday users
 * never have to read raw regular expressions just to understand what a rule does.
 */
const PRESET_DESCRIPTIONS: Record<string, string> = {
  get 'rule-ones-bug'() { return tr("ONES 缺陷详情页（按页面内容识别）"); },
  get 'rule-ones-req'() { return tr("ONES 需求 / 任务详情页（按页面内容识别）"); },
  get 'rule-ones-general'() { return tr("ONES 其他页面"); },
  get 'rule-figma'() { return tr("Figma 设计稿、原型与白板（figma.com）"); },
  get 'rule-gitlab'() { return tr("GitHub 与 GitLab 代码仓库"); },
};

/**
 * Extract readable hostnames from a URL regex pattern as a friendly fallback
 * when a rule is user-created or modified.
 */
function extractReadableDomains(pattern: string): string[] {
  const unescaped = pattern.replace(/\\\./g, '.');
  const matches = unescaped.match(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/gi) ?? [];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const host of matches) {
    const lower = host.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    unique.push(lower);
  }
  return unique;
}

export function describeTagRule(rule: TagRule): string {
  if (!hasTagRuleCondition(rule)) {
    return tr("暂不生效，请填写匹配网址或页面文本关键词");
  }
  const pattern = rule.urlPattern?.trim() ?? '';
  if (rule.matchMode === 'host') return tr("整个域名（不含子域名）");
  const hasDom = Boolean(rule.domTextPattern?.trim());
  if (!pattern && hasDom && !rule.titlePattern) return tr("匹配页面内容「{0}」", rule.domTextPattern);
  if (!pattern && hasDom) return tr("匹配标题「{0}」和页面内容「{1}」", rule.titlePattern, rule.domTextPattern);
  if (!pattern && !hasDom) return tr("匹配标题「{0}」", rule.titlePattern);

  // Use curated plain-Chinese description for unmodified built-in presets
  if (typeof rule.description === 'string' && rule.description) return rule.description;
  const preset = DEFAULT_TAG_RULES.find(r => r.id === rule.id);
  if (preset && preset.urlPattern === pattern && preset.domTextPattern === rule.domTextPattern &&
      preset.domSelector === rule.domSelector && !rule.titlePattern && PRESET_DESCRIPTIONS[rule.id]) {
    return PRESET_DESCRIPTIONS[rule.id];
  }

  if (rule.titlePattern) return tr("匹配网址和标题「{0}」{1}", rule.titlePattern, hasDom ? tr("（含页面内容识别）") : '');
  const domains = extractReadableDomains(pattern);
  if (domains.length > 0) {
    const preview =
      domains.length <= 3
        ? domains.join('、')
        : tr("{0} 等 {1} 个站点", domains.slice(0, 3).join('、'), domains.length);
    return hasDom ? tr("匹配 {0}（含页面内容识别）", preview) : tr("匹配 {0}", preview);
  }

  const compact = pattern.length > 44 ? `${pattern.slice(0, 44)}…` : pattern;
  return hasDom ? tr("自定义规则：{0}", compact || tr("页面内容")) : tr("匹配网址含「{0}」", compact);
}

export function matchesTagRuleQuery(rule: TagRule, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (ruleDisplayName(rule).toLowerCase().includes(q)) return true;
  if (describeTagRule(rule).toLowerCase().includes(q)) return true;
  return [rule.urlPattern, rule.titlePattern, rule.domTextPattern, rule.domSelector].some(value => value?.toLowerCase().includes(q));
}
