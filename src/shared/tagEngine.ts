import { tr } from './i18n';
import { getTagHost } from './domainTagging';
import type { SmartGroupRule, TagBadge, TagRule } from './types';

export const LEGACY_ONES_ISSUE_URL_PATTERN = 'ones\\.cn/.*issue/';
export const ONES_ISSUE_URL_PATTERN = 'ones\\.cn/(?!.*[?&]isHideDialog=1(?:[&#]|$)).*issue/';
export const ONES_ISSUE_TYPE_DOM_SELECTOR = '.base-task-detail-form a[href*="issueTypeUUID="]';

export interface DomTagResult {
  url: string;
  matchedIds: string[];
  // Older content scripts only reported matches. No page text leaves the tab.
  emptySelectorIds?: string[];
}

export const TAG_RULE_CATALOG_VERSION = 4;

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
];

// Keep built-in names stable in saved rules. Only translate an unchanged preset
// with the matching ID, never a user-created tag that happens to use the same name.
const presetNames = new Map([...DEFAULT_TAG_RULES, ...DEFAULT_SMART_GROUP_RULES].map(rule => [rule.id, rule.name]));
export function ruleDisplayName(rule: { id: string; name: string }) {
  return presetNames.get(rule.id) === rule.name ? tr(rule.name) : rule.name;
}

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
  if (rule.matchMode === 'host') return Boolean(rule.urlPattern?.trim());
  // A selector only scopes the text search. It isn't a match condition on its own.
  return Boolean(rule.urlPattern?.trim() || rule.titlePattern?.trim() || rule.domTextPattern?.trim());
}

export function ruleNeedsDomCheck(rule: TagRule): boolean {
  return rule.matchMode !== 'host' && Boolean(rule.enabled && rule.domTextPattern && rule.domTextPattern.trim());
}

// A matching synchronous rule ends the search, including any lower-priority page reads.
function* matchingRules(url: string, title: string, rules: TagRule[]) {
  let host: string | null | undefined;
  for (const rule of rules) {
    if (!rule.enabled || !hasTagRuleCondition(rule)) continue;
    if (rule.matchMode === 'host') {
      if (host === undefined) host = getTagHost(url);
      if (host !== rule.urlPattern) continue;
    } else if (!testPattern(rule.urlPattern, url) || !testPattern(rule.titlePattern, title)) continue;

    yield rule;
    if (!ruleNeedsDomCheck(rule)) break;
  }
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
  for (const rule of matchingRules(url, title, rules)) {
    if (ruleNeedsDomCheck(rule) && !domMatchedRuleIds?.has(rule.id)) continue;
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
  for (const rule of matchingRules(url, title, rules)) {
    if (!ruleNeedsDomCheck(rule)) break;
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
}): TagBadge | null {
  return tab.manualTag ?? tab.autoTag;
}
