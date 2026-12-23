import { tr } from './i18n';
import type { AppState, TabNode } from './types';
import { buildWorkspaceRootRows } from './tree';

export const TREE_COLORS = [
  { id: 'green', get label() { return tr("薄荷绿"); }, accent: '#83C5A1', tint: '#F4FAF7' },
  { id: 'purple', get label() { return tr("薰衣草紫"); }, accent: '#B5A0DF', tint: '#F8F6FC' },
  { id: 'orange', get label() { return tr("杏橙"); }, accent: '#E9B47C', tint: '#FEF8F2' },
  { id: 'blue', get label() { return tr("天空蓝"); }, accent: '#8AB4ED', tint: '#F4F8FE' },
  { id: 'pink', get label() { return tr("樱花粉"); }, accent: '#E5A1B7', tint: '#FDF5F8' },
  { id: 'yellow', get label() { return tr("奶油黄"); }, accent: '#DDC77E', tint: '#FDFBF2' },
] as const;

export type TreeColor = typeof TREE_COLORS[number]['id'];
export type TreeColorChoice = TreeColor | 'none' | 'auto';
export interface TreeColorSettings {
  enabled: boolean;
  automatic: boolean;
  intensity: 'subtle' | 'soft' | 'strong';
  backgroundOpacity?: number; // 0..100
  spacing: 'compact' | 'regular' | 'loose';
}
export const DEFAULT_TREE_BACKGROUND_OPACITY = 33;
export const DEFAULT_ORIGIN_RAIL_OPACITY = 33;
export const DEFAULT_VISIT_TRAIL_OPACITY = 33;
export const DEFAULT_TREE_COLORS: TreeColorSettings = {
  enabled: true,
  automatic: true,
  intensity: 'subtle',
  backgroundOpacity: DEFAULT_TREE_BACKGROUND_OPACITY,
  spacing: 'regular',
};

export function clampPercent(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function resolveTreeBackgroundOpacity(settings?: Partial<TreeColorSettings>): number {
  if (typeof settings?.backgroundOpacity === 'number' && Number.isFinite(settings.backgroundOpacity)) {
    return clampPercent(settings.backgroundOpacity, DEFAULT_TREE_BACKGROUND_OPACITY);
  }
  if (settings?.intensity === 'strong') return 90;
  if (settings?.intensity === 'soft') return 50;
  return DEFAULT_TREE_BACKGROUND_OPACITY;
}

export function setTreeColor(tabs: AppState['tabs'], tabId: number, choice: TreeColorChoice) {
  const root = tabs[tabId];
  if (!root || (!root.virtual && root.parentTabId != null)) return false;
  if (!root.virtual && !Object.values(tabs).some(child => child.parentTabId === tabId &&
      child.workspaceId === root.workspaceId && child.windowId === root.windowId)) return false;
  if (choice === 'auto') delete root.treeColor;
  else if (choice === 'none' || TREE_COLORS.some(c => c.id === choice)) root.treeColor = choice;
  else return false;
  return true;
}

export function visibleTreeColor(root: TabNode, hasChildren: boolean, settings: TreeColorSettings) {
  if (!settings.enabled || (!hasChildren && !root.virtual) || root.treeColor === 'none') return;
  // Nested blocks inherit through the tree unless explicitly recolored.
  const id = root.treeColor ?? (settings.automatic && root.parentTabId == null ? root.autoTreeColor : undefined);
  return TREE_COLORS.find(color => color.id === id);
}

// Keep the automatic choice on the root across moves, temporary nesting and browser ID remaps.
// Only sort scopes that actually need a new color, never on ordinary metadata updates.
export function assignTreeColors({ tabs, workspaces, settings }: AppState) {
  if (settings.treeColors?.enabled === false || settings.treeColors?.automatic === false) return;
  const scope = (t: TabNode) => t.workspaceId ?? t.windowId;
  const pending = new Map<string | number, TabNode[]>();
  const nodes = Object.values(tabs);
  for (const node of nodes) {
    const parent = node.parentTabId != null && tabs[node.parentTabId];
    if (parent && parent.parentTabId == null && !parent.treeColor && !parent.autoTreeColor &&
        scope(parent) === scope(node)) pending.set(scope(parent), []);
  }
  if (!pending.size) return;
  for (const node of nodes) pending.get(scope(node))?.push(node);
  for (const [id, members] of pending) {
    const workspace = workspaces.find(ws => ws.id === id);
    const roots = buildWorkspaceRootRows(members, [], workspace?.rootOrder)
      .flatMap(row => row.kind === 'tab' && row.item.children.length && row.item.node.treeColor !== 'none'
        ? [row.item.node] : []);
    const colorAt = (i: number) => roots[i]?.treeColor ?? roots[i]?.autoTreeColor;
    roots.forEach((root, i) => {
      if (colorAt(i)) return;
      let index = i % TREE_COLORS.length;
      while (TREE_COLORS[index].id === colorAt(i - 1) || TREE_COLORS[index].id === colorAt(i + 1)) {
        index = (index + 1) % TREE_COLORS.length;
      }
      root.autoTreeColor = TREE_COLORS[index].id;
    });
  }
}

// A search result may be rendered as a root even though its real parent was filtered out.
export function indexTreeRoots(tabs: AppState['tabs']) {
  const roots = new Map<number, TabNode>();
  const parents = new Set<number>();
  for (const node of Object.values(tabs)) {
    if (roots.has(node.tabId)) continue;
    let root = node;
    const path = new Set<number>();
    while (root.parentTabId != null && !path.has(root.tabId)) {
      const parent = tabs[root.parentTabId];
      if (!parent || parent.workspaceId !== node.workspaceId || parent.windowId !== node.windowId) break;
      path.add(root.tabId);
      parents.add(parent.tabId);
      root = roots.get(parent.tabId) ?? parent;
    }
    roots.set(node.tabId, root);
    for (const id of path) roots.set(id, root);
  }
  return { roots, parents };
}
