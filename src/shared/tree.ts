import type {
  TabNode,
  Workspace,
  WorkspaceDivider,
  WorkspaceRootEntry,
} from './types';

export interface TreeTabItem {
  node: TabNode;
  children: TreeTabItem[];
  depth: number;
}

export type WorkspaceTreeRow =
  | { kind: 'tab'; item: TreeTabItem }
  | { kind: 'divider'; divider: WorkspaceDivider };

export function compareTabOrder(a: TabNode, b: TabNode): number {
  return a.order - b.order || a.tabId - b.tabId;
}

export function buildTabTree(nodes: TabNode[]): TreeTabItem[] {
  const sorted = [...nodes].sort(compareTabOrder);
  const byId = new Map<number, TabNode>();
  for (const n of sorted) byId.set(n.tabId, n);

  const childrenMap = new Map<number | null, TabNode[]>();
  for (const n of sorted) {
    const validParent =
      n.parentTabId !== null && n.parentTabId !== n.tabId && byId.has(n.parentTabId)
        ? n.parentTabId
        : null;
    const list = childrenMap.get(validParent) ?? [];
    list.push(n);
    childrenMap.set(validParent, list);
  }

  const visited = new Set<number>();
  const build = (parentId: number | null, depth: number): TreeTabItem[] => {
    const list = childrenMap.get(parentId) ?? [];
    const result: TreeTabItem[] = [];
    for (const node of list) {
      if (visited.has(node.tabId)) continue;
      visited.add(node.tabId);
      result.push({
        node,
        depth,
        children: build(node.tabId, depth + 1),
      });
    }
    return result;
  };

  return build(null, 0);
}

export function isDescendant(
  tabs: Record<number, TabNode>,
  candidateChildId: number,
  ancestorId: number
): boolean {
  let curr = tabs[candidateChildId];
  const seen = new Set<number>();
  while (curr && curr.parentTabId !== null) {
    if (curr.parentTabId === ancestorId) return true;
    if (seen.has(curr.parentTabId)) break;
    seen.add(curr.parentTabId);
    curr = tabs[curr.parentTabId];
  }
  return false;
}

export function collectSubtreeIds(tabs: Record<number, TabNode>, rootTabId: number): number[] {
  const root = tabs[rootTabId];
  if (!root) return [];
  const result: number[] = [];
  const queue = [rootTabId];
  const seen = new Set<number>();
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
    for (const node of Object.values(tabs)) {
      if (node.parentTabId === id && node.workspaceId === root.workspaceId &&
        node.windowId === root.windowId && !seen.has(node.tabId)) {
        queue.push(node.tabId);
      }
    }
  }
  return result;
}

/** When an ungrouped root leaves, keep its dividers in the same window and visual slot. */
export function releaseUngroupedDividers(tabs: Record<number, TabNode>, root: TabNode, promoted: TabNode[] = []) {
  const lines = root.ungroupedDividers;
  if (!lines || root.workspaceId !== null || root.parentTabId !== null) return;
  delete root.ungroupedDividers;
  if (promoted.length) {
    if (lines.before.length) (promoted[0].ungroupedDividers ??= { before: [], after: [] }).before.unshift(...lines.before);
    if (lines.after.length) (promoted[promoted.length - 1].ungroupedDividers ??= { before: [], after: [] }).after.push(...lines.after);
    return;
  }
  const roots = Object.values(tabs).filter(t => t.workspaceId === null && t.windowId === root.windowId && t.parentTabId === null)
    .sort((a, b) => a.order - b.order || a.tabId - b.tabId);
  const index = roots.indexOf(root);
  const previous = roots[index - 1];
  const next = roots[index + 1];
  if (previous) (previous.ungroupedDividers ??= { before: [], after: [] }).after.push(...lines.before, ...lines.after);
  else if (next) (next.ungroupedDividers ??= { before: [], after: [] }).before.unshift(...lines.before, ...lines.after);
}

