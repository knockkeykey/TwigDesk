import type { AppState, Settings, Workspace } from './types';

export const DEFAULT_EXPANDED_WORKSPACES = 3;

export function workspaceLimit(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
    ? value : DEFAULT_EXPANDED_WORKSPACES;
}

export function expansionLimit(settings: Settings): number {
  return settings.limitExpandedWorkspaces === false ? Infinity : workspaceLimit(settings.maxExpandedWorkspaces);
}

export const ungroupedKey = (windowId: number) => `ungrouped:${windowId}`;

export function setUngroupedCollapsed(state: AppState, windowId: number, collapsed: boolean) {
  const id = ungroupedKey(windowId);
  const order = state.expandedWorkspaceIds ??= [];
  if (collapsed) state.expandedWorkspaceIds = order.filter(key => key !== id);
  else if (!order.includes(id)) order.push(id);
}

export function setAllWorkspacesCollapsed(state: AppState, collapsed: boolean, windowId?: number) {
  const windows = windowId === undefined ? state.expansionWindowIds ?? [] : [windowId];
  const scoped = state.workspaces.filter(ws => windowId === undefined || ws.windowId === windowId);
  const ids = new Set(scoped.map(ws => ws.id));
  const loose = windows.map(ungroupedKey);
  const now = Date.now();
  for (const ws of scoped) {
    if (ws.collapsed !== collapsed) {
      ws.collapsed = collapsed;
      ws.updatedAt = now;
    }
  }
  for (const id of loose) ids.add(id);
  const order = state.expandedWorkspaceIds = (state.expandedWorkspaceIds ?? []).filter(id => !ids.has(id));
  if (collapsed) return;
  // A batch opens in visible order, including a repositioned ungrouped card.
  for (const ref of state.panelOrder) {
    if (ref.kind === 'workspace' && ids.delete(ref.id)) order.push(ref.id);
    if (ref.kind === 'ungrouped') for (const id of loose) if (ids.delete(id)) order.push(id);
  }
  order.push(...ids);
}

type Card = Pick<Workspace, 'id' | 'windowId' | 'collapsed'>;

// The ungrouped card has no Workspace record. Its presence in the shared
// opening order is its expanded state, including during undo and redo.
export function syncWorkspaceExpansion(
  state: AppState,
  onCollapse?: (ws: Card, limit: number) => void,
  windowIds: Iterable<number> = state.windows?.map(win => win.windowId) ?? []
): void {
  const known = new Set(state.expansionWindowIds);
  const windows = state.expansionWindowIds = [...windowIds];
  const order = state.expandedWorkspaceIds ?? [];
  const open = new Set(order);
  const pending = new Map<string, Card>();
  const ordered: Card[] = [];
  for (const windowId of windows) {
    const id = ungroupedKey(windowId);
    const card = { id, windowId, collapsed: false };
    if (open.has(id)) pending.set(id, card);
    // On upgrade, keep existing workspaces ahead of the default-open card.
    else if (!known.has(windowId)) ordered.push(card);
  }
  for (const ws of state.workspaces) if (!ws.collapsed) pending.set(ws.id, ws);
  for (const id of order) {
    const ws = pending.get(id);
    if (ws) {
      ordered.push(ws);
      pending.delete(id);
    }
  }
  for (const ws of pending.values()) ordered.push(ws);

  const limit = expansionLimit(state.settings);
  const counts = new Map<Workspace['windowId'], number>();
  for (let i = ordered.length - 1; i >= 0; i--) {
    const ws = ordered[i];
    const count = (counts.get(ws.windowId) ?? 0) + 1;
    counts.set(ws.windowId, count);
    if (count > limit) {
      ws.collapsed = true;
      onCollapse?.(ws, limit);
    }
  }
  state.expandedWorkspaceIds = ordered.filter(ws => !ws.collapsed).map(ws => ws.id);
}
