import { tr } from '../shared/i18n';
import type { AppState, TabNode } from '../shared/types';

export interface RecentVisit {
  tab: TabNode;
  label: string;
  anchor: string;
  folded: boolean;
  collapsedParents: number[];
}

// Compute rank before filtering so a search never promotes an older visit.
export function recentVisitsForWindow(
  state: AppState | null, windowId: number | null, searching: boolean, ungroupedCollapsed: boolean,
): RecentVisit[] {
  if (!state || windowId === null || state.settings.recentVisitRipples === false) return [];
  const targets = state.recentReturnTabs?.[windowId];
  if (!targets?.length) return [];
  const current = Object.values(state.tabs).find(tab => tab.windowId === windowId && tab.active);
  if (!current) return [];
  const tabs = [current];
  for (const id of targets) {
    const tab = state.tabs[id];
    if (tab?.windowId === windowId && !tabs.includes(tab) && !tab.active) tabs.push(tab);
    if (tabs.length === 3) break;
  }
  if (tabs.length < 2) return [];

  return tabs.map((tab, rank) => {
    const collapsedParents: number[] = [];
    const seen = new Set([tab.tabId]);
    let parentId = tab.parentTabId;
    while (!searching && parentId !== null && !seen.has(parentId)) {
      const parent = state.tabs[parentId];
      if (!parent || parent.workspaceId !== tab.workspaceId || parent.windowId !== windowId) break;
      seen.add(parentId);
      if (parent.collapsed) collapsedParents.push(parentId);
      parentId = parent.parentTabId;
    }
    const ws = state.workspaces.find(w => w.id === tab.workspaceId);
    const foldedGroup = !searching && (ws ? ws.collapsed || ws.activeTab === 'todos' : ungroupedCollapsed || state.defaultWorkspaces?.some(w => w.windowId === windowId && w.activeTab === 'todos') === true);
    const anchor = foldedGroup
      ? ws ? `#ws-card-${CSS.escape(ws.id)} .ws-header` : '#ungrouped-card .ungrouped-header'
      : `#tab-row-${collapsedParents.at(-1) ?? tab.tabId}`;
    const label = [tr("当前标签"), tr("上次访问"), tr("上上次访问")][rank];
    return { tab, label, anchor, collapsedParents, folded: foldedGroup || collapsedParents.length > 0 };
  });
}
