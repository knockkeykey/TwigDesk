import { rebuildScope, type RebuildScope } from '../shared/rebuildTree';
import { tr } from '../shared/i18n';
import { aiRoots, destinations, layoutSignature, parseSections, type AiLayout } from '../shared/aiPlan';
import { groupedPages, retainedSections } from '../shared/combinedPlan';
import { buildWorkspaceRootRows } from '../shared/tree';
import type { AiOrganizeSection, AppState, RuntimeMessage, TabNode } from '../shared/types';
import { ungroupedLayout } from '../shared/ungroupedDividers';
import { cleanupPool } from './aiPreview';
import { combinedTicket } from './combinedPreview';

type Apply = Extract<RuntimeMessage, { type: 'APPLY_COMBINED' }>;
type Result = { ok: boolean; error?: string; closedCount?: number; partial?: boolean; applied?: number };

function structure(tabs: TabNode[], layout: AiLayout, common: Set<number>) {
  const rows = buildWorkspaceRootRows(tabs, layout.dividers, layout.rootOrder);
  return JSON.stringify(rows.map(row => row.kind === 'divider' ? row.divider : row.item.node.tabId)
    .filter(row => typeof row !== 'number' || common.has(row)));
}

// Inner operations bypass the message queue. The outer action alone owns the
// safety snapshot, session recovery ids, history entry and persistence.
export async function applyCombined(state: AppState, msg: Apply, execute: (m: RuntimeMessage) => Promise<unknown>,
  rebuild: (scope: RebuildScope, sections: AiOrganizeSection[], moving: boolean, windowId: number) => Promise<Result>) {
  const ticket = await combinedTicket(msg.planId);
  const stale = { ok: false, error: tr("页面或工作区结构已变化，请重新分析。本次未关闭任何页面。") };
  if (!ticket || ticket.workspaceId !== msg.workspaceId || (msg.workspaceId === null && ticket.windowId !== msg.windowId)) return stale;
  const { windowId, plan, moving } = ticket;
  if (state.settings.aiEnabled === false && (plan.aiCleanup || plan.aiOrganize || moving)) return stale;
  const ws = state.workspaces.find(w => w.id === msg.workspaceId);
  if (msg.workspaceId !== null && ws?.windowId !== windowId) return stale;
  const scoped = () => Object.values(state.tabs).filter(t => t.workspaceId === msg.workspaceId && t.windowId === windowId);
  let live = new Map((await chrome.tabs.query({ windowId })).map(t => [t.id,t]));
  const tabs = scoped();
  const expected = new Map(plan.tabs.map(t => [t.tabId,t]));
  const choices = new Map(plan.suggestions.map(s => [s.tabId,s]));
  const close = new Set(msg.tabIds);
  const allowed = new Set(plan.sections.flatMap(s => s.tabIds));
  const requested = msg.sections.flatMap(s => s.tabIds);
  if (msg.tabIds.some(id => !choices.has(id)) || requested.some(id => close.has(id) || !allowed.has(id))) return stale;
  const targets = moving ? destinations(state, windowId, msg.workspaceId) : [];
  const common = new Set(tabs.filter(t => expected.has(t.tabId)).map(t => t.tabId));
  if (requested.length && (structure(plan.tabs, ticket.layout, common) !== structure(tabs, ws ?? ungroupedLayout(tabs), common) ||
    tabs.some(t => common.has(t.tabId) && t.parentTabId !== expected.get(t.tabId)?.parentTabId) ||
    JSON.stringify(targets.map(({id,name}) => ({id,name}))) !== JSON.stringify(plan.targets))) return stale;

  const unchanged = (id: number) => {
    const tab = live.get(id), node = state.tabs[id], prev = expected.get(id);
    return !!(tab && node && prev && !tab.pendingUrl && !tab.pinned && !tab.incognito &&
      (tab.groupId ?? -1) === (ws?.chromeGroupId ?? -1) && node.windowId === windowId &&
      node.workspaceId === msg.workspaceId && node.url === prev.url && tab.url === prev.url);
  };
  const scope = plan.rebuild;
  if (scope && requested.length) {
    const current = rebuildScope(state, tabs, ticket.layout, scope.mode, t => unchanged(t.tabId));
    if (!state.settings.organizeUseAi || current.folders !== scope.folders ||
        JSON.stringify(current.frozen) !== JSON.stringify(scope.frozen) ||
        tabs.length !== expected.size || common.size !== expected.size ||
        tabs.some(t => {
          const old = expected.get(t.tabId)!;
          return t.url !== old.url || t.order !== old.order || t.virtual !== old.virtual ||
            (t.virtual && (t.title !== old.title || t.treeColor !== old.treeColor || t.tagEmoji !== old.tagEmoji ||
              JSON.stringify(t.manualTag) !== JSON.stringify(old.manualTag)));
        }) || [...allowed].some(id => !requested.includes(id) && !close.has(id))) return stale;
  }
  const { safe } = cleanupPool(state, tabs.map(t => ({ ...t, active: live.get(t.tabId)?.active ?? t.active,
    audible: live.get(t.tabId)?.audible ?? t.audible })), msg.workspaceId);
  const safeIds = new Set(safe.map(t => t.tabId));
  const tabIds = [...close].filter(id => {
    const kept = choices.get(id)?.keptTabId;
    return unchanged(id) && safeIds.has(id) && (kept == null || (unchanged(kept) && !close.has(kept)));
  });
  const skipped = new Set([...close].filter(id => !tabIds.includes(id)));
  const roots = aiRoots(state, tabs, ws ?? (moving ? undefined : ungroupedLayout(tabs)));
  if (scope && skipped.size) return stale;
  const valid = scope ? allowed : new Set(roots.filter(r => [r.node, ...r.descendants].every(t => unchanged(t.tabId) && !skipped.has(t.tabId)))
    .map(r => r.node.tabId));
  const hidden = new Set(requested.filter(id => !valid.has(id)));
  for (const id of hidden) skipped.add(id);
  const sections = retainedSections(msg.sections, hidden).filter(s => s.tabIds.length);
  const checked = parseSections({ sections }, [...valid], targets, moving, true);
  if (sections.length !== checked.length || sections.some((s,i) => s.tabIds.length !== checked[i].tabIds.length)) return stale;
  if (scope && sections.length) {
    if (sections.filter(s => s.review).length > 1) return stale;
    for (const [i, s] of sections.entries()) {
      if (s.review) checked[i] = { title: tr("待确认"), tabIds: s.tabIds, review: true };
      else if (!scope.folders) delete checked[i].wrapVirtual;
    }
  }
  if (!tabIds.length && !sections.length) return { ...stale, error: tr("所选页面已变化或受到保护，未执行任何操作。请重新分析。") };
  let closedCount = 0, organizedCount = 0;
  const outcome = () => ({ closedCount, organizedCount, skipped: skipped.size });
  try {
    if (tabIds.length) {
      const target = msg.workspaceId === null ? { workspaceId: null, windowId } : { workspaceId: msg.workspaceId };
      const result = await execute({ type: 'EXECUTE_WORKSPACE_CLEANUP', ...target, tabIds,
        expectedUrls: Object.fromEntries(tabIds.map(id => [id,expected.get(id)!.url])),
        aiActions: Object.fromEntries(tabIds.map(id => [id,'close' as const])) }) as Result;
      closedCount = result.closedCount ?? 0;
      if (!result.ok || closedCount !== tabIds.length) return { ok: false, ...outcome(),
        error: (result.error || tr("部分页面未能关闭。")) + tr(" 已暂停整理。") };
    }
    if (sections.length) {
      if (closedCount) live = new Map((await chrome.tabs.query({ windowId })).map(t => [t.id, t]));
      const remaining = scoped();
      const pages = scope ? new Set(requested) : groupedPages(remaining, sections, new Set());
      if ([...pages].some(id => !unchanged(id))) return { ok: false, ...outcome(), error: tr("剩余页面已变化，已暂停整理。") };
      if (scope) {
        if (remaining.length + closedCount !== expected.size ||
            remaining.some(t => !expected.has(t.tabId) || t.parentTabId !== expected.get(t.tabId)?.parentTabId))
          return { ok: false, ...outcome(), error: tr("剩余页面已变化，已暂停整理。") };
        const result = await rebuild(scope, checked, moving, windowId);
        if (result.ok) organizedCount = pages.size;
        return { ...result, ...outcome() };
      }
      const signature = layoutSignature(remaining, ws ?? (moving ? undefined : ungroupedLayout(remaining)), targets);
      const args = { sections, signature, moveToWorkspaces: moving };
      const applied = await execute(msg.workspaceId === null
        ? { type: 'APPLY_AI_UNGROUPED', windowId, ...args }
        : { type: 'APPLY_AI_ORGANIZE_WORKSPACE', workspaceId: msg.workspaceId, ...args }) as Result;
      if (!applied.ok) {
        organizedCount = groupedPages(remaining, sections.slice(0, applied.applied ?? 0), new Set()).size;
        return { ok: false, ...outcome(), error: applied.error || tr("整理失败，请重新预览。") };
      }
      organizedCount = pages.size;
    }
    return { ok: true, ...outcome() };
  } catch {
    return { ok: false, ...outcome(), error: tr("执行中断，请核对页面和操作历史后重试。") };
  }
}
