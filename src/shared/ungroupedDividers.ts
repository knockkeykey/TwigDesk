import { buildTabTree, type WorkspaceTreeRow } from './tree';
import type { AppState, RuntimeMessage, TabNode, WorkspaceDivider, WorkspaceRootEntry } from './types';

type DividerAction = Extract<RuntimeMessage, {
  type: 'ADD_DIVIDER' | 'UPDATE_DIVIDER' | 'DELETE_DIVIDER' | 'REORDER_WORKSPACE_ITEM';
  workspaceId: null;
}>;

export function isUngroupedDividerAction(msg: RuntimeMessage): msg is DividerAction {
  return (msg.type === 'ADD_DIVIDER' || msg.type === 'UPDATE_DIVIDER' ||
    msg.type === 'DELETE_DIVIDER' || msg.type === 'REORDER_WORKSPACE_ITEM') && msg.workspaceId === null;
}

// Loose tabs already have a durable tree order. Keep separators on adjacent roots so
// they follow browser ID remapping without a second ordering table keyed by window ID.
export function buildUngroupedRows(tabs: TabNode[], hideDividers = false): WorkspaceTreeRow[] {
  const rows: WorkspaceTreeRow[] = [];
  for (const item of buildTabTree(tabs)) {
    const dividers = hideDividers ? undefined : item.node.ungroupedDividers;
    for (const divider of dividers?.before ?? []) rows.push({ kind: 'divider', divider });
    rows.push({ kind: 'tab', item });
    for (const divider of dividers?.after ?? []) rows.push({ kind: 'divider', divider });
  }
  return rows;
}

function matches(row: WorkspaceTreeRow, ref: WorkspaceRootEntry) {
  return row.kind === 'tab'
    ? ref.kind === 'tab' && row.item.node.tabId === ref.tabId
    : ref.kind === 'divider' && row.divider.id === ref.id;
}

function saveDividers(rows: WorkspaceTreeRow[]) {
  let previous: TabNode | undefined;
  let pending: WorkspaceDivider[] = [];
  for (const row of rows) {
    if (row.kind === 'divider') {
      pending.push(row.divider);
      continue;
    }
    const tab = row.item.node;
    delete tab.ungroupedDividers;
    if (pending.length) {
      if (previous) (previous.ungroupedDividers ??= { before: [], after: [] }).after = pending;
      else tab.ungroupedDividers = { before: pending, after: [] };
      pending = [];
    }
    previous = tab;
  }
  if (previous && pending.length) (previous.ungroupedDividers ??= { before: [], after: [] }).after = pending;
}

export async function editUngroupedDividers(
  state: AppState,
  msg: DividerAction,
  newId: () => string,
  moveTab: (tabId: number) => Promise<{ ok: boolean; error?: string }>
) {
  const getTabs = () => Object.values(state.tabs).filter(t => t.workspaceId === null && t.windowId === msg.windowId);
  const tabs = getTabs();
  let rows = buildUngroupedRows(tabs);
  const missing = { ok: false, error: '标签或分隔线已变化，请重试' };
  if (!rows.length) return missing;
  if (msg.type === 'ADD_DIVIDER') {
    const divider: WorkspaceDivider = { id: newId(), label: msg.label?.trim() || undefined };
    let active = tabs.find(t => t.active);
    const seen = new Set<number>();
    while (active && active.parentTabId !== null && !seen.has(active.tabId)) {
      seen.add(active.tabId);
      active = state.tabs[active.parentTabId];
    }
    const index = rows.findIndex(row => row.kind === 'tab' && row.item.node === active);
    rows.splice(index < 0 ? rows.length : index + 1, 0, { kind: 'divider', divider });
    saveDividers(rows);
    return { ok: true, divider };
  }
  if (msg.type === 'REORDER_WORKSPACE_ITEM') {
    if (!rows.some(row => matches(row, msg.target))) return missing;
    if (msg.item.kind === 'tab') {
      const tab = state.tabs[msg.item.tabId];
      if (!tab) return missing;
      if (tab.workspaceId !== null || tab.parentTabId !== null || tab.windowId !== msg.windowId) {
        const result = await moveTab(tab.tabId);
        if (!result.ok) return result;
        rows = buildUngroupedRows(getTabs());
      }
    }
    const from = rows.findIndex(row => matches(row, msg.item));
    if (from < 0) return missing;
    const [item] = rows.splice(from, 1);
    const target = rows.findIndex(row => matches(row, msg.target));
    if (target < 0) return missing;
    const index = target + Number(msg.position === 'after');
    rows.splice(index, 0, item);
    if (item.kind === 'tab') {
      const roots = rows.flatMap(row => row.kind === 'tab' ? [row.item.node] : []);
      const position = roots.indexOf(item.item.node);
      const prev = roots[position - 1]?.order;
      const next = roots[position + 1]?.order;
      if (roots.length > 1) {
        if (next === undefined) item.item.node.order = prev + 1;
        else if (prev === undefined && next > 0) item.item.node.order = next / 2;
        else if (prev !== undefined && prev < next) item.item.node.order = (prev + next) / 2;
        else roots.forEach((tab, i) => { tab.order = i; });
      }
    }
  } else {
    const index = rows.findIndex(row => row.kind === 'divider' && row.divider.id === msg.dividerId);
    const row = rows[index];
    if (row?.kind !== 'divider') return missing;
    if (msg.type === 'DELETE_DIVIDER') rows.splice(index, 1);
    else row.divider.label = msg.label.trim() || undefined;
  }
  saveDividers(rows);
  return { ok: true };
}
