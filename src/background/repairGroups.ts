import { tr } from '../shared/i18n';
import type { AppState, GroupRepair } from '../shared/types';
import { logEvent } from '../shared/diagnostics';

// In-place repair is deliberately narrower than snapshot restore: no new
// windows, tabs or groups, and no URL-only matching or cross-group moves.
export async function repairGroups(state: AppState, plans: GroupRepair[], save: () => Promise<void>) {
  let repaired = 0, skipped = 0;
  for (const plan of plans) {
    const ws = state.workspaces.find(w => w.id === plan.workspaceId);
    if (!ws || ws.chromeGroupId !== plan.groupId || ws.windowId !== plan.windowId ||
        ws.recoveryTabs?.length || !plan.members.length) { skipped++; continue; }
    const tabs = await chrome.tabs.query({ windowId: plan.windowId });
    const live = new Map(tabs.map(t => [t.id, t]));
    const ids = new Set(plan.members.map(t => t.tabId));
    const roots = new Set<number>(), seen = new Set<number>();
    const valid = plan.members.every(({ tabId, url, parentTabId }) => {
      const node = state.tabs[tabId], tab = live.get(tabId);
      if (!node || node.ungroupedDividers || !tab || tab.pinned ||
          node.windowId !== plan.windowId || tab.windowId !== plan.windowId ||
          !url || url !== node.url || url !== (tab.url || tab.pendingUrl) ||
          (tab.pendingUrl && tab.pendingUrl !== url) ||
          (tab.groupId === plan.groupId ? node.workspaceId !== ws.id : tab.groupId !== -1 || node.workspaceId !== null) ||
          (parentTabId !== null && !seen.has(parentTabId))) return false;
      if (parentTabId === null) roots.add(tabId);
      seen.add(tabId);
      return true;
    });
    const dividers = new Set(ws.dividers.map(d => d.id));
    if (!valid || seen.size !== plan.members.length || !ids.has(plan.anchorId) ||
        live.get(plan.anchorId)?.groupId !== plan.groupId ||
        tabs.some(t => t.groupId === plan.groupId && !ids.has(t.id!)) ||
        Object.values(state.tabs).some(t => t.workspaceId === ws.id && !ids.has(t.tabId)) ||
        !plan.rootOrder.every(e => e.kind === 'tab' ? roots.delete(e.tabId) : e.kind === 'divider' && dividers.delete(e.id)) ||
        roots.size || dividers.size) { skipped++; continue; }

    const loose = [...ids].filter(id => live.get(id)?.groupId === -1);
    if (!loose.length) continue;
    await chrome.tabs.group({ groupId: plan.groupId, tabIds: [...ids] });
    const confirmed = await chrome.tabs.query({ groupId: plan.groupId });
    const verified = new Set(confirmed.filter(t => t.groupId === plan.groupId && t.windowId === plan.windowId &&
      (t.url || t.pendingUrl) === live.get(t.id)?.url).map(t => t.id));
    if (verified.size !== ids.size || plan.members.some(t => !verified.has(t.tabId) || !state.tabs[t.tabId])) {
      throw new Error(tr("分组发生变化，已停止恢复并保留快照"));
    }
    for (const node of Object.values(state.tabs)) {
      if (node.parentTabId !== null && ids.has(node.parentTabId) && !ids.has(node.tabId)) node.parentTabId = null;
    }
    for (const { tabId, parentTabId } of plan.members) {
      const node = state.tabs[tabId];
      node.workspaceId = ws.id;
      node.parentTabId = parentTabId;
      delete node.pendingChromeGrouping;
    }
    ws.rootOrder = plan.rootOrder;
    await save();
    repaired += loose.length;
  }
  logEvent('原位分组核对', '恢复 ' + repaired + ' 页 · 跳过 ' + skipped + ' 组', false, { warning: skipped > 0 });
  return { ok: true, repaired, skipped };
}
