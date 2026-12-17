import type { AppState, TabNode, Workspace } from './types';
import { buildTabTree, flattenTreeTabIds } from './tree';
import { isPlaceholderUrl } from './ungroupedRestore';

// A shared page (even many copies of it) cannot distinguish namesakes.
// Require a majority of actual members and at least one URL unique to
// this workspace. Consume each occurrence at most once.
export function memberOverlap(urls: string[], members: TabNode[], rivals?: Set<string>) {
  const counts = new Map<string, number>();
  for (const { url } of members) counts.set(url, (counts.get(url) ?? 0) + 1);
  let overlap = 0, unique = false;
  for (const url of urls) {
    const count = counts.get(url);
    if (!count || isPlaceholderUrl(url)) continue;
    counts.set(url, count - 1);
    overlap++;
    if (rivals && !rivals.has(url)) unique = true;
  }
  return { overlap, matches: unique && overlap * 2 > Math.max(urls.length, members.length) };
}

/** Narrow overlapping candidates only when every same-name group has a
 * unique counterpart. Prefer complete URL lists including repeated pages. */
export function resolveSameNameGroups(
  candidates: Map<number, Workspace[]>, live: Map<number, chrome.tabs.Tab[]>, saved: Map<string, TabNode[]>
): void {
  const byName = new Map<string, number[]>();
  for (const [id, options] of candidates) {
    if (!options.length) continue;
    const name = options[0].name;
    const ids = byName.get(name) ?? [];
    ids.push(id);
    byName.set(name, ids);
  }
  const signature = (urls: string[]) => JSON.stringify(urls.sort());
  for (const ids of byName.values()) {
    if (ids.length < 2 || !ids.some(id => candidates.get(id)!.length > 1)) continue;
    const workspaces = new Set(ids.flatMap(id => candidates.get(id)!));
    if (ids.length !== workspaces.size) continue;
    const keys = new Map([...workspaces].map(ws => [ws, signature(saved.get(ws.id)!.map(t => t.url))]));
    const rivals = new Map([...workspaces].map(ws => [ws, new Set([...workspaces]
      .filter(other => other !== ws).flatMap(other => saved.get(other.id)!.map(t => t.url)))]));
    const matches = new Map<number, Workspace>();
    for (const id of ids) {
      const urls = live.get(id)!.map(t => t.url || t.pendingUrl || '');
      if (!urls.some(url => !isPlaceholderUrl(url))) break;
      const key = signature(urls);
      const options = candidates.get(id)!;
      const exact = options.filter(ws => keys.get(ws) === key);
      const plausible = exact.length ? exact : options.filter(ws =>
        memberOverlap(urls, saved.get(ws.id)!, rivals.get(ws)!).matches);
      if (plausible.length !== 1) break;
      matches.set(id, plausible[0]);
    }
    if (new Set(matches.values()).size !== ids.length) continue;
    for (const [id, ws] of matches) candidates.set(id, [ws]);
  }
}

