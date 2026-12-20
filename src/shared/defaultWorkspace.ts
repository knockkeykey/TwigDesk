import type { AppState, Workspace } from './types';
import { setUngroupedCollapsed, ungroupedKey } from './workspaceExpansion';
import { workspaceTodoView } from './workspaceTodos';

// Browser membership remains null. Only the card owns a window-specific identity.
export function defaultWindow(id: string): number | undefined {
  const match = /^ungrouped:(\d+)$/.exec(id);
  return match ? Number(match[1]) : undefined;
}

export function defaultWorkspace(state: AppState, windowId: number, save = false): Workspace {
  const saved = state.defaultWorkspaces?.find(ws => ws.windowId === windowId);
  if (saved) return saved;
  const legacy = state.settings.ungroupedAppearance;
  const ws: Workspace = {
    id: ungroupedKey(windowId), windowId, chromeGroupId: null,
    name: legacy?.name || '未分组', color: legacy?.color ?? 'blue',
    collapsed: false, activeTab: 'tree', todosEnabled: false, todos: [],
    dividers: [], rootOrder: [], createdAt: save ? Date.now() : 0, updatedAt: 0,
  };
  if (save) (state.defaultWorkspaces ??= []).push(ws);
  return ws;
}

export function workspaceForEdit(state: AppState, id: string) {
  const windowId = defaultWindow(id);
  if (windowId === undefined) return state.workspaces.find(ws => ws.id === id);
  if (state.windows?.length && !state.windows.some(win => win.windowId === windowId)) return undefined;
  return defaultWorkspace(state, windowId, true);
}

export function revealDefaultTree(state: AppState, windowId: number) {
  const ws = state.defaultWorkspaces?.find(w => w.windowId === windowId);
  if (ws) ws.activeTab = 'tree';
  setUngroupedCollapsed(state, windowId, false);
}

export function mergeDefaultWorkspace(state: AppState, from: number, to: number) {
  if (from === to) return;
  const source = state.defaultWorkspaces?.find(ws => ws.windowId === from);
  if (!source) return;
  const target = state.defaultWorkspaces?.find(ws => ws.windowId === to);
  if (!target) {
    source.windowId = to;
    source.id = ungroupedKey(to);
    return;
  }
  target.todos.push(...source.todos);
  target.stashedImages = [...target.stashedImages ?? [], ...source.stashedImages ?? []];
  target.todosEnabled = workspaceTodoView(target).todosEnabled || workspaceTodoView(source).todosEnabled;
  target.dividers.push(...source.dividers);
  target.updatedAt = Date.now();
  state.defaultWorkspaces = state.defaultWorkspaces!.filter(ws => ws !== source);
}
