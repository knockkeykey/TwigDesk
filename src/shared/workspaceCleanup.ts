import type {
  CleanupCandidate,
  CleanupProtectReason,
  ProtectedTabInfo,
  Settings,
  TabNode,
  WorkspaceCleanupPlan,
} from './types';
import { getCanonicalUrlKey } from './url';

const EPHEMERAL_URLS = new Set([
  'about:blank',
  'chrome://newtab/',
  'chrome://newtab',
  'edge://newtab/',
  'edge://newtab',
]);

const ERROR_TITLE_PATTERNS = [
  /^404\b/i,
  /\b404\s*(not\s*found|error)?\b/i,
  /page\s+not\s+found/i,
  /无法访问此网站/,
  /找不到网页/,
  /页面不存在/,
  /err_name_not_resolved/i,
  /this site can['’]t be reached/i,
];

function isEphemeralTab(tab: TabNode): string | null {
  const url = (tab.url || '').trim();
  const lowerUrl = url.toLowerCase();
  if (!url || EPHEMERAL_URLS.has(lowerUrl)) {
    return '空白页';
  }
  if (lowerUrl.startsWith('chrome-error://')) {
    return '加载失败';
  }
  try {
    const u = new URL(url);
    const path = u.pathname.toLowerCase();
    if (
      /\/(oauth|auth|sso|login)\d*\/callback/.test(path) ||
      (path.includes('callback') && (u.searchParams.has('code') || u.searchParams.has('state')))
    ) {
      return '登录回调';
    }
  } catch {
    // ignore invalid url
  }
  const title = (tab.title || '').trim();
  if (title && ERROR_TITLE_PATTERNS.some((re) => re.test(title))) {
    return '页面异常 (404)';
  }
  return null;
}

function isSearchResultTab(tab: TabNode): string | null {
  try {
    const u = new URL(tab.url);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    const path = u.pathname.toLowerCase();

    if (host.startsWith('google.') && path === '/search' && u.searchParams.has('q')) {
      return 'Google 搜索结果页';
    }
    if ((host === 'bing.com' || host.endsWith('.bing.com')) && path === '/search' && u.searchParams.has('q')) {
      return 'Bing 搜索结果页';
    }
    if (host === 'baidu.com' && path === '/s' && (u.searchParams.has('wd') || u.searchParams.has('word'))) {
      return '百度搜索结果页';
    }
    if (host === 'duckduckgo.com' && u.searchParams.has('q')) {
      return 'DuckDuckGo 搜索结果页';
    }
    if (host === 'perplexity.ai' && path.startsWith('/search')) {
      return 'Perplexity 搜索页';
    }
    if (host === 'github.com' && path === '/search' && u.searchParams.has('q')) {
      return 'GitHub 搜索结果页';
    }
    if (host === 'sogou.com' && path === '/web') {
      return '搜狗搜索结果页';
    }
    if (host === 'so.com' && path === '/s') {
      return '360 搜索结果页';
    }
  } catch {
    // ignore
  }
  return null;
}

function tabKeepPriority(tab: TabNode, parentIds: Set<number>, tagged: Set<number>): number {
  let score = 0;
  if (tab.active) score += 1000;
  if (tab.positionPinned) score += 800;
  if (tab.audible) score += 500;
  if (tagged.has(tab.tabId)) score += 200;
  if (parentIds.has(tab.tabId)) score += 100;
  return score;
}

function getProtectReasons(tab: TabNode, parentIds: Set<number>, tagged: Set<number>): CleanupProtectReason[] {
  const reasons: CleanupProtectReason[] = [];
  if (tab.active) reasons.push('active');
  if (tab.audible) reasons.push('audible');
  if (tab.positionPinned) reasons.push('pinned');
  if (tagged.has(tab.tabId)) reasons.push('tagged');
  if (parentIds.has(tab.tabId)) reasons.push('parent');
  return reasons;
}

function describeDuplicateReason(kept: TabNode, parentIds: Set<number>, tagged: Set<number>): string {
  if (kept.active) return '保留当前浏览';
  if (kept.positionPinned) return '保留已固定';
  if (kept.audible) return '保留播放中';
  if (tagged.has(kept.tabId)) return '保留已打标';
  if (parentIds.has(kept.tabId)) return '保留含子标签';
  return '保留最近访问';
}

/**
 * Pure planner for independent workspace noise cleanup.
 * Protected tabs (active, audible, pinned, tagged, parent with children) are never suggested for closing.
 */
export function planWorkspaceCleanup(
  workspaceId: string | null,
  workspaceTabs: TabNode[],
  settings: Pick<Settings, 'cleanupStaleDays' | 'dedupNormalizeUrl'> &
    Partial<Pick<Settings, 'cleanupNormalizeUrl' | 'tagRules'>>,
  now = Date.now(),
): WorkspaceCleanupPlan {
  const staleDays = Math.max(1, settings.cleanupStaleDays || 7);
  const staleMs = staleDays * 86_400_000;

  const protectedRules = new Set(settings.tagRules?.filter(r => r.enabled && r.protectFromCleanup).map(r => r.id));
  const tagged = new Set<number>();
  const parentIds = new Set<number>();
  for (const tab of workspaceTabs) {
    if (tab.manualTag || tab.tagEmoji || (tab.autoTag?.ruleId && protectedRules.has(tab.autoTag.ruleId))) {
      tagged.add(tab.tabId);
    }
    if (tab.parentTabId !== null) {
      parentIds.add(tab.parentTabId);
    }
  }

  const protectedIds = new Set<number>();
  const protectedTabs: ProtectedTabInfo[] = [];
  for (const tab of workspaceTabs) {
    const reasons = getProtectReasons(tab, parentIds, tagged);
    if (reasons.length > 0) {
      protectedIds.add(tab.tabId);
      protectedTabs.push({
        tabId: tab.tabId,
        title: tab.title || tab.url,
        url: tab.url,
        favIconUrl: tab.favIconUrl,
        reasons,
      });
    }
  }

  const candidates: CleanupCandidate[] = [];
  const claimedIds = new Set<number>();

  // 1. Ephemeral / blank / error / OAuth callback pages (defaultChecked: true)
  // Run before duplicate detection so throwaway pages like chrome://newtab/ never get split
  // between "duplicate (keep 1)" and "ephemeral (close all)".
  const ephemeralIds = new Set<number>();
  for (const tab of workspaceTabs) {
    const ephemeralReason = isEphemeralTab(tab);
    if (!ephemeralReason) continue;
    ephemeralIds.add(tab.tabId);
    if (protectedIds.has(tab.tabId) || claimedIds.has(tab.tabId)) continue;
    claimedIds.add(tab.tabId);
    const ephemeralKey = getCanonicalUrlKey(tab.url, true) || tab.url.trim().toLowerCase() || 'blank';
    candidates.push({
      tabId: tab.tabId,
      title: tab.title || tab.url,
      url: tab.url,
      favIconUrl: tab.favIconUrl,
      category: 'ephemeral',
      reason: ephemeralReason,
      defaultChecked: true,
      lastAccessed: tab.lastAccessed,
      groupKey: `ephemeral:${ephemeralKey}:${ephemeralReason}`,
    });
  }

  // 2. Duplicate URLs (defaultChecked: true)
  const ignoreTrackingParams = settings.cleanupNormalizeUrl ?? settings.dedupNormalizeUrl ?? true;
  const byCanonical = new Map<string, TabNode[]>();
  for (const tab of workspaceTabs) {
    if (ephemeralIds.has(tab.tabId)) continue;
    const key = getCanonicalUrlKey(tab.url, ignoreTrackingParams);
    if (!key) continue;
    const list = byCanonical.get(key) ?? [];
    list.push(tab);
    byCanonical.set(key, list);
  }

  for (const [canonicalKey, group] of byCanonical.entries()) {
    if (group.length < 2) continue;
    const sorted = [...group].sort((a, b) => {
      const scoreDiff = tabKeepPriority(b, parentIds, tagged) - tabKeepPriority(a, parentIds, tagged);
      if (scoreDiff !== 0) return scoreDiff;
      const accessDiff = (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
      if (accessDiff !== 0) return accessDiff;
      return a.order - b.order;
    });
    const kept = sorted[0];
    const reason = describeDuplicateReason(kept, parentIds, tagged);
    // Keep sorted[0], suggest closing unprotected duplicates
    for (const dup of sorted.slice(1)) {
      if (protectedIds.has(dup.tabId) || claimedIds.has(dup.tabId)) continue;
      claimedIds.add(dup.tabId);
      candidates.push({
        tabId: dup.tabId,
        title: dup.title || dup.url,
        url: dup.url,
        favIconUrl: dup.favIconUrl,
        category: 'duplicate',
        reason,
        defaultChecked: true,
        lastAccessed: dup.lastAccessed,
        groupKey: `duplicate:${canonicalKey}`,
      });
    }
  }

  // 3. Search result pages (defaultChecked: false)
  for (const tab of workspaceTabs) {
    if (protectedIds.has(tab.tabId) || claimedIds.has(tab.tabId)) continue;
    const searchReason = isSearchResultTab(tab);
    if (searchReason) {
      claimedIds.add(tab.tabId);
      candidates.push({
        tabId: tab.tabId,
        title: tab.title || tab.url,
        url: tab.url,
        favIconUrl: tab.favIconUrl,
        category: 'search',
        reason: searchReason,
        defaultChecked: false,
        lastAccessed: tab.lastAccessed,
      });
    }
  }

  // 4. Stale / long-unvisited tabs (defaultChecked: false)
  for (const tab of workspaceTabs) {
    if (protectedIds.has(tab.tabId) || claimedIds.has(tab.tabId)) continue;
    if (typeof tab.lastAccessed === 'number' && tab.lastAccessed > 0 && now - tab.lastAccessed >= staleMs) {
      const daysAgo = Math.floor((now - tab.lastAccessed) / 86_400_000);
      claimedIds.add(tab.tabId);
      candidates.push({
        tabId: tab.tabId,
        title: tab.title || tab.url,
        url: tab.url,
        favIconUrl: tab.favIconUrl,
        category: 'stale',
        reason: `${daysAgo} 天未访问`,
        defaultChecked: false,
        lastAccessed: tab.lastAccessed,
      });
    }
  }

  return {
    workspaceId,
    candidates,
    protectedCount: protectedIds.size,
    protectedTabs,
    staleDays,
  };
}

export interface CleanupDisplayRow {
  key: string;
  category: CleanupCandidate['category'];
  title: string;
  url: string;
  favIconUrl?: string;
  reason: string;
  tabIds: number[];
  candidates: CleanupCandidate[];
}

/**
 * Merge cleanup candidates that share the same groupKey (e.g. multiple duplicate copies
 * of the same URL or multiple blank/newtab pages) into a single display row so the dialog
 * never renders identical-looking repeated rows.
 */
export function groupCleanupCandidatesForDisplay(
  candidates: CleanupCandidate[],
): CleanupDisplayRow[] {
  const rows: CleanupDisplayRow[] = [];
  const byGroup = new Map<string, CleanupDisplayRow>();

  for (const candidate of candidates) {
    const mergeKey = candidate.groupKey ? `${candidate.category}|${candidate.groupKey}` : null;
    if (mergeKey) {
      const existing = byGroup.get(mergeKey);
      if (existing) {
        existing.tabIds.push(candidate.tabId);
        existing.candidates.push(candidate);
        continue;
      }
      const row: CleanupDisplayRow = {
        key: mergeKey,
        category: candidate.category,
        title: candidate.title,
        url: candidate.url,
        favIconUrl: candidate.favIconUrl,
        reason: candidate.reason,
        tabIds: [candidate.tabId],
        candidates: [candidate],
      };
      byGroup.set(mergeKey, row);
      rows.push(row);
      continue;
    }

    rows.push({
      key: String(candidate.tabId),
      category: candidate.category,
      title: candidate.title,
      url: candidate.url,
      favIconUrl: candidate.favIconUrl,
      reason: candidate.reason,
      tabIds: [candidate.tabId],
      candidates: [candidate],
    });
  }

  return rows;
}
