import { tr } from './i18n';
import { setUngroupedCollapsed } from './workspaceExpansion';
import { revealTabInTree, setTabExpansionOrder } from './treeExpansion';
import { revealDefaultTree } from './defaultWorkspace';
import type { AppState, TabNode, WorkspaceRootEntry, WorkspaceTarget } from './types';
import { buildTabTree, type TreeTabItem, buildWorkspaceRootRows, releaseUngroupedDividers } from './tree';
import { getEffectiveTag } from './tagEngine';

export type VirtualPlacement =
  | { mode: 'root' }
  | { mode: 'wrap'; tabIds: number[] };

export type VirtualCreation = WorkspaceTarget & { placement: VirtualPlacement; title: string };

export function realTabCount(tabs: TabNode[]) {
  return tabs.reduce((sum, tab) => sum + Number(!tab.virtual), 0);
}

// IDs are local to the tree. Recovery also uses negative IDs, so always check
// the explicit marker for identity and reserve pending IDs when allocating.
export function newVirtualId(state: AppState) {
  const pending = new Set([...(state.ungroupedRecoveryTabs ?? []),
    ...state.workspaces.flatMap(ws => ws.recoveryTabs ?? [])].map(tab => tab.tabId));
  let id: number;
  do { id = -2 - crypto.getRandomValues(new Uint32Array(1))[0]; }
  while (state.tabs[id] || pending.has(id));
  return id;
}

// Wrap the first selected branch in
// visual order. Selecting an ancestor keeps its entire subtree intact.
function selectedBranches(roots: TreeTabItem[], tabIds: number[]) {
  const pending = new Set(tabIds);
  const branches: TreeTabItem[] = [];
  function visit(item: TreeTabItem, covered: boolean) {
    const selected = pending.delete(item.node.tabId);
    if (selected && !covered) branches.push(item);
    for (const child of item.children) visit(child, covered || selected);
  }
  for (const root of roots) visit(root, false);
  return pending.size ? [] : branches;
}

function virtualNode(state: AppState, workspaceId: string | null, windowId: number, title: string): TabNode {
  return {
    virtual: true, title: title.trim().slice(0, 150), tabId: newVirtualId(state), workspaceId, windowId,
    parentTabId: null, order: 0, url: '',
    active: false, discarded: false, audible: false, muted: false, collapsed: false,
    openedExternally: false, autoTag: null, manualTag: null,
  };
}

// Replace the tree slot without promoting its children or changing their creation source.
export function replaceWithVirtualTab(state: AppState, source: TabNode, title: string) {
  return replaceTreeSlot(state, source, virtualNode(state, source.workspaceId, source.windowId, title));
}

export function replaceTreeSlot(state: AppState, source: TabNode, replacement: TabNode) {
  const { workspaceId, windowId, parentTabId, order, collapsed, treeColor, autoTreeColor, tagEmoji, ungroupedDividers } = source;
  const node: TabNode = {
    ...replacement, workspaceId, windowId, parentTabId, order, collapsed, treeColor, autoTreeColor, tagEmoji, ungroupedDividers,
    manualTag: getEffectiveTag(source),
  };
  const ws = state.workspaces.find(w => w.id === workspaceId);
  for (const ref of ws?.rootOrder ?? []) {
    if (ref.kind === 'tab' && ref.tabId === source.tabId) ref.tabId = node.tabId;
  }
  const pending = (ws ? ws.recoveryTabs : state.ungroupedRecoveryTabs) ?? [];
  for (const child of [...Object.values(state.tabs), ...pending]) {
    if (child.parentTabId === source.tabId) child.parentTabId = node.tabId;
  }
  if (state.expandedTreeIds) {
    state.expandedTreeIds = state.expandedTreeIds.map(id => id === source.tabId ? node.tabId : id);
  }
  delete state.tabs[source.tabId];
  state.tabs[node.tabId] = node;
  return node;
}

export function createVirtualTab(state: AppState, request: VirtualCreation) {
  const { workspaceId, placement } = request;
  const ws = state.workspaces.find(w => w.id === workspaceId);
  const windowId = request.workspaceId === null ? request.windowId : ws?.windowId;
  if (windowId == null) throw new Error(tr("工作区已不存在"));
  const tabs = Object.values(state.tabs).filter(t => t.workspaceId === workspaceId && t.windowId === windowId);
  const rows = buildWorkspaceRootRows(tabs, ws?.dividers, ws?.rootOrder);
  const roots = rows.flatMap(row => row.kind === 'tab' ? [row.item] : []);
  const order = rows.map<WorkspaceRootEntry>(row => row.kind === 'tab'
    ? { kind: 'tab', tabId: row.item.node.tabId } : { kind: 'divider', id: row.divider.id });
  const node = virtualNode(state, workspaceId, windowId, request.title);
  const { tabId } = node;
  node.order = Math.max(-1, ...roots.map(r => r.node.order)) + 1;
  const children = placement.mode === 'wrap'
    ? selectedBranches(roots, placement.tabIds).map(item => item.node) : [];
  if (placement.mode !== 'root') {
    if (!children.length) throw new Error(tr("标签位置已变化，请重新选择"));
    node.parentTabId = children[0].parentTabId;
    node.order = children[0].order;
  }
  if (ws) {
    if (node.parentTabId === null) {
      const reference = children[0]?.tabId;
      const index = order.findIndex(row => row.kind === 'tab' && row.tabId === reference);
      order.splice(index < 0 ? order.length : index, 0, { kind: 'tab', tabId });
    }
    const moved = new Set(children.map(t => t.tabId));
    ws.rootOrder = order.filter(row => row.kind !== 'tab' || !moved.has(row.tabId));
    ws.activeTab = 'tree';
    ws.collapsed = false;
    ws.updatedAt = Date.now();
  } else {
    revealDefaultTree(state, windowId);
  }
  for (const [index, child] of children.entries()) {
    releaseUngroupedDividers(state.tabs, child, index === 0 ? [node] : []);
    child.order = index;
    child.parentTabId = tabId;
  }
  state.tabs[tabId] = node;
  if (children.length > 0) {
    if (node.parentTabId === null) setTabExpansionOrder(state, node);
    else revealTabInTree(state, tabId);
  }
  return node;
}

// Keep ordinary search results compact. Include the full path for a virtual
// branch, and reveal all of its descendants if its own name matches.
export function searchTree(tabs: TabNode[], matches: (tab: TabNode) => boolean) {
  if (!tabs.some(t => t.virtual)) return tabs.filter(matches);
  const visible = new Set<number>();
  function visit(item: TreeTabItem, inVirtual: boolean, showAll: boolean): boolean {
    const { node } = item;
    const hit = showAll || matches(node);
    const includePath = inVirtual || !!node.virtual;
    let pathHit = hit && includePath;
    for (const child of item.children) {
      if (visit(child, includePath, showAll || (hit && !!node.virtual))) pathHit = true;
    }
    if (hit || pathHit) visible.add(node.tabId);
    return pathHit;
  }
  for (const root of buildTabTree(tabs)) visit(root, false, false);
  return tabs.filter(t => visible.has(t.tabId));
}

export function descendantCounts(tabs: TabNode[]) {
  const counts = new Map<number, number>();
  if (!tabs.some(t => t.virtual)) return counts;
  function visit({ node, children }: TreeTabItem): number {
    const count = children.reduce((sum, item) => sum + visit(item), 0);
    counts.set(node.tabId, count);
    return count + Number(!node.virtual);
  }
  buildTabTree(tabs).forEach(visit);
  return counts;
}
