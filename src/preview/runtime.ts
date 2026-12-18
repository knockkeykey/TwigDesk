import { evaluateTagRules } from '../shared/tagEngine';
import { aiRoots, applyWorkspacePlan, destinations } from '../shared/aiPlan';
import { snapshotData, snapshotSummary, type Snapshot } from '../shared/snapshots';
import { collectSubtreeIds, removeTabFromTree } from '../shared/tree';
import { saveUngroupedLayout, ungroupedLayout } from '../shared/ungroupedDividers';
import { createVirtualTab } from '../shared/virtualTabs';
import { organizeWorkspaceRoots } from '../shared/workspaceOrganize';
import { planWorkspaceCleanup } from '../shared/workspaceCleanup';
import { createDefaultQuickLinksConfig } from '../shared/widgets';
import type { AppState, RuntimeMessage, TabNode, Workspace, QuickLinksWidget } from '../shared/types';

const id = () => crypto.randomUUID();

function saveLink(state: AppState, tab: TabNode, name: string) {
  let widget = state.widgets.find((w): w is QuickLinksWidget => w.type === 'quickLinks' && w.name === name);
  if (!widget) {
    widget = { id: id(), type: 'quickLinks', name, color: 'indigo', createdAt: Date.now(),
      updatedAt: Date.now(), config: createDefaultQuickLinksConfig(), links: [] };
    state.widgets.push(widget);
    state.panelOrder.push({ kind: 'widget', id: widget.id });
  }
  if (!widget.links.some(link => link.url === tab.url)) widget.links.push({
    id: id(), title: tab.title, url: tab.url, favIconUrl: tab.favIconUrl, createdAt: Date.now(),
  });
}

