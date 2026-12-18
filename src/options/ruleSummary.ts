import { DEFAULT_TAG_RULES, hasTagRuleCondition } from '../shared/tagEngine';
import type { TagRule } from '../shared/types';

/**
 * Plain-language descriptions for built-in preset rules so everyday users
 * never have to read raw regular expressions just to understand what a rule does.
 */
const PRESET_DESCRIPTIONS: Record<string, string> = {
  'rule-ones-bug': 'ONES 缺陷详情页（按页面内容识别）',
  'rule-ones-req': 'ONES 需求 / 任务详情页（按页面内容识别）',
  'rule-ones-general': 'ONES 其他页面',
  'rule-figma': 'Figma 设计稿、原型与白板（figma.com）',
  'rule-gitlab': 'GitHub 与 GitLab 代码仓库',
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
    return '暂不生效，请填写匹配网址或页面文本关键词';
  }
  const pattern = rule.urlPattern?.trim() ?? '';
  if (rule.matchMode === 'host') return '整个域名（不含子域名）';
  const hasDom = Boolean(rule.domTextPattern?.trim());
  if (!pattern && hasDom && !rule.titlePattern) return `匹配页面内容「${rule.domTextPattern}」`;
  if (!pattern && hasDom) return `匹配标题「${rule.titlePattern}」和页面内容「${rule.domTextPattern}」`;
  if (!pattern && !hasDom) return `匹配标题「${rule.titlePattern}」`;

  // Use curated plain-Chinese description for unmodified built-in presets
  if (typeof rule.description === 'string' && rule.description) return rule.description;
  const preset = DEFAULT_TAG_RULES.find(r => r.id === rule.id);
  if (preset && preset.urlPattern === pattern && preset.domTextPattern === rule.domTextPattern &&
      preset.domSelector === rule.domSelector && !rule.titlePattern && PRESET_DESCRIPTIONS[rule.id]) {
    return PRESET_DESCRIPTIONS[rule.id];
  }

  if (rule.titlePattern) return `匹配网址和标题「${rule.titlePattern}」${hasDom ? '（含页面内容识别）' : ''}`;
  const domains = extractReadableDomains(pattern);
  if (domains.length > 0) {
    const preview =
      domains.length <= 3
        ? domains.join('、')
        : `${domains.slice(0, 3).join('、')} 等 ${domains.length} 个站点`;
    return hasDom ? `匹配 ${preview}（含页面内容识别）` : `匹配 ${preview}`;
  }

  const compact = pattern.length > 44 ? `${pattern.slice(0, 44)}…` : pattern;
  return hasDom ? `自定义规则：${compact || '页面内容'}` : `匹配网址含「${compact}」`;
}

export function matchesTagRuleQuery(rule: TagRule, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if (rule.name.toLowerCase().includes(q)) return true;
  if (describeTagRule(rule).toLowerCase().includes(q)) return true;
  return [rule.urlPattern, rule.titlePattern, rule.domTextPattern, rule.domSelector].some(value => value?.toLowerCase().includes(q));
}
