import { buildTabTree, flattenTreeTabIds } from './tree';
import type { AppState, TabNode, UngroupedRecoveryTab } from './types';

const urlOf = (tab: chrome.tabs.Tab) => tab.url || tab.pendingUrl || '';
const ungrouped = (tab: chrome.tabs.Tab) => tab.groupId === undefined || tab.groupId === -1;

export function isExternalWebLink(tab: chrome.tabs.Tab): boolean {
  return Boolean(tab.active && /^https?:\/\//i.test(tab.pendingUrl || tab.url || ''));
}

// A closed window's manual recovery record is not evidence that a new
// foreground link in an existing window is a restored tab. Apply the same
// rule during worker initialization, before onCreated can place the link.
export function matchesRecoveryUrl(
  saved: UngroupedRecoveryTab, tab: chrome.tabs.Tab, state: AppState, sameBrowserSession: boolean,
): boolean {
  if (saved.url !== urlOf(tab)) return false;
  if (!sameBrowserSession || saved.restoreOnStartup !== false || !isExternalWebLink(tab)) return true;
  return !Object.values(state.tabs).some(other => !other.virtual && other.windowId === tab.windowId && other.tabId !== tab.id);
}

export function isPlaceholderUrl(url: string): boolean {
  return !url || url === 'about:blank' || /^(chrome|edge):\/\/(newtab|new-tab-page)(?:[/?#]|$)/.test(url);
}

/** Empty startup pages can accumulate on every restart. Keep any with user data or tree links. */
export function recoveryCandidates(tabs: UngroupedRecoveryTab[], extensionId?: string): UngroupedRecoveryTab[] {
  const referenced = new Set<number>();
  for (const tab of tabs) {
    if (tab.parentTabId != null) referenced.add(tab.parentTabId);
    if (tab.createdFrom) referenced.add(tab.createdFrom.tabId);
  }
  return tabs.filter(tab => {
    if (tab.virtual) return false;
    if (extensionId && tab.url.startsWith(`chrome-extension://${extensionId}/`)) return false;
    return !isPlaceholderUrl(tab.url) || tab.manualTag || tab.treeColor || tab.tagEmoji || tab.ungroupedDividers ||
      tab.collapsed || tab.parentTabId != null || tab.createdFrom || referenced.has(tab.tabId);
  });
}

// Virtual rows have no native window. On cold start the first window can be
// temporary, and a tree can span both live and still-pending browser tabs.
export function bindVirtualTrees(tabs: AppState['tabs'], pending: UngroupedRecoveryTab[] = [], coldStart = false) {
  const loose = Object.values(tabs).filter(t => t.workspaceId === null);
  if (!loose.some(t => t.virtual)) return;
  const pendingById = new Map(pending.map(t => [t.tabId, t]));
  for (const root of buildTabTree([...loose, ...pending])) {
    const ids = flattenTreeTabIds([root]);
    const virtuals = ids.map(id => tabs[id]).filter(t => t?.virtual);
    if (!virtuals.length) continue;
    const windows = new Set(ids.map(id => tabs[id]).filter(t => t && !t.virtual).map(t => t.windowId));
    if (windows.size === 1) {
      const [windowId] = windows;
      for (const node of virtuals) node.windowId = windowId;
    }
    // A secondary window can close first during shutdown. Only its virtual
    // trees opt back into startup recovery, never unrelated closed pages.
    if (coldStart) for (const id of ids) {
      const saved = pendingById.get(id);
      if (saved) saved.restoreOnStartup = true;
    }
  }
}

/** Preserve unmatched records; URL matches are one-to-one and scoped to a verified window. */
export function restoreUngroupedTabs(
  state: AppState, liveTabs: chrome.tabs.Tab[], sameBrowserSession: boolean, extensionId?: string, windowMap = new Map<number, number>()
): Map<number, TabNode> {
  const pendingById = new Map((state.ungroupedRecoveryTabs ?? []).map(tab => [tab.tabId, tab]));
  // Older builds also listed unresolved native group members as loose.
  // A matching live ID in the recovered group is not a second missing page.
  const grouped = new Set<number>();
  if (!sameBrowserSession) {
    // The current URL may already be a redirect. Check the previous loose
    // record against the live member, not against the pre-redirect snapshot.
    const pendingGroups = new Set(state.workspaces.filter(ws => ws.chromeGroupId !== null && ws.recoveryTabs?.length)
      .map(ws => ws.chromeGroupId));
    for (const tab of liveTabs) {
      if (tab.id === undefined || tab.groupId === undefined || !pendingGroups.has(tab.groupId)) continue;
      const previous = state.tabs[tab.id];
      if (previous?.windowId === tab.windowId && previous.url === urlOf(tab)) grouped.add(tab.id);
    }
  }
  const saved = recoveryCandidates([...new Map<number, UngroupedRecoveryTab>([...pendingById.values(),
    ...Object.values(state.tabs).filter(tab => tab.workspaceId === null && !grouped.has(tab.tabId))]
    .map(tab => [tab.tabId, tab])).values()], extensionId);
  const restored = new Map<number, TabNode>();
  if (!saved.length) {
    delete state.ungroupedRecoveryTabs;
    return restored;
  }
  const nativeUngrouped = liveTabs.filter(tab => tab.id !== undefined && ungrouped(tab) &&
    (!sameBrowserSession || !state.tabs[tab.id]?.pendingChromeGrouping));

  const oldWindows = [...new Set(saved.map(tab => tab.windowId))];
  const newWindows = [...new Set(liveTabs.map(tab => tab.windowId))];
  const allSaved = [...Object.values(state.tabs), ...state.workspaces.flatMap(ws => ws.recoveryTabs ?? []), ...saved];
  // A restored workspace supplies stronger ownership evidence than an identical URL.
  const anchors = new Map<number, Set<number>>();
  for (const ws of state.workspaces) {
    if (ws.chromeGroupId === null) continue;
    const target = liveTabs.find(tab => tab.groupId === ws.chromeGroupId)?.windowId;
    if (target === undefined) continue;
    for (const previous of allSaved.filter(tab => tab.workspaceId === ws.id)) {
      const targets = anchors.get(previous.windowId) ?? new Set<number>();
      targets.add(target);
      anchors.set(previous.windowId, targets);
    }
  }
  for (const oldId of oldWindows) {
    const unverifiedStartupWindow = saved.some(tab => tab.windowId === oldId &&
      tab.restoreOnStartup && !tab.startupWindowVerified);
    if (sameBrowserSession && newWindows.includes(oldId) && !unverifiedStartupWindow) windowMap.set(oldId, oldId);
    else if (anchors.get(oldId)?.size === 1) windowMap.set(oldId, [...anchors.get(oldId)!][0]);
  }
  const mergedWindows = new Set(!sameBrowserSession ? [...windowMap.values()].filter(target =>
    [...windowMap.values()].filter(id => id === target).length > 1) : []);
  for (const [oldId, target] of windowMap) if (mergedWindows.has(target)) windowMap.delete(oldId);
  const overlap = (oldId: number, newId: number) => {
    const counts = new Map<string, number>();
    // A temporary startup window often shows only a new-tab page. Wait for
    // an actual URL before binding the entire saved window to that placeholder.
    const members = saved.filter(tab => tab.windowId === oldId && tab.url);
    const hasPages = members.some(tab => !isPlaceholderUrl(tab.url));
    for (const tab of members) {
      if (hasPages && isPlaceholderUrl(tab.url)) continue;
      counts.set(tab.url, (counts.get(tab.url) ?? 0) + 1);
    }
    let score = 0;
    for (const tab of nativeUngrouped.filter(tab => tab.windowId === newId)) {
      const url = urlOf(tab), count = counts.get(url) ?? 0;
      if (!count) continue;
      // Do not let a rejected foreground link rebind the entire saved window.
      if (sameBrowserSession && isExternalWebLink(tab) &&
        !members.some(saved => matchesRecoveryUrl(saved, tab, state, sameBrowserSession))) continue;
      score++;
      counts.set(url, count - 1);
    }
    return score;
  };
  // Require a unique best match in both directions. Ambiguous windows retain
  // their saved records instead of exchanging pin/tag/hierarchy metadata.
  for (const oldId of oldWindows.filter(id => !windowMap.has(id))) {
    // Current-session placeholders are already in state.tabs; their new window
    // ID must not exclude older pending records from that very same window.
    const reserved = [...windowMap].filter(([id]) => !sameBrowserSession ||
      saved.some(tab => tab.windowId === id && pendingById.has(tab.tabId))).map(([, id]) => id);
    const available = newWindows.filter(id => !reserved.includes(id) && !mergedWindows.has(id));
    const bestScore = Math.max(0, ...available.map(id => overlap(oldId, id)));
    const best = available.filter(id => overlap(oldId, id) === bestScore);
    if (!bestScore || best.length !== 1) continue;
    const rivals = oldWindows.filter(id => !windowMap.has(id) && overlap(id, best[0]) >= bestScore);
    if (rivals.length === 1) windowMap.set(oldId, best[0]);
  }

  const matches = new Map<number, chrome.tabs.Tab>();
  const claimed = new Set<number>();
  for (const previous of saved) {
    const windowId = sameBrowserSession && !pendingById.has(previous.tabId)
      ? previous.windowId : windowMap.get(previous.windowId);
    const match = nativeUngrouped.find(tab => !claimed.has(tab.id!) && tab.id === previous.tabId &&
      tab.windowId === windowId && (sameBrowserSession || urlOf(tab) === previous.url));
    if (match) { matches.set(previous.tabId, match); claimed.add(match.id!); }
  }
  for (const previous of [...saved].sort((a, b) => a.order - b.order || a.tabId - b.tabId)) {
    if (matches.has(previous.tabId) || (sameBrowserSession && !pendingById.has(previous.tabId))) continue;
    const match = nativeUngrouped.filter(tab => !claimed.has(tab.id!) &&
      tab.windowId === windowMap.get(previous.windowId) && previous.url && matchesRecoveryUrl(previous, tab, state, sameBrowserSession))
      .sort((a, b) => a.index - b.index || a.id! - b.id!)[0];
    if (match) { matches.set(previous.tabId, match); claimed.add(match.id!); }
  }
  let temporaryId = Math.min(0, ...Object.keys(state.tabs).map(Number), ...saved.map(tab => tab.tabId),
    ...state.workspaces.flatMap(ws => (ws.recoveryTabs ?? []).map(tab => tab.tabId))) - 1;
  const retained = saved.filter(tab => matches.has(tab.tabId) || !sameBrowserSession || pendingById.has(tab.tabId));
  const ids = new Map(retained.map(tab => [tab.tabId, matches.get(tab.tabId)?.id ?? temporaryId--]));
  const remap = (id: number) => ids.get(id) ?? id;
  for (const node of Object.values(state.tabs)) {
    if (!node.virtual || node.workspaceId !== null) continue;
    node.windowId = windowMap.get(node.windowId) ?? node.windowId;
    if (node.parentTabId !== null) node.parentTabId = remap(node.parentTabId);
  }
  const pending: UngroupedRecoveryTab[] = [];
  for (const previous of retained) {
    const match = matches.get(previous.tabId);
    const node = { ...previous, tabId: ids.get(previous.tabId)!,
      windowId: match?.windowId ?? windowMap.get(previous.windowId) ?? previous.windowId,
      parentTabId: previous.parentTabId === null ? null : remap(previous.parentTabId),
      createdFrom: previous.createdFrom ? { ...previous.createdFrom, tabId: remap(previous.createdFrom.tabId) } : undefined };
    if (match) restored.set(match.id!, node);
    else {
      const restoreOnStartup = previous.restoreOnStartup ?? true;
      pending.push({ ...node, restoreOnStartup,
        startupWindowVerified: (restoreOnStartup && windowMap.has(previous.windowId)) || undefined });
    }
  }
  state.ungroupedRecoveryTabs = pending.length ? pending : undefined;
  return restored;
}

export function remapUngroupedReferences(state: AppState, oldId: number, newId: number): void {
  for (const tab of [...Object.values(state.tabs).filter(tab => tab.workspaceId === null), ...state.ungroupedRecoveryTabs ?? []]) {
    if (tab.parentTabId === oldId) tab.parentTabId = newId;
    if (tab.createdFrom?.tabId === oldId) tab.createdFrom.tabId = newId;
  }
}