function referencesDestination(page: URL, destination: URL): boolean {
  for (const value of page.searchParams.values()) {
    if (!/^https?:\/\//i.test(value)) continue;
    try {
      const target = new URL(value);
      if (target.origin === destination.origin && (target.pathname === destination.pathname ||
          target.pathname.startsWith(destination.pathname + '/'))) return true;
    } catch { /* Ignore malformed return URLs. */ }
  }
  return false;
}

function redirectFitsSlot(previous: string, current: string): boolean {
  try {
    const from = new URL(previous), to = new URL(current);
    if (!/^https?:$/.test(from.protocol) || !/^https?:$/.test(to.protocol)) return false;
    // A saved sign-in page can also redirect back to the original document.
    const signIn = /(?:^|[\/_-])(?:login|sign[-_]?in|oauth2?|auth|redirect)(?:$|[\/._-])/i;
    if (from.origin === to.origin && (from.pathname === to.pathname ||
        signIn.test(from.pathname) || signIn.test(to.pathname))) return true;
    return referencesDestination(to, from) || referencesDestination(from, to);
  } catch { return false; }
}

/** Reconnect saved layout metadata to this browser session's tab IDs. */
export function restoreWorkspaceTabs(
  state: AppState, liveTabs: chrome.tabs.Tab[], sameBrowserSession = false
): Map<number, TabNode> {
  const restored = new Map<number, TabNode>();
  const claimed = new Set<number>();
  const liveIds = new Set(liveTabs.map(tab => tab.id));
  let nextTemporaryId = Math.min(0, ...Object.keys(state.tabs).map(Number), ...(state.ungroupedRecoveryTabs ?? []).map(tab => tab.tabId), ...state.workspaces.flatMap(ws =>
    (ws.recoveryTabs ?? []).map(tab => tab.tabId))) - 1;

  for (const ws of state.workspaces) {
    const pendingIds = new Set((ws.recoveryTabs ?? []).map(tab => tab.tabId));
    const saved = [...new Map([...(ws.recoveryTabs ?? []), ...Object.values(state.tabs)
      .filter(tab => !tab.virtual && tab.workspaceId === ws.id && !(sameBrowserSession && pendingIds.size && tab.workspaceRecoveryUnmatched))]
      .map(tab => [tab.tabId, tab])).values()];
    if (!saved.length) continue;
    const candidates = liveTabs.filter(tab => {
      if (tab.id === undefined || claimed.has(tab.id) || tab.windowId !== ws.windowId) return false;
      const ungrouped = tab.groupId === undefined || tab.groupId === -1;
      const previous = state.tabs[tab.id];
      // URL matching is only a recovery fallback. Never let a workspace claim
      // an existing ungrouped tab, even when a pending record has the same URL.
      // After a browser restart, verify the URL too because tab IDs can be reused.
      const knownUngrouped = previous?.workspaceId === null && previous.windowId === tab.windowId &&
        (sameBrowserSession || previous.url === (tab.url || tab.pendingUrl));
      if (ungrouped && knownUngrouped) return false;
      // A partially restored copy may not have its Chrome group yet. Another
      // workspace with the same URL must not claim it during the retry pass.
      const knownOtherWorkspace = previous?.workspaceId && previous.workspaceId !== ws.id &&
        previous.windowId === tab.windowId && (sameBrowserSession || previous.url === (tab.url || tab.pendingUrl));
      if (ungrouped && knownOtherWorkspace) return false;
      // A native ungroup is authoritative. Keep ownership of an ungrouped
      // ID only when an explicit grouping operation still needs to finish.
      return (ws.chromeGroupId !== null && tab.groupId === ws.chromeGroupId) ||
        (ungrouped && sameBrowserSession && previous?.workspaceId === ws.id && previous.pendingChromeGrouping === true &&
          previous.windowId === tab.windowId);
    })
      .sort((a, b) => a.index - b.index || a.id! - b.id!);

    // Temporary negative IDs prevent reused/swapped browser IDs from rewriting
    // another saved tab's slot, including during incremental session restoration.
    const temporaryIds = new Map(saved.map(tab => [tab.tabId, nextTemporaryId--]));
    const matches = new Map<number, chrome.tabs.Tab>();
    const used = new Set<number>();
    const sameUrl = (tab: chrome.tabs.Tab, previous: TabNode) =>
      Boolean(previous.url) && (tab.url || tab.pendingUrl) === previous.url;
    // Reserve unchanged IDs before matching duplicate URLs by browser order.
    for (const previous of saved) {
      const match = candidates.find(tab => !used.has(tab.id!) && tab.id === previous.tabId &&
        (sameBrowserSession || (tab.windowId === previous.windowId && sameUrl(tab, previous))));
      if (match) { matches.set(previous.tabId, match); used.add(match.id!); }
    }
    for (const previous of [...saved].sort((a, b) => a.order - b.order || a.tabId - b.tabId)) {
      if (matches.has(previous.tabId)) continue;
      if (sameBrowserSession && !pendingIds.has(previous.tabId)) continue;
      const match = candidates.find(tab => !used.has(tab.id!) && sameUrl(tab, previous));
      if (match) { matches.set(previous.tabId, match); used.add(match.id!); }
    }
    // Never guess by index alone. A restored strip must have the same size,
    // and a majority of exact matches must agree with the saved tree order.
    if ((!sameBrowserSession || pendingIds.size === saved.length) && ws.chromeGroupId !== null &&
        candidates.length === saved.length && matches.size < saved.length && matches.size * 2 > saved.length) {
      const order = flattenTreeTabIds(buildTabTree(saved));
      const slots = new Map(saved.map(t => [t.tabId, t]));
      if (order.length === saved.length && order.every((id, i) =>
        !matches.has(id) || matches.get(id) === candidates[i])) {
        order.forEach((id, i) => {
          const tab = candidates[i];
          if (!matches.has(id) && redirectFitsSlot(slots.get(id)!.url, tab.url || tab.pendingUrl || '')) {
            matches.set(id, tab);
            used.add(tab.id!);
          }
        });
      }
    }
    if (sameBrowserSession && ws.chromeGroupId !== null) {
      // Some browser restores keep the native group and window IDs but replace
      // a batch of dormant tabs. Match only new discarded members alongside
      // evidence from multiple URLs, leaving individual closes and moves alone.
      const replacements = candidates.filter(tab => tab.groupId === ws.chromeGroupId &&
        tab.discarded && !used.has(tab.id!) && !state.tabs[tab.id!]);
      const byUrl = new Map(replacements.map(tab => [tab.url || tab.pendingUrl, [] as chrome.tabs.Tab[]]));
      for (const tab of replacements) byUrl.get(tab.url || tab.pendingUrl)!.push(tab);
      const missing = saved.filter(tab => !matches.has(tab.tabId) && !pendingIds.has(tab.tabId) &&
        tab.windowId === ws.windowId && !liveIds.has(tab.tabId));
      const slots = new Map(missing.map(tab => [tab.url, [] as TabNode[]]));
      for (const tab of missing) slots.get(tab.url)!.push(tab);
      const verified = [...slots].filter(([url, tabs]) => url && byUrl.get(url)?.length === tabs.length);
      if (verified.length > 1) {
        for (const [url, tabs] of verified) {
          const pages = byUrl.get(url)!;
          tabs.sort((a, b) => a.order - b.order || a.tabId - b.tabId)
            .forEach((tab, index) => matches.set(tab.tabId, pages[index]));
        }
      }
    }
    const remapId = (id: number) => matches.get(id)?.id ?? temporaryIds.get(id) ?? id;
    const retained = new Set(saved.filter(tab => matches.has(tab.tabId) ||
      !sameBrowserSession || pendingIds.has(tab.tabId)).map(tab => tab.tabId));
    for (const node of Object.values(state.tabs)) {
      if (!node.virtual || node.workspaceId !== ws.id) continue;
      retained.add(node.tabId);
      if (node.parentTabId !== null) node.parentTabId = remapId(node.parentTabId);
    }
    ws.rootOrder = ws.rootOrder.filter(entry => entry.kind !== 'tab' || retained.has(entry.tabId)).map(entry => entry.kind === 'tab'
      ? { kind: 'tab', tabId: remapId(entry.tabId) } : entry);
    ws.recoveryTabs = [];
    for (const previous of saved) {
      // During a worker wake-up, a missing live ID means closed or moved. It
      // must not become a new recovery request and later reopen on a timer.
      if (!retained.has(previous.tabId)) continue;
      const node = { ...previous, tabId: remapId(previous.tabId),
        parentTabId: previous.parentTabId === null ? null : remapId(previous.parentTabId),
        createdFrom: previous.createdFrom
          ? { ...previous.createdFrom, tabId: remapId(previous.createdFrom.tabId) } : undefined };
      const match = matches.get(previous.tabId);
      if (match) { restored.set(match.id!, node); claimed.add(match.id!); }
      else ws.recoveryTabs.push(node);
    }
    if (!ws.recoveryTabs.length) delete ws.recoveryTabs;
  }
  return restored;
}

/** A broken whole-window replay leaves one anchor per group and all the
 * other members loose. Never infer ownership from titles, URLs alone, or
 * a single group (ordinary native ungroup). Return only verified live IDs. */
export function splitGroupMembers(state: AppState, tabs: chrome.tabs.Tab[], groups: chrome.tabGroups.TabGroup[]) {
  const live = new Map(tabs.map(tab => [tab.id, tab]));
  const candidates = new Map<number, Map<number, number[]>>();
  for (const ws of state.workspaces) {
    const groupId = ws.chromeGroupId;
    if (groupId === null || ws.windowId === null || ws.recoveryTabs?.length ||
        !groups.some(g => g.id === groupId && g.windowId === ws.windowId)) continue;
    const anchors = tabs.filter(t => t.groupId === groupId);
    if (anchors.length !== 1 || anchors[0].id === undefined ||
        state.tabs[anchors[0].id]?.workspaceId !== ws.id) continue;
    const members = Object.values(state.tabs).filter(t => !t.virtual && t.workspaceId === ws.id);
    if (members.length < 2 || !members.every(saved => {
      const tab = live.get(saved.tabId);
      return tab && !tab.pinned && tab.windowId === ws.windowId && saved.windowId === ws.windowId &&
        (tab.groupId === groupId || tab.groupId === -1) && saved.url && saved.url === (tab.url || tab.pendingUrl);
    })) continue;
    const window = candidates.get(ws.windowId) ?? new Map<number, number[]>();
    window.set(groupId, members.filter(t => t.tabId !== anchors[0].id).map(t => t.tabId));
    candidates.set(ws.windowId, window);
  }
  const result = new Map<number, number>();
  for (const window of candidates.values()) {
    if (window.size < 2) continue;
    for (const [groupId, ids] of window) for (const id of ids) result.set(id, groupId);
  }
  return result;
}
