import { tr } from './i18n';
import type { RuntimeMessage, Workspace } from './types';

export function hasTodoData(ws: Workspace): boolean {
  return !!(ws.todos?.length || ws.stashedImages?.length);
}

// Only infer visibility for legacy workspaces. A confirmed close survives reload and restore.
export function workspaceTodoView(ws: Workspace): { todosEnabled: boolean; activeTab: Workspace['activeTab'] } {
  const todosEnabled = typeof ws.todosEnabled === 'boolean' ? ws.todosEnabled : hasTodoData(ws);
  return { todosEnabled, activeTab: todosEnabled && ws.activeTab === 'todos' ? 'todos' : 'tree' };
}

type WorkspaceUpdate = Extract<RuntimeMessage, { type: 'UPDATE_WORKSPACE' }>;

export function updateWorkspace(ws: Workspace, { patch, confirmHideTodos }: WorkspaceUpdate): string | undefined {
  if (patch.todosEnabled === false && hasTodoData(ws) && confirmHideTodos !== true) {
    return tr("工作区内有待办或暂存图片，请确认后再关闭");
  }
  if (patch.activeTab === 'todos' && !(patch.todosEnabled ?? workspaceTodoView(ws).todosEnabled)) {
    return tr("请先在「更多」中开启待办");
  }
  Object.assign(ws, patch, { updatedAt: Date.now() });
  if (patch.todosEnabled === false) ws.activeTab = 'tree';
}
