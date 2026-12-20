import type { AppState, Settings, TabNode } from './types';

/** The default keeps up to three root trees open in each workspace. */
export const DEFAULT_EXPANDED_TREES = 3;

export function treeLimit(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
    ? value : DEFAULT_EXPANDED_TREES;
}

export function treeExpansionLimit(settings: Settings): number {
  return settings.limitExpandedTrees === false ? Infinity : treeLimit(settings.maxExpandedTrees);
}

function effectiveParentId(tabs: Record<number, TabNode>, node: TabNode): number | null {
  if (node.parentTabId === null || node.parentTabId === node.tabId) return null;
  const parent = tabs[node.parentTabId];
  if (!parent || parent.workspaceId !== node.workspaceId || parent.windowId !== node.windowId) {
    return null;
  }
  return parent.tabId;
}

function isRootTree(tabs: Record<number, TabNode>, node: TabNode, childIds: Set<number>): boolean {
  return effectiveParentId(tabs, node) === null && childIds.has(node.tabId);
}

function treeScope(node: TabNode): string {
  return node.workspaceId !== null ? `ws:${node.workspaceId}` : `ungrouped:${node.windowId}`;
}

export function findTreeRoot(tabs: Record<number, TabNode>, tabId: number): TabNode | undefined {
  let current = tabs[tabId];
  const seen = new Set<number>();
  while (current && !seen.has(current.tabId)) {
    seen.add(current.tabId);
    const parentId = effectiveParentId(tabs, current);
    if (parentId === null) return current;
    current = tabs[parentId];
  }
  return current;
}

/** Keep root-tree expansion order in sync and fold the oldest excess roots. */
export function syncTreeExpansion(
  state: AppState,
  onCollapse?: (node: TabNode, limit: number) => void,
): void {
  const tabs = Object.values(state.tabs);
  const childIds = new Set<number>();
  const activeRoots = new Set<number>();
  for (const tab of tabs) {
    const parentId = effectiveParentId(state.tabs, tab);
    if (parentId !== null) childIds.add(parentId);
    if (tab.active) {
      const root = findTreeRoot(state.tabs, tab.tabId);
      if (root) activeRoots.add(root.tabId);
    }
  }

  const roots = tabs
    .filter(tab => isRootTree(state.tabs, tab, childIds))
    .sort((a, b) => a.order - b.order || a.tabId - b.tabId);
  const byId = new Map(roots.map(node => [node.tabId, node]));
  const ordered: TabNode[] = [];
  const seen = new Set<number>();
  const previous = state.expandedTreeIds ?? [];

  // Stale IDs, closed roots and collapsed roots do not consume a slot.
  for (const id of previous) {
    const node = byId.get(id);
    if (node && !node.collapsed && !seen.has(id)) {
      seen.add(id);
      ordered.push(node);
    }
  }
  // Newly created or legacy roots are newest after their current visual order,
  // preferring a root that contains the active tab when seeding untracked roots.
  const untrackedActive: TabNode[] = [];
  for (const node of roots) {
    if (!node.collapsed && !seen.has(node.tabId)) {
      seen.add(node.tabId);
      if (activeRoots.has(node.tabId)) untrackedActive.push(node);
      else ordered.push(node);
    }
  }
  ordered.push(...untrackedActive);

  const limit = treeExpansionLimit(state.settings);
  const counts = new Map<string, number>();
  for (let i = ordered.length - 1; i >= 0; i--) {
    const node = ordered[i];
    const scope = treeScope(node);
    const count = (counts.get(scope) ?? 0) + 1;
    counts.set(scope, count);
    if (count > limit) {
      node.collapsed = true;
      onCollapse?.(node, limit);
    }
  }
  state.expandedTreeIds = ordered.filter(node => !node.collapsed).map(node => node.tabId);
}

/** Record a user toggle or focus change before the shared normalizer applies the limit. */
export function setTabExpansionOrder(state: AppState, node: TabNode): void {
  if (effectiveParentId(state.tabs, node) !== null) return;
  const order = (state.expandedTreeIds ?? []).filter(id => id !== node.tabId);
  if (!node.collapsed) order.push(node.tabId);
  state.expandedTreeIds = order;
}

/** Expand every collapsed ancestor of `tabId` and promote its root tree to newest. */
export function revealTabInTree(state: AppState, tabId: number): boolean {
  const start = state.tabs[tabId];
  if (!start) return false;
  let changed = false;
  let root = start;
  const seen = new Set<number>([start.tabId]);
  let parentId = effectiveParentId(state.tabs, start);
  while (parentId !== null && !seen.has(parentId)) {
    seen.add(parentId);
    const ancestor = state.tabs[parentId];
    if (!ancestor) break;
    if (ancestor.collapsed) {
      ancestor.collapsed = false;
      changed = true;
    }
    root = ancestor;
    parentId = effectiveParentId(state.tabs, ancestor);
  }
  if (root.tabId !== start.tabId && !root.collapsed) {
    const prev = state.expandedTreeIds ?? [];
    if (prev[prev.length - 1] !== root.tabId) changed = true;
    setTabExpansionOrder(state, root);
  }
  return changed;
}
