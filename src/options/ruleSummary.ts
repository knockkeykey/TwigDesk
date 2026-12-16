import { hasTagRuleCondition } from '../shared/tagEngine';
import type { TagRule } from '../shared/types';

/**
 * Plain-language descriptions for built-in preset rules so everyday users
 * never have to read raw regular expressions just to understand what a rule does.
 */
const PRESET_DESCRIPTIONS: Record<string, string> = {
  'rule-ones-bug': 'ONES 缺陷详情页（按页面内容识别）',
  'rule-ones-subtask': 'ONES 子任务详情页（按页面内容识别）',
  'rule-ones-req': 'ONES 需求 / 任务详情页（按页面内容识别）',
  'rule-ones-general': 'ONES 其他页面（ones.cn）',
  'rule-github-pr': 'GitHub Pull Request 页面',
  'rule-gitlab-mr': 'GitLab Merge Request 页面',
  'rule-code-issue': 'GitHub / GitLab Issue 页面',
  'rule-code-release': 'GitHub / GitLab 发布与版本页',
  'rule-code-ci': 'GitHub Actions / GitLab 流水线',
  'rule-figjam': 'Figma FigJam 白板',
  'rule-creator-studio': 'B 站创作中心、YouTube Studio',
  'rule-office-sheets': '飞书、Google、腾讯在线表格',
  'rule-office-slides': '飞书、Google、腾讯演示文稿',
  'rule-office-calendar': '飞书日历、Google 日历',
  'rule-office-document': '飞书、Google、腾讯在线文档',
  'rule-ai-chat': 'ChatGPT、Claude、Gemini、DeepSeek、Kimi 等 12 个 AI 站点',
  'rule-ai-creation': '即梦、可灵、Midjourney、Runway、Suno 等 AI 创作工具',
  'rule-tech-docs': 'MDN、React、Vue、Python、Chrome、OpenAI 等技术文档',
  'rule-tech-community': '掘金、Stack Overflow、V2EX、CSDN、思否等技术社区',
  'rule-model-resources': 'Hugging Face、魔搭、Civitai 模型站',
  'rule-deployment': 'Vercel、Netlify、Cloudflare 部署控制台',
  'rule-cloud-services': '阿里云、腾讯云、AWS、Google Cloud 控制台',
  'rule-online-docs': 'Notion、语雀、石墨文档、飞书知识库、Google Docs',
  'rule-project-management': 'Jira、Linear、Trello、Asana、Teambition',
  'rule-design-tools': 'Canva、稿定设计、即时设计、MasterGo、ProcessOn',
  'rule-design-inspiration': 'Dribbble、Behance、站酷、花瓣、Pinterest',
  'rule-image-assets': 'Unsplash、Pexels、Pixabay、Iconfont、IconPark',
  'rule-video': 'YouTube、抖音、快手、优酷、爱奇艺、腾讯视频',
  'rule-music-podcasts': '网易云音乐、QQ 音乐、Spotify、小宇宙、喜马拉雅',
  'rule-social-community': '小红书、微博、X (Twitter)、Reddit、豆瓣',
  'rule-qa-encyclopedia': '知乎、Quora、百度百科、维基百科',
  'rule-news': '36 氪、虎嗅、少数派、IT 之家、澎湃新闻',
  'rule-search': '百度、Google、Bing、搜狗搜索结果页',
  'rule-shopping': '淘宝、天猫、京东、拼多多、Amazon、闲鱼',
  'rule-email': 'Gmail、Outlook、QQ 邮箱、网易邮箱',
  'rule-learning': 'Coursera、Udemy、中国大学 MOOC、学堂在线',
  'rule-jobs': 'BOSS 直聘、智联招聘、前程无忧、拉勾、LinkedIn 职位',
  'rule-travel-maps': '高德、百度、Google 地图，12306、携程、去哪儿',
  'rule-figma': 'Figma 设计稿、原型与白板（figma.com）',
  'rule-gitlab': 'GitHub 与 GitLab 代码仓库',
  'rule-bilibili': '哔哩哔哩（bilibili.com）',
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
  const hasDom = Boolean(rule.domTextPattern?.trim());
  if (!pattern && !hasDom) return `匹配标题「${rule.titlePattern}」`;

  // Use curated plain-Chinese description for unmodified built-in presets
  if (PRESET_DESCRIPTIONS[rule.id]) {
    return PRESET_DESCRIPTIONS[rule.id];
  }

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
  if (rule.urlPattern?.toLowerCase().includes(q)) return true;
  return false;
}