/** Close one row while keeping its surviving children in its visual slot. */
export function removeTabFromTree(
  tabs: Record<number, TabNode>,
  tabId: number,
  workspace?: Workspace,
  promoteChildren = true
): void {
  const removed = tabs[tabId];
  if (!removed) return;
  const children = promoteChildren
    ? Object.values(tabs).filter(tab => tab.parentTabId === tabId &&
      tab.workspaceId === removed.workspaceId && tab.windowId === removed.windowId)
      .sort((a, b) => a.order - b.order || a.tabId - b.tabId)
    : [];

  releaseUngroupedDividers(tabs, removed, children);

  // Complete partial/legacy ordering before the parent disappears from the tree.
  if (workspace) {
    const order = buildWorkspaceRootRows(
      Object.values(tabs).filter(tab => tab.workspaceId === workspace.id),
      workspace.dividers, workspace.rootOrder
    );
    workspace.rootOrder = order.flatMap<WorkspaceRootEntry>(row => row.kind === 'divider'
      ? [{ kind: 'divider' as const, id: row.divider.id }]
      : row.item.node.tabId === tabId
        ? children.filter(tab => tab.workspaceId === workspace.id)
          .map(tab => ({ kind: 'tab' as const, tabId: tab.tabId }))
        : [{ kind: 'tab' as const, tabId: row.item.node.tabId }]);
  }

  if (children.length) {
    const siblings = Object.values(tabs).filter(tab =>
      tab.workspaceId === removed.workspaceId && tab.windowId === removed.windowId &&
      tab.parentTabId === removed.parentTabId
    ).sort((a, b) => a.order - b.order || a.tabId - b.tabId);
    const next = siblings.flatMap(tab => tab.tabId === tabId ? children : [tab]);
    const baseOrder = Math.min(...siblings.map(tab => tab.order));
    next.forEach((tab, index) => { tab.order = baseOrder + index * 0.001; });
    for (const child of children) child.parentTabId = removed.parentTabId;
  }
  delete tabs[tabId];
}

/**
 * Build ordered root rows (root tab trees interleaved with workspace dividers).
 * Respects `rootOrder` when present; any unindexed root tabs or dividers are appended.
 */
export function buildWorkspaceRootRows(
  nodes: TabNode[],
  dividers: WorkspaceDivider[] = [],
  rootOrder: WorkspaceRootEntry[] = []
): WorkspaceTreeRow[] {
  const tree = buildTabTree(nodes);
  const treeByTabId = new Map<number, TreeTabItem>();
  for (const item of tree) {
    treeByTabId.set(item.node.tabId, item);
  }

  const dividerById = new Map<string, WorkspaceDivider>();
  for (const d of dividers) {
    dividerById.set(d.id, d);
  }

  const placedTabs = new Set<number>();
  const placedDividers = new Set<string>();
  const rows: WorkspaceTreeRow[] = [];

  for (const entry of rootOrder) {
    if (entry.kind === 'tab') {
      const item = treeByTabId.get(entry.tabId);
      if (item && !placedTabs.has(entry.tabId)) {
        placedTabs.add(entry.tabId);
        rows.push({ kind: 'tab', item });
      }
    } else {
      const divider = dividerById.get(entry.id);
      if (divider && !placedDividers.has(entry.id)) {
        placedDividers.add(entry.id);
        rows.push({ kind: 'divider', divider });
      }
    }
  }

  for (const item of tree) {
    if (!placedTabs.has(item.node.tabId)) {
      placedTabs.add(item.node.tabId);
      rows.push({ kind: 'tab', item });
    }
  }

  for (const divider of dividers) {
    if (!placedDividers.has(divider.id)) {
      placedDividers.add(divider.id);
      rows.push({ kind: 'divider', divider });
    }
  }

  return rows;
}

/**
 * Flatten a list of TreeTabItems in pre-order DFS to produce Chrome tab strip order.
 */
export function flattenTreeTabIds(items: TreeTabItem[]): number[] {
  const result: number[] = [];
  const walk = (list: TreeTabItem[]) => {
    for (const item of list) {
      result.push(item.node.tabId);
      if (item.children.length > 0) walk(item.children);
    }
  };
  walk(items);
  return result;
}
