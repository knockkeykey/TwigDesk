import { tr } from './i18n';
import type { TabNode } from './types';

export const titleSources = {
  get title() { return tr("网页原标题"); }, get site() { return tr("域名与有效路径"); }, get query() { return tr("搜索关键词"); },
  get headings() { return tr("网页主标题与副标题"); }, get meta() { return tr("网页摘要与分享信息"); }, get specific() { return tr("网站专属信息"); },
  get excerpt() { return tr("正文核心片段"); }, get workspace() { return tr("工作区名称"); }, get parent() { return tr("父级网页标题"); }, get tag() { return tr("已有标签"); },
};
export type Sources = Record<keyof typeof titleSources, boolean>;
export type TitleConfig = {
  enabled: boolean; automatic: boolean; distinguish: boolean; sources: Sources;
  excluded: string[]; preference: string; limit: number; budget: number;
};
export function normalizeDomain(input: string) {
  try {
    const host = input.trim().replace(/^\*\./, '').replace(/\.$/, '');
    if (!host || /[\s/?#@:\\]/.test(host)) return '';
    return new URL('https://' + host).hostname;
  } catch { return ''; }
}

export function titleConfig(input?: Partial<TitleConfig>): TitleConfig {
  const sources = {} as Sources;
  for (const name of Object.keys(titleSources) as (keyof Sources)[]) sources[name] = input?.sources?.[name] !== false;
  return {
    enabled: input?.enabled !== false, automatic: input?.automatic !== false, distinguish: input?.distinguish !== false,
    sources, excluded: Array.isArray(input?.excluded)
      ? [...new Set(input.excluded.filter(x => typeof x === 'string').map(normalizeDomain).filter(Boolean))] : [],
    preference: typeof input?.preference === 'string' ? input.preference.trim().slice(0, 500) : '',
    limit: Number.isSafeInteger(input?.limit) ? Math.max(0, input!.limit!) : 0,
    budget: Number.isSafeInteger(input?.budget) ? Math.max(100, Math.min(input!.budget!, 600)) : 600,
  };
}

export function allowedUrl(raw: string, excluded: string[]) {
  try {
    const url = new URL(raw);
    const host = url.hostname.replace(/\.$/, '');
    if (!/^https?:$/.test(url.protocol) || url.username || url.password ||
        /^(?:127\.|0\.0\.0\.0$|\[::1\]$)|(?:^|\.)localhost$/.test(host) ||
        /(?:^|\.)(?:paypal\.com|alipay\.com|stripe\.com|bank|banking|pay|payment|checkout)(?:\.|$)/i.test(host) ||
        excluded.some(d => host === d || host.endsWith('.' + d))) return;
    return url;
  } catch { return; }
}

export type TitlePage = Pick<TabNode, 'url' | 'title'>;
export const unread = (title: string) => title.match(/^[（(]\d+\+?[)）]\s*/)?.[0] ?? '';
export const stableTitle = (title: string) => title.slice(unread(title).length)
  .replace(/^(?:▶\s*)?\d{1,2}:\d{2}(?:\s*\/\s*\d{1,2}:\d{2})?\s*[-|·]\s*/, '')
  .replace(/\s+/g, ' ').trim();

// Local comparison only. The identity (including query/fragment) is never sent to the model.
export function pageIdentity(page: TitlePage) {
  try {
    const url = new URL(page.url);
    for (const key of [...url.searchParams.keys()]) if (/^(utm_.*|gclid|fbclid)$/i.test(key)) url.searchParams.delete(key);
    url.searchParams.sort();
    return JSON.stringify([url.href, stableTitle(page.title)]);
  } catch { return ''; }
}

export type TitleRecord = {
  key: string; lastUsed: number; ai?: string; variant?: string; custom?: string; original?: boolean;
};
export type TitleBackup = { version: 1; config: Partial<TitleConfig>; records: TitleRecord[] };
export const pointLabels = {
  get snapshot() { return tr("手动快照"); }, get edit() { return tr("修改标题前"); }, get generate() { return tr("重新生成前"); }, get original() { return tr("保留原标题前"); },
  get settings() { return tr("更改设置前"); }, get clear() { return tr("清空缓存前"); }, get clean() { return tr("清理缓存前"); }, get import() { return tr("导入前"); }, get recover() { return tr("恢复前"); },
} as const;
export type TitlePoint = { id: string; time: number; reason: keyof typeof pointLabels; count: number };
export type TitleRow = { identity: string; display?: string; ai?: string; custom?: string; original?: boolean };
export type TitleView = {
  points: TitlePoint[]; config: TitleConfig; rows: Record<number, TitleRow>; decided: boolean; error: string;
  total: number; excluded: number; pending: number; cached: number; bytes: number;
  usage: { day: string; generated: number; hits: number; tokens: number; charged: number };
  progress: { total: number; done: number; failed: number; paused: boolean };
};
export type TitleAction =
  | { kind: 'view' | 'pause' | 'resume' | 'cancel' | 'decline' | 'clear' | 'clean' }
  | { kind: 'settings'; config: TitleConfig; confirm?: boolean }
  | { kind: 'snapshot' | 'forgetPoints' }
  | { kind: 'recover'; id: string }
  | { kind: 'priority'; ids: number[] }
  | { kind: 'batch'; workspaceId?: string | null; windowId?: number }
  | { kind: 'edit' | 'generate' | 'original'; tabId: number; identity: string; text?: string };
export const TITLE_CHANNEL = 'TABSPACE_AI_TITLES';
export const TITLE_REFRESH = 'TABSPACE_TITLE_REFRESH';

export function displayTitles(tabs: TabNode[], view?: TitleView) {
  const titles = new Map<number, string>();
  if (view?.config.enabled) for (const tab of tabs) {
    const row = view.rows[tab.tabId];
    if (row?.display && row.identity === pageIdentity(tab)) titles.set(tab.tabId, row.custom || (row.ai ? unread(tab.title) + stableTitle(row.ai) : row.display));
  }
  return titles;
}