// Called inside the demo runtime so that edits share its ordinary undo/redo history.
export function previewCommands() {
  let snapshots: Snapshot[] = [];
  let intervalMinutes = 0;
  return (state: AppState, msg: RuntimeMessage, publish: () => void) => {
    const scoped = (workspaceId: string | null) => Object.values(state.tabs).filter(t => t.workspaceId === workspaceId);
    const unsupported = { ok: false, error: '此操作需要在桌面扩展中完成' };
    switch (msg.type) {
      case 'UPDATE_SETTINGS':
        if (JSON.stringify(state.settings.tagRules) !== JSON.stringify(msg.settings.tagRules)) {
          for (const tab of Object.values(state.tabs)) {
            if (!tab.virtual) tab.autoTag = evaluateTagRules(tab.url, tab.title, msg.settings.tagRules);
          }
        }
        state.settings = { ...msg.settings, deepseekApiKey: '仅限演示' };
        break;
      case 'CREATE_VIRTUAL_TAB': {
        const tab = createVirtualTab(state, msg);
        publish();
        return { ok: true, tabId: tab.tabId };
      }
      case 'RENAME_VIRTUAL_TAB':
        if (!state.tabs[msg.tabId]?.virtual) return { ok: false };
        state.tabs[msg.tabId].title = msg.title;
        break;
      case 'QUICK_ORGANIZE_WORKSPACE': {
        const ws = state.workspaces.find(w => w.id === msg.workspaceId);
        if (!ws) return { ok: false };
        const result = organizeWorkspaceRoots(ws, scoped(ws.id), state.settings, msg.mode);
        if (result.changed) {
          Object.assign(ws, { rootOrder: result.rootOrder, dividers: result.dividers, activeTab: 'tree', collapsed: false });
          publish();
        }
        return { ...result, ok: true };
      }
      case 'PREVIEW_AI_ORGANIZE_WORKSPACE': {
        const tabs = scoped(msg.workspaceId);
        const move = msg.workspaceId === null && msg.moveToWorkspaces;
        const layout = move ? undefined : state.workspaces.find(w => w.id === msg.workspaceId) ?? ungroupedLayout(tabs);
        const groups = new Map<string, number[]>();
        for (const { node } of aiRoots(state, tabs, layout)) {
          const name = /github|vercel|figma|notion/.test(node.url) ? '产品与开发'
            : /huggingface|chatgpt|claude/.test(node.url) ? '模型调研' : '参考资料';
          groups.set(name, [...(groups.get(name) ?? []), node.tabId]);
        }
        const sections = Array.from(groups, ([title, tabIds]) => ({ title, tabIds }));
        return { ok: true, signature: 'demo', tabs, layout, sections, targets: move ? destinations(state, 1) : [] };
      }
      case 'APPLY_AI_UNGROUPED':
      case 'APPLY_AI_ORGANIZE_WORKSPACE': {
        const wsId = msg.type === 'APPLY_AI_UNGROUPED' ? null : msg.workspaceId;
        const tabs = scoped(wsId);
        if (msg.type === 'APPLY_AI_UNGROUPED' && msg.moveToWorkspaces) {
          for (const section of msg.sections) {
            let ws: Workspace | undefined = state.workspaces.find(w => w.id === section.destination);
            if (!ws) {
              ws = { id: id(), name: section.title, color: 'teal', windowId: 1, chromeGroupId: null,
                collapsed: false, activeTab: 'tree', todos: [], rootOrder: [], dividers: [],
                createdAt: Date.now(), updatedAt: Date.now() };
              state.workspaces.push(ws);
              state.panelOrder.push({ kind: 'workspace', id: ws.id });
            }
            for (const tabId of section.tabIds) {
              for (const child of collectSubtreeIds(state.tabs, tabId)) state.tabs[child].workspaceId = ws.id;
              delete state.tabs[tabId].ungroupedDividers;
              ws.rootOrder.push({ kind: 'tab', tabId });
            }
          }
        } else {
          const ws = state.workspaces.find(w => w.id === wsId);
          const layout = ws ?? ungroupedLayout(tabs);
          applyWorkspacePlan(layout, tabs, msg.sections, id);
          if (!ws) saveUngroupedLayout(tabs, layout);
          else { ws.collapsed = false; ws.activeTab = 'tree'; }
        }
        break;
      }
      case 'PREVIEW_WORKSPACE_CLEANUP':
      case 'PREVIEW_AI_CLEANUP': {
        const tabs = scoped(msg.workspaceId);
        const plan = planWorkspaceCleanup(msg.workspaceId, tabs, state.settings);
        if (msg.type === 'PREVIEW_WORKSPACE_CLEANUP') return { ok: true, plan };
        const suggestions = plan.candidates.map(({ tabId, category, reason }) => ({
          tabId, action: category === 'stale' ? 'later' : 'close', reason,
        }));
        return { ok: true, tabs, suggestions, protectedCount: plan.protectedCount };
      }
      case 'EXECUTE_WORKSPACE_CLEANUP': {
        const ws = state.workspaces.find(w => w.id === msg.workspaceId);
        for (const tabId of msg.tabIds) {
          const action = msg.aiActions?.[tabId];
          if (action && action !== 'close') saveLink(state, state.tabs[tabId], action === 'archive' ? '归档' : '稍后阅读');
          removeTabFromTree(state.tabs, tabId, ws, true);
        }
        publish();
        return { ok: true, closedCount: msg.tabIds.length };
      }
      case 'LIST_SNAPSHOTS':
        return { ok: true, snapshots: snapshots.map(snapshotSummary), intervalMinutes,
          usedBytes: new Blob([JSON.stringify(snapshots)]).size, budgetBytes: 3145728, notice: '仅供预览，刷新后清空' };
      case 'CONFIGURE_SNAPSHOTS':
        intervalMinutes = msg.intervalMinutes;
        return { ok: true };
      case 'CREATE_SNAPSHOT':
        snapshots.unshift({ id: id(), createdAt: Date.now(), label: '演示快照', reason: 'manual', data: snapshotData(state) });
        snapshots = snapshots.slice(0, 50);
        return { ok: true };
      case 'GET_SNAPSHOT': {
        const snapshot = snapshots.find(s => s.id === msg.snapshotId);
        return { ok: !!snapshot, snapshot };
      }
      case 'DELETE_SNAPSHOT':
        snapshots = snapshots.filter(s => s.id !== msg.snapshotId);
        return { ok: true };
      case 'RENAME_SNAPSHOT': {
        const snapshot = snapshots.find(s => s.id === msg.snapshotId);
        if (snapshot) snapshot.label = msg.label;
        return { ok: !!snapshot };
      }
      default: return unsupported;
    }
    publish();
    return { ok: true };
  };
}
