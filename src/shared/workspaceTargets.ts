import type { AppState, Workspace } from './types';
import { normalizePanelOrder } from './widgets';

export type WorkspaceTarget =
  | { kind: 'workspace'; workspace: Workspace }
  | { kind: 'ungrouped' };

export function workspaceTargets(state: AppState, windowId: number | null): WorkspaceTarget[] {
  const byId = new Map(state.workspaces.map(ws => [ws.id, ws]));
  return normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets ?? []).flatMap<WorkspaceTarget>(ref => {
    if (ref.kind === 'ungrouped') return [{ kind: 'ungrouped' }];
    const ws = ref.kind === 'workspace' ? byId.get(ref.id) : undefined;
    if (!ws || (windowId !== null && ws.windowId !== null && ws.windowId !== windowId)) return [];
    return [{ kind: 'workspace', workspace: ws }];
  });
}
