import type { SmartGroupRule, TagBadge, TagRule } from './types';

export const LEGACY_ONES_ISSUE_URL_PATTERN = 'ones\\.cn/.*issue/';
export const ONES_ISSUE_URL_PATTERN = 'ones\\.cn/(?!.*[?&]isHideDialog=1(?:[&#]|$)).*issue/';
export const ONES_ISSUE_TYPE_DOM_SELECTOR = '.base-task-detail-form a[href*="issueTypeUUID="]';

export const TAG_RULE_CATALOG_VERSION = 3;

// Anchor the host so a domain in a path, query, or lookalike hostname cannot match.
function sitePattern(domains: string[], path = '(?:[/?#]|$)'): string {
  const hosts = domains.map((domain) => domain.replace(/\./g, '\\.')).join('|');
  return `^https?://(?:[a-z\\d-]+\\.)*(?:${hosts})(?::\\d+)?${path}`;
}

const GITLAB_URL = '^https?://(?:[a-z\\d-]+\\.)*gitlab(?:\\.[a-z\\d-]+)+(?::\\d+)?';

export const DEFAULT_TAG_RULES: TagRule[] = [
  {
    id: 'rule-ones-bug',
    name: 'ones-缺陷',
    tone: 'deep',
    enabled: true,
    urlPattern: ONES_ISSUE_URL_PATTERN,
    domSelector: ONES_ISSUE_TYPE_DOM_SELECTOR,
    domTextPattern: '(缺陷|Bug|BUG)',
  },
  {
    id: 'rule-ones-req',
    name: 'ones-需求',
    tone: 'medium',
    enabled: true,
    urlPattern: ONES_ISSUE_URL_PATTERN,
    domSelector: ONES_ISSUE_TYPE_DOM_SELECTOR,
    domTextPattern: '(需求|任务|故事|Story|Task)',
  },
  {
    id: 'rule-ones-general',
    name: 'ONES',
    tone: 'soft',
    enabled: true,
    urlPattern: 'ones\\.cn',
    domSelector: '',
    domTextPattern: '',
  },
  {
    id: 'rule-figma',
    name: '设计稿',
    tone: 'soft',
    enabled: true,
    urlPattern: 'figma\\.com/(design|file|proto|board)',
    domSelector: '',
    domTextPattern: '',
  },
  {
    id: 'rule-gitlab',
    name: '代码',
    tone: 'medium',
    enabled: true,
    urlPattern: `(?:${sitePattern(['github.com'])}|${GITLAB_URL}(?:[/?#]|$))`,
    domSelector: '',
    domTextPattern: '',
  },
  {
    id: 'rule-bilibili',
    name: '哔哩哔哩',
    tone: 'subtle',
    enabled: true,
    urlPattern: 'bilibili\\.com',
    domSelector: '',
    domTextPattern: '',
  },
];

export const DEFAULT_SMART_GROUP_RULES: SmartGroupRule[] = [
  {
    id: 'sg-ones',
    name: 'ONES',
    enabled: true,
    tagRuleIds: ['rule-ones-bug', 'rule-ones-req', 'rule-ones-general'],
  },
  {
    id: 'sg-figma',
    name: '设计稿',
    enabled: true,
    tagRuleIds: ['rule-figma'],
  },
  {
    id: 'sg-code',
    name: '代码仓库',
    enabled: true,
    tagRuleIds: ['rule-gitlab'],
  },
  {
    id: 'sg-bilibili',
    name: '哔哩哔哩',
    enabled: true,
    tagRuleIds: ['rule-bilibili'],
  },
];

export function deriveSmartGroupRulesFromTagRules(rules: TagRule[]): SmartGroupRule[] {
  const buckets = new Map<string, SmartGroupRule>();
  for (const rule of rules) {
    if (rule.enableSmartGroup === false) continue;
    const groupName = (rule.smartGroupName || rule.name).trim();
    if (!groupName) continue;
    const existing = buckets.get(groupName);
    if (existing) {
      if (!existing.tagRuleIds.includes(rule.id)) {
        existing.tagRuleIds.push(rule.id);
      }
    } else {
      buckets.set(groupName, {
        id: `sg_${buckets.size + 1}_${rule.id}`,
        name: groupName,
        enabled: true,
        tagRuleIds: [rule.id],
      });
    }
  }
  return Array.from(buckets.values());
}

function testPattern(pattern: string | undefined, value: string): boolean {
  if (!pattern || !pattern.trim()) return true;
  try {
    return new RegExp(pattern, 'i').test(value);
  } catch {
    return value.toLowerCase().includes(pattern.toLowerCase());
  }
}

export function hasTagRuleCondition(rule: TagRule): boolean {
  // A selector only scopes the text search. It isn't a match condition on its own.
  return Boolean(rule.urlPattern?.trim() || rule.titlePattern?.trim() || rule.domTextPattern?.trim());
}

export function ruleNeedsDomCheck(rule: TagRule): boolean {
  return Boolean(rule.enabled && rule.domTextPattern && rule.domTextPattern.trim());
}

/**
 * Evaluate URL + title rules synchronously.
 * Rules that require DOM checks are skipped here unless `domMatches` is provided.
 */
export function evaluateTagRules(
  url: string,
  title: string,
  rules: TagRule[],
  domMatchedRuleIds?: Set<string>
): TagBadge | null {
  for (const rule of rules) {
    if (!rule.enabled || !hasTagRuleCondition(rule)) continue;
    if (!testPattern(rule.urlPattern, url)) continue;
    if (!testPattern(rule.titlePattern, title)) continue;

    if (ruleNeedsDomCheck(rule)) {
      if (!domMatchedRuleIds || !domMatchedRuleIds.has(rule.id)) {
        continue;
      }
    }

    return {
      label: rule.name,
      tone: rule.tone,
      ruleId: rule.id,
    };
  }
  return null;
}

/**
 * Return enabled DOM rules whose URL & title already match, so we only query
 * the content script when needed.
 */
export function getCandidateDomRules(
  url: string,
  title: string,
  rules: TagRule[]
): Array<{ id: string; domSelector?: string; domTextPattern: string }> {
  const candidates: Array<{ id: string; domSelector?: string; domTextPattern: string }> = [];
  for (const rule of rules) {
    if (!ruleNeedsDomCheck(rule)) continue;
    if (!testPattern(rule.urlPattern, url)) continue;
    if (!testPattern(rule.titlePattern, title)) continue;
    candidates.push({
      id: rule.id,
      domSelector: rule.domSelector,
      domTextPattern: rule.domTextPattern!,
    });
  }
  return candidates;
}

export function getEffectiveTag(tab: {
  manualTag: TagBadge | null;
  autoTag: TagBadge | null;
  domainTag?: TagBadge | null;
}): TagBadge | null {
  return tab.manualTag ?? tab.domainTag ?? tab.autoTag;
}
