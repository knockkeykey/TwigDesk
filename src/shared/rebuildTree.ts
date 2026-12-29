import { allowedPage, sectionParents, type AiLayout, type VirtualFolderFactory } from './aiPlan';
import { mergeSections } from './combinedPlan';
import { tr } from './i18n';
import { buildWorkspaceRootRows } from './tree';
import type { AiOrganizeSection, AppState, TabNode } from './types';

export interface RebuildScope {
  mode: 'organize' | 'combined';
  frozen: number[];
  reasons: Record<number, TabNode['reviewReason']>;
  folders: boolean;
  layout: AiLayout;
}

export function isBlank(node: TabNode) {
  return /^(?:about:blank|(?:chrome|edge):\/\/newtab\/?)(?:[?#].*)?$/.test(node.url);
}

// A protected child retains its path, but does not block its siblings.
export function rebuildScope(state: AppState, tabs: TabNode[], layout: AiLayout,
  mode: RebuildScope['mode'], valid: (tab: TabNode) => boolean | undefined): RebuildScope {
  const byId = new Map(tabs.map(t => [t.tabId, t]));
  const frozen = new Set<number>();
  const protect = (id: number | null) => {
    while (id != null && byId.has(id) && !frozen.has(id)) {
      frozen.add(id);
      id = byId.get(id)!.parentTabId;
    }
  };
  for (const tab of tabs) {
    if (!tab.virtual && (!valid(tab) || (!isBlank(tab) && !allowedPage(tab.url, state.settings)))) protect(tab.tabId);
  }
  for (const t of [...state.ungroupedRecoveryTabs ?? [], ...state.workspaces.flatMap(w => w.recoveryTabs ?? [])])
    protect(t.parentTabId);
  return { mode, reasons: {}, frozen: [...frozen].sort((a,b) => a-b), folders: !!state.settings.aiOrganizeVirtualFolder, layout };
}

export function reviewReason(tab: TabNode): NonNullable<TabNode['reviewReason']> {
  if (isBlank(tab)) return 'blank';
  if (/\.(?:gif|png|jpe?g|webp|svg|ico)(?:$|[?#])/i.test(tab.url)) return 'resource';
  return 'uncertain';
}

export function reviewText(reason: TabNode['reviewReason']) {
  switch (reason) {
    case 'manual': return tr("{0} · 手动", tr("待确认"));
    case 'ambiguous': return tr("可能属于多个项目，需要你选择");
    case 'insufficient': return tr("标题和页面信息不足，无法判断用途");
    case 'blank': return tr("新标签页或空白页，没有可分析的内容");
    case 'resource': return tr("独立图片，缺少所属项目的线索");
    default: return tr("AI 未能确定所属项目或任务");
  }
}

export function rebuildSections(scope: RebuildScope, tabs: TabNode[], groups: AiOrganizeSection[]) {
  const result = mergeSections(groups.filter(s => !/^(待确认|其他页面|杂项页面|miscellaneous|unclassified)$/i.test(s.title)))
    .map(s => ({ ...s, wrapVirtual: scope.folders && s.tabIds.length > 1 }));
  const covered = new Set([...scope.frozen, ...result.flatMap(s => s.tabIds)]);
  const pending = tabs.filter(t => !t.virtual && !covered.has(t.tabId)).map(t => t.tabId);
  for (const tab of tabs) {
    if (!pending.includes(tab.tabId)) delete scope.reasons[tab.tabId];
    else {
      const local = reviewReason(tab);
      if (local !== 'uncertain' || !scope.reasons[tab.tabId]) scope.reasons[tab.tabId] = local;
    }
  }
  const sections: AiOrganizeSection[] = result;
  if (pending.length) sections.push({ title: tr("待确认"), tabIds: pending, review: true });
  return sections;
}

export function describeRebuild(scope: RebuildScope, tabs: TabNode[], sections: AiOrganizeSection[], moving: boolean) {
  const frozen = new Set(scope.frozen);
  const folders = tabs.filter(t => t.virtual && !frozen.has(t.tabId));
  const retained = new Set(frozen);
  const reuse = new Map<AiOrganizeSection, TabNode>();
  const key = (s: string) => s.normalize('NFKC').trim().toLowerCase();
  for (const s of sections) {
    if (moving || !s.wrapVirtual || s.review || s.tabIds.length < 2) continue;
    const match = folders.find(t => !retained.has(t.tabId) && key(t.title) === key(s.title));
    if (match) {
      reuse.set(s, match);
      retained.add(match.tabId);
    }
  }
  const preserved = folders.filter(t => !retained.has(t.tabId) && (t.manualTag || t.tagEmoji || t.treeColor || t.autoTag));
  for (const t of preserved) retained.add(t.tabId);
  const removed = folders.filter(t => !retained.has(t.tabId));
  const parents = new Map<number, number>();
  for (const s of sections) {
    const links = sectionParents(s);
    for (const id of s.tabIds) {
      const parent = links[id] ?? reuse.get(s)?.tabId;
      if (parent) parents.set(id, parent);
    }
  }
  const changed = tabs.filter(t => t.parentTabId != null && !frozen.has(t.tabId) && parents.get(t.tabId) !== t.parentTabId);
  return { reuse, preserved, removed, changed };
}

// Rebuild only the source. Cross-workspace groups have already been appended
// to their destinations. A review section always stays local and comes last.
export function rebuildLayout(state: AppState, scope: RebuildScope, tabs: TabNode[], sections: AiOrganizeSection[],
  makeId: () => string, createFolder: VirtualFolderFactory): AiLayout {
  const { reuse, preserved, removed } = describeRebuild(scope, tabs, sections, false);
  const fixed = new Set(scope.frozen);
  const old = buildWorkspaceRootRows(tabs, scope.layout.dividers, scope.layout.rootOrder);
  const roots = old.flatMap(row => row.kind === 'tab' ? [row.item.node] : []);
  const layout: AiLayout = { rootOrder: [], dividers: [] };
  const append = (tab: TabNode) => layout.rootOrder.push({ kind: 'tab', tabId: tab.tabId });
  for (const t of removed) delete state.tabs[t.tabId];
  for (const t of tabs) {
    delete t.ungroupedDividers;
    if (fixed.has(t.tabId)) continue;
    t.parentTabId = null;
    delete t.reviewReason;
  }
  for (const t of preserved) append(t);
  const pending = sections.filter(s => s.review);
  const classified = sections.filter(s => !s.review);
  const singles = classified.filter(s => s.tabIds.length === 1);
  for (const s of singles) append(state.tabs[s.tabIds[0]]);
  for (const s of [...classified.filter(s => s.tabIds.length > 1), ...pending]) {
    const parents = sectionParents(s);
    const direct = s.tabIds.filter(id => !parents[id]);
    let folder: TabNode | undefined;
    if (s.wrapVirtual && !s.review) {
      folder = reuse.get(s) ?? createFolder(s.title, direct);
      folder.title = s.title;
      folder.collapsed = true;
      append(folder);
    } else {
      const id = (s.review ? 'review-' : '') + makeId();
      layout.dividers.push({ id, label: s.title, autoGenerated: true });
      layout.rootOrder.push({ kind: 'divider', id });
    }
    s.tabIds.forEach((id, idx) => {
      const node = state.tabs[id];
      node.parentTabId = parents[id] ?? folder?.tabId ?? null;
      node.order = idx;
      if (s.review) node.reviewReason = scope.reasons[id] ?? 'manual';
      if (node.parentTabId === null) append(node);
    });
  }
  // Keep protected roots in their original relative slots, without splitting
  // a named section or placing unrelated pages below the review heading.
  const slots = roots.filter(t => fixed.has(t.tabId));
  const firstDivider = layout.rootOrder.findIndex(r => r.kind === 'divider');
  let limit = firstDivider < 0 ? layout.rootOrder.length : firstDivider;
  for (const t of slots) {
    layout.rootOrder.splice(Math.min(roots.indexOf(t), limit++), 0, { kind: 'tab', tabId: t.tabId });
  }
  layout.rootOrder.forEach((row, i) => { if (row.kind === 'tab') state.tabs[row.tabId].order = i; });
  return layout;
}
