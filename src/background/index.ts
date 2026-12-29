import { handleBall, syncBallColors } from './workspaceBall';
import { startLanguage, tr } from '../shared/i18n';
import { defaultWindow, defaultWorkspace, mergeDefaultWorkspace, revealDefaultTree, workspaceForEdit } from '../shared/defaultWorkspace';
import {
  ANALYTICS_ALARM_NAME,
  ANALYTICS_META_KEY,
  ANALYTICS_QUEUE_KEY,
  isOfficialStoreInstall,
  ANALYTICS_FLUSH_INTERVAL_MINUTES,
  analyticsForMessage,
  type AnalyticsContext,
  type AnalyticsOutcome,
  bucketCount,
  createAnalyticsController,
} from '../shared/analytics';
import { completeQuest, earnedQuest, questPage } from '../shared/quests';
import { createVirtualTab, newVirtualId, replaceTreeSlot, replaceWithVirtualTab } from '../shared/virtualTabs';
import { TITLE_CHANNEL, TITLE_REFRESH } from '../shared/tabTitles';
import { TitleService } from './titles/service';
import { repairGroups } from './repairGroups';
import { assignTreeColors, setTreeColor } from '../shared/treeColors';
import { editUngroupedDividers, isUngroupedDividerAction, removeMovedRoots, saveUngroupedLayout, ungroupedLayout } from '../shared/ungroupedDividers';
import { aiHttpFailure, diagnostics, failureCode, logEvent, watchErrors, type LogSource } from '../shared/diagnostics';
import { nextTrace, locationOf, tabPlacementDetail, logAutoCollapse, logGroupMatch, traceAction } from './operationLog';
import {
  chromeColorToWorkspaceColor,
  getColorSpec,
  pickNextWorkspaceColor,
} from '../shared/colors';
import { aiRoots, applyWorkspacePlan, destinations, layoutSignature, parseSections } from '../shared/aiPlan';
import { aiProviderFor, localAiConnection } from '../shared/aiProvider';
import { AiDisabledError, AiRequestTimeout, aiDisabledMessage, cancelAiRequests, isAiConfigured, testAiConnection } from '../shared/aiClient';
import { getAiUsage, resetAiUsage } from '../shared/aiUsage';
import { clearContext, readCachedContexts, trackActivity } from './aiContext';
import { StalePreviewError, previewCombined, withPreviewRequest, cancelCombined, clearCombinedPlans, combinedTicket } from './combinedPreview';
import { rebuildLayout, type RebuildScope } from '../shared/rebuildTree';
import type { AiOrganizeSection } from '../shared/types';
import { applyCombined } from './combinedApply';
import { cleanupPool, previewAi } from './aiPreview';
import { collectVirtualDescendants, generateVirtualTabName } from './aiVirtualName';
import { runAiSemanticSearch } from './aiSemanticSearch';
import { organizeWorkspaceRoots } from '../shared/workspaceOrganize';
import { planWorkspaceCleanup } from '../shared/workspaceCleanup';
import {
  AiHttpError, testDeepSeekConnection,
} from '../shared/deepseekOrganize';
import { resolveSameNameGroups, restoreWorkspaceTabs, splitGroupMembers } from '../shared/tabRestore';
import {
  bindVirtualTrees, isExternalWebLink, isPlaceholderUrl, matchesRecoveryUrl,
  recoveryCandidates, remapUngroupedReferences, restoreUngroupedTabs,
} from '../shared/ungroupedRestore';
import { SnapshotStore, SNAPSHOT_ALARM, SNAPSHOT_STORAGE_KEY, snapshotTabs, backupData, SNAPSHOT_STATUS_KEY, parseSnapshot, type Snapshot } from '../shared/snapshots';
import { collectStashedImages, inspectStashedImages, commitImageBlobs, pruneImageBlobs, updateImageStash } from '../shared/imageStash';
import { ExternalTabReturn, EXTERNAL_RETURN_STORAGE_KEY, type ExternalReturnSnapshot } from '../shared/externalTabReturn';
import { TabCloseFocus, CLOSE_FOCUS_STORAGE_KEY, type CloseFocusSnapshot } from '../shared/tabCloseFocus';
import {
  applyHistoryEntry, clone, createHistoryEntry, HISTORY_LABELS, HISTORY_LIMIT,
  HISTORY_STORAGE_KEY, historyStatus, recordHistory, remapHistoryTab, remapRecentTab, remapStateTab, sanitizeCloseHistory,
  type HistoryData, type HistoryEntry,
} from '../shared/history';
import { updateWorkspace, workspaceTodoView } from '../shared/workspaceTodos';
import { setAllWorkspacesCollapsed, setUngroupedCollapsed, syncWorkspaceExpansion, ungroupedKey } from '../shared/workspaceExpansion';
import { revealTabInTree, setTabExpansionOrder, syncTreeExpansion } from '../shared/treeExpansion';
import { createInitialState, loadAppState, migrateSettings, migrateWorkspace, saveAppState } from '../shared/storage';
import { isStateBackup } from '../shared/stateBackup';
import { mergeDomainRules } from '../shared/domainTagging';
import {
  evaluateTagRules,
  getCandidateDomRules,
  ONES_ISSUE_TYPE_DOM_SELECTOR,
  ruleNeedsDomCheck,
  type DomTagResult,
} from '../shared/tagEngine';
import {
  isValidTagEmojiId,
  MAX_RECENT_TAG_EMOJIS,
  normalizeTagEmojiId,
  pushRecentTagEmoji,
} from '../shared/tagEmojis';
import {
  buildWorkspaceRootRows,
  collectSubtreeIds,
  flattenTreeTabIds,
  isDescendant,
  getNormalizedRootOrder,
  insertTabInRootOrder,
  newSiblingOrder,
  placeNewWorkspaceTab,
  placeNewSibling,
  positionSiblingOrder,
  releaseUngroupedDividers,
  removeTabFromTree,
} from '../shared/tree';
import type {
  AppState,
  BroadcastEvent,
  PanelItemRef,
  PanelWidget,
  QuickLinkItem,
  QuickLinksConfig,
  RuntimeMessage,
  SedentaryConfig,
  SedentaryWidget,
  Settings,
  TabNode,
  TagBadge,
  WidgetType,
  WindowInfo,
  Workspace,
  WorkspaceColorId,
  WorkspaceDivider,
  WorkspaceRootEntry,
} from '../shared/types';
import { getCanonicalUrlKey, getDomainLabel, isTrackableUrl } from '../shared/url';
import {
  createDefaultQuickLinksConfig,
  createDefaultSedentaryConfig,
  createDefaultSedentaryRuntime,
  deriveQuickLinkTitle,
  getLocalDateKey,
  getSedentaryIntervalMs,
  getTodaySedentaryStat,
  getWidgetCatalogEntry,
  isSamePanelItem,
  isSedentarySessionStale,
  normalizePanelOrder,
  normalizeQuickLinkUrl,
  recordSedentaryStandUp,
  sanitizeQuickLinksConfig,
  sanitizeSedentaryConfig,
  sanitizeSedentaryDailyStats,
  sanitizeWidget,
  SEDENTARY_FOLLOWUP_INTERVAL_MS,
  SEDENTARY_MAX_OVERDUE_ALERTS,
} from '../shared/widgets';

const TAB_GROUP_NONE = chrome.tabGroups?.TAB_GROUP_ID_NONE ?? -1;
const ALARM_TODO_CHECK = 'tabspace_todo_check';
const ALARM_RECOVER_WORKSPACES = 'tabspace_recover_workspaces';
const ALARM_TODO_PREFIX = 'tabspace_todo_';
const ALARM_SEDENTARY_PREFIX = 'tabspace_sedentary_';
const NOTIF_SEDENTARY_PREFIX = 'sedentary:';
const TAB_SESSION_KEY = 'tabspace_layout_session';
const STARTUP_RECOVERY_KEY = 'tabspace_startup_recovery_v1';
const MAX_QUIET_CHECKS = 2;
type StartupRecovery = { workspaceIds: string[]; signature: string; failures: number; quietChecks?: number };
let startupRecovery: StartupRecovery | null = null;
const uncertainWorkspaceRecovery = new Set<string>();
const ambiguousWorkspaceGroups = new Set<string>();
const autoNamingVirtualTabs = new Set<number>();
const snapshotStore = new SnapshotStore();

function createFoldedVirtualFolder(
  workspaceId: string | null,
  windowId: number,
  title: string,
  directRootIds: number[],
): TabNode {
  const firstChild = directRootIds.map(id => state.tabs[id]).find(Boolean);
  const folder: TabNode = {
    virtual: true,
    tabId: newVirtualId(state),
    windowId,
    workspaceId,
    parentTabId: null,
    order: firstChild?.order ?? 0,
    url: '',
    title: title.trim().slice(0, 150),
    active: false,
    discarded: false,
    audible: false,
    muted: false,
    collapsed: true,
    openedExternally: false,
    autoTag: null,
    manualTag: null,
  };
  state.tabs[folder.tabId] = folder;
  directRootIds.forEach((id, idx) => {
    const child = state.tabs[id];
    if (child) child.order = idx;
  });
  return folder;
}

function scheduleAutoNameVirtualTab(virtualTabId: number): void {
  if (!state.settings.aiAutoNameVirtualTab || !isAiConfigured(state.settings)) return;
  if (autoNamingVirtualTabs.has(virtualTabId)) return;
  const target = state.tabs[virtualTabId];
  if (!target || !target.virtual || target.title.trim()) return;
  autoNamingVirtualTabs.add(virtualTabId);
  void generateVirtualTabName(state, virtualTabId)
    .then((res) => {
      if (!res.ok || state.settings.aiEnabled === false) return;
      const latest = state.tabs[virtualTabId];
      // Never overwrite if the user already renamed or removed the virtual tab.
      if (!latest || !latest.virtual || latest.title.trim()) return;
      latest.title = res.title;
      if (!latest.tagEmoji && res.emoji) latest.tagEmoji = res.emoji;
      persistAndBroadcast(true);
      logEvent('AI 自动命名虚拟页', '成功', false, { phase: '完成' });
    })
    .catch((err) => {
      logEvent('AI 自动命名虚拟页', failureCode(err), true, { phase: '模型请求' });
    })
    .finally(() => {
      autoNamingVirtualTabs.delete(virtualTabId);
    });
}

async function ensureSnapshotAlarm(): Promise<void> {
  const { intervalMinutes } = await snapshotStore.list();
  const alarm = await chrome.alarms.get(SNAPSHOT_ALARM);
  if (intervalMinutes === 0) {
    if (alarm) await chrome.alarms.clear(SNAPSHOT_ALARM);
  } else if (alarm?.periodInMinutes !== intervalMinutes) {
    await chrome.alarms.create(SNAPSHOT_ALARM, { periodInMinutes: intervalMinutes });
  }
}

function todoAlarmName(todoId: string): string {
  return `${ALARM_TODO_PREFIX}${todoId}`;
}

function sedentaryAlarmName(widgetId: string): string {
  return `${ALARM_SEDENTARY_PREFIX}${widgetId}`;
}

function sedentaryNotificationId(widgetId: string): string {
  return `${NOTIF_SEDENTARY_PREFIX}${widgetId}`;
}

let state: AppState = createInitialState();
const analytics = createAnalyticsController({
  isEnabled: () => state.settings.analyticsEnabled !== false,
});
const titleService = new TitleService(() => state, (result, generated, skipped) => {
  void analytics.track('ai_title_batch', {
    result, generated_bucket: bucketCount(generated), skipped_bucket: bucketCount(skipped),
  }).catch(() => {});
});
watchErrors('后台');
logEvent('后台启动');
if (typeof indexedDB !== 'undefined') void diagnostics('prune').catch(() => {});
let initPromise: Promise<void> | null = null;
let sameBrowserSession = false;
let recoveringWorkspaceTabs = false;
const internalGroupOps = new Set<number>();
let internalGroupCreateDepth = 0;
const internalGroupingTabs = new Map<number, { workspaceId: string | null; token: symbol; active: boolean }>();
const pendingChildParentMap = new Map<number, Pick<TabNode, 'workspaceId' | 'parentTabId' | 'createdFrom' | 'order'>>();
// Chrome can report the native insertion move after an explicit creation has
// already been placed in the sidebar tree. Re-apply that operation once so a
// global native index cannot overwrite the sibling-level order.
type PendingSiblingPlacement = {
  sourceId: number;
  workspaceId: string | null;
  parentTabId: number | null;
  windowId: number;
  order: number;
};
const pendingSiblingPlacement = new Map<number, PendingSiblingPlacement>();
// Navigating an existing tab to the browser's new-tab page can emit a native
// move event as well. That event describes Chrome's temporary tab-strip
// position, not a sidebar tree move. Keep the saved slot for that one event so
// a populated parent does not drag its whole subtree to the end.
type PendingPlaceholderNavigation = {
  order: number;
  workspaceId: string | null;
  parentTabId: number | null;
  windowId: number;
  expiresAt: number;
  deferUngroup?: boolean;
};
const pendingPlaceholderNavigation = new Map<number, PendingPlaceholderNavigation>();
const explicitlyClosingTabs = new Set<number>();
const dedupClosingTabs = new Set<number>();
const dedupReturnWindows = new Set<number>();
const externalTabReturn = new ExternalTabReturn();
const wakeAddedTabs = new Set<number>();
const tabCloseFocus = new TabCloseFocus(chrome.tabs);
let lastCloseFocusSnapshot = '';
let externalReturnSave: Promise<unknown> = Promise.resolve();
let lastExternalReturnSnapshot = '';
const skipDedupTabs = new Set<number>();
const historyRestoredTabs = new Set<number>();
const pendingTabReplacements = new Map<number, number>();
const lastActiveWorkspaceByWindow = new Map<number, string | null>();
const duplicatedInheritedTags = new Map<number, { url: string; tag: TagBadge }>();
const trackedWindowIds = new Set<number>();
const windowOrderMap = new Map<number, number>();
const windowFocusedMap = new Map<number, boolean>();
let nextWindowOrder = 1;
const internalMovingTabs = new Map<number, symbol>();
const internalActiveTabMoves = new Map<number, symbol>();
const internalMovingSourceWindows = new Map<number, Map<symbol, number[]>>();

function beginInternalTabMove(ids: number[], canCloseSourceWindow = false): () => void {
  const token = Symbol('tabMove');
  const sourceWindows = new Set<number>();
  for (const id of ids) {
    internalMovingTabs.set(id, token);
    internalActiveTabMoves.set(id, token);
    if (canCloseSourceWindow && state.tabs[id]) sourceWindows.add(state.tabs[id].windowId);
  }
  for (const windowId of sourceWindows) {
    const operations = internalMovingSourceWindows.get(windowId) ?? new Map<symbol, number[]>();
    operations.set(token, ids.filter(id => state.tabs[id]?.windowId === windowId));
    internalMovingSourceWindows.set(windowId, operations);
  }
  return () => {
    for (const id of ids) if (internalActiveTabMoves.get(id) === token) internalActiveTabMoves.delete(id);
    setTimeout(() => {
      for (const id of ids) if (internalMovingTabs.get(id) === token) internalMovingTabs.delete(id);
      for (const windowId of sourceWindows) {
        const operations = internalMovingSourceWindows.get(windowId);
        operations?.delete(token);
        if (!operations?.size) internalMovingSourceWindows.delete(windowId);
      }
    }, 300);
  };
}
let history: HistoryData = { undo: [], redo: [] };
let historyReplaying = false;
let historyBusy = false;
let messageQueue: Promise<unknown> = Promise.resolve();
const inFlightRestores = new Map<string, Promise<unknown>>();
const CLOSED_LAYOUT_STORAGE_KEY = 'tabspace_closed_layout_v1';
let closedLayouts: { tabId: number; entry: HistoryEntry; sessionId?: string }[] = [];

function updateHistoryStatus(): void {
  state.history = historyStatus(history, historyBusy);
}

async function saveHistory(trace?: number): Promise<void> {
  if (!chrome.storage.session) return;
  const size = () => history.undo.length + history.redo.length + closedLayouts.length;
  const before = size();
  let reason: string | undefined;
  // Keep the newest steps if a large batch reaches Chrome's session quota.
  while (true) {
    try {
      await chrome.storage.session.set({ [HISTORY_STORAGE_KEY]: history, [CLOSED_LAYOUT_STORAGE_KEY]: closedLayouts });
      if (reason) logEvent('撤销历史裁减', '移除旧记录 ' + (before - size()) + ' · 可撤销 ' + history.undo.length +
        ' · 可重做 ' + history.redo.length + ' · 关闭布局 ' + closedLayouts.length, false, { trace, warning: true, reason });
      return;
    } catch (error) {
      reason = failureCode(error);
      if (history.undo.length > 1) history.undo.shift();
      else if (history.redo.length > 1) history.redo.shift();
      else if (closedLayouts.length > 1) closedLayouts.shift();
      else {
        logEvent('保存撤销历史', '移除旧记录 ' + (before - size()), true, { trace, reason });
        console.warn('TwigDesk: unable to persist undo history', error);
        return;
      }
    }
  }
}

async function recentlyClosedTabs(): Promise<chrome.tabs.Tab[]> {
  if (!chrome.sessions) return [];
  const sessions = await chrome.sessions.getRecentlyClosed().catch(() => []);
  // Whole-window sessions fall back to reopening URLs rather than restoring unrelated tabs.
  return sessions.flatMap((session) => session.tab ? [session.tab] : []);
}

async function captureClosedSessions(entry: HistoryEntry, before: chrome.tabs.Tab[]): Promise<void> {
  const previousIds = new Set(before.map((tab) => tab.sessionId));
  const recent = (await recentlyClosedTabs()).filter((tab) => !previousIds.has(tab.sessionId));
  entry.closedSessions = {};
  for (const change of entry.tabs) {
    if (!change.before || change.before.virtual || change.after) continue;
    const index = recent.findIndex((tab) => tab.url === change.before!.url && tab.sessionId);
    if (index < 0) continue;
    entry.closedSessions[Number(change.id)] = recent.splice(index, 1)[0].sessionId!;
  }
}

function remapTabEverywhere(oldId: number, newId: number, baseline?: AppState): void {
  remapStateTab(state, oldId, newId);
  if (baseline) remapStateTab(baseline, oldId, newId);
  for (const entry of [...history.undo, ...history.redo]) remapHistoryTab(entry, oldId, newId);
  for (const layout of closedLayouts) {
    remapHistoryTab(layout.entry, oldId, newId);
    if (layout.tabId === oldId) layout.tabId = newId;
  }
}

async function rememberClosedLayout(before: AppState, tabId: number): Promise<void> {
  const after = clone(before);
  const node = after.tabs[tabId];
  if (!node) return;
  removeTabFromTree(after.tabs, tabId, after.workspaces.find(ws => ws.id === node.workspaceId));
  const entry = createHistoryEntry(before, after, HISTORY_LABELS.CLOSE_TAB!)!;
  const layout = { tabId, entry, sessionId: undefined as string | undefined };
  // Install the snapshot before awaiting Chrome, so an immediate reopen can find it.
  closedLayouts.push(layout);
  closedLayouts = closedLayouts.slice(-HISTORY_LIMIT);
  const recent = await recentlyClosedTabs();
  const claimed = new Set(closedLayouts.map(item => item.sessionId).filter(Boolean));
  // Session records do not retain the live window ID (Chromium reports 0).
  layout.sessionId = recent.find(tab => tab.url === node.url &&
    tab.sessionId && !claimed.has(tab.sessionId))?.sessionId;
  await saveHistory();
}

async function tryRestoreClosedLayout(tab: chrome.tabs.Tab): Promise<boolean> {
  const url = tab.url || tab.pendingUrl;
  if (tab.id === undefined || !url || !closedLayouts.length) return false;
  const sessions = await chrome.sessions?.getRecentlyClosed().catch(() => null);
  // A failed or full session list cannot prove that Chrome restored an old ID.
  if (!sessions || sessions.length >= chrome.sessions.MAX_SESSION_RESULTS) return false;
  const recent = sessions.flatMap(session => session.tab ? [session.tab] : []);
  const layout = [...closedLayouts].reverse().find(item => {
    const saved = item.entry.tabs.find(change => Number(change.id) === item.tabId)?.before;
    // A normal visit to the same URL must never consume a closed tab's layout.
    return !state.tabs[item.tabId] && item.sessionId && !recent.some(ct => ct.sessionId === item.sessionId) &&
      saved?.url === url && saved.windowId === tab.windowId;
  });
  if (!layout) return false;
  const oldId = layout.tabId;
  remapTabEverywhere(oldId, tab.id);
  const saved = layout.entry.tabs.find(change => Number(change.id) === tab.id)!.before as TabNode;
  const pendingParents = Object.values(state.tabs).filter(node => node.parentTabId !== null &&
    !state.tabs[node.parentTabId] && closedLayouts.some(item => item.tabId === node.parentTabId))
    .map(node => [node.tabId, node.parentTabId] as const);
  // Discard the loading placeholder, if onCreated ran before the URL was available.
  delete state.tabs[tab.id];
  applyHistoryEntry(state, layout.entry, 'undo');
  for (const [id, parentId] of pendingParents) if (state.tabs[id]) state.tabs[id].parentTabId = parentId;
  const ws = saved.workspaceId ? findWorkspaceById(saved.workspaceId) : undefined;
  const node = tabFromChrome(tab, saved, ws?.id ?? null, saved.parentTabId);
  node.order = saved.order;
  if (node.parentTabId !== null && !state.tabs[node.parentTabId] &&
    !closedLayouts.some(item => item.tabId === node.parentTabId)) node.parentTabId = null;
  state.tabs[tab.id] = node;
  if (ws && node.parentTabId === null && !ws.rootOrder.some(ref => ref.kind === 'tab' && ref.tabId === tab.id)) {
    const previous = layout.entry.workspaces.find(change => change.id === ws.id)?.before?.rootOrder ?? [];
    const slot = previous.findIndex(ref => ref.kind === 'tab' && ref.tabId === tab.id);
    const key = (ref: WorkspaceRootEntry) => ref.kind === 'tab' ? `tab:${ref.tabId}` : `divider:${ref.id}`;
    const following = previous.slice(slot + 1).find(ref => ws.rootOrder.some(current => key(current) === key(ref)));
    const preceding = previous.slice(0, slot).reverse().find(ref => ws.rootOrder.some(current => key(current) === key(ref)));
    const index = following ? ws.rootOrder.findIndex(ref => key(ref) === key(following))
      : preceding ? ws.rootOrder.findIndex(ref => key(ref) === key(preceding)) + 1 : ws.rootOrder.length;
    ws.rootOrder.splice(index, 0, { kind: 'tab', tabId: tab.id });
  }
  closedLayouts = closedLayouts.filter(item => item !== layout);
  markTabSkipDedup(tab.id);
  historyRestoredTabs.add(tab.id);
  const restoredId = tab.id;
  setTimeout(() => historyRestoredTabs.delete(restoredId), 5000);
  if (ws) {
    await groupCreatedTab(ws, tab.id);
    await syncWorkspaceChromeTabOrder(ws);
  } else {
    // Native restore may bring back the group from before the tab was moved.
    await ungroupChromeTab(tab.id);
  }
  await saveHistory();
  persistAndBroadcast(true);
  return true;
}

function remapWindowEverywhere(oldId: number, newId: number, baseline: AppState): void {
  const remapOrder = (order: string[]) => order.map(id => id === ungroupedKey(oldId) ? ungroupedKey(newId) : id);
  for (const current of [state, baseline]) {
    if (current.expandedWorkspaceIds) current.expandedWorkspaceIds = remapOrder(current.expandedWorkspaceIds);
    current.expansionWindowIds = current.expansionWindowIds?.map(id => id === oldId ? newId : id);
    for (const tab of Object.values(current.tabs)) if (tab.windowId === oldId) tab.windowId = newId;
    mergeDefaultWorkspace(current, oldId, newId);
    for (const ws of current.workspaces) if (ws.windowId === oldId) ws.windowId = newId;
  }
  const entries = [...history.undo, ...history.redo];
  for (const entry of entries) if (entry.retry) entries.push(entry.retry);
  for (const entry of entries) {
    if (entry.expansionOrder) {
      entry.expansionOrder.before = remapOrder(entry.expansionOrder.before);
      entry.expansionOrder.after = remapOrder(entry.expansionOrder.after);
    }
    for (const change of entry.defaultWorkspaces ?? []) {
      if (change.id !== ungroupedKey(oldId)) continue;
      change.id = ungroupedKey(newId);
      for (const value of [change.before, change.after]) if (value?.id) value.id = change.id;
    }
    for (const change of [...entry.tabs, ...entry.workspaces, ...entry.defaultWorkspaces ?? []]) {
      for (const value of [change.before, change.after]) if (value?.windowId === oldId) value.windowId = newId;
    }
  }
}

async function replayHistory(direction: 'undo' | 'redo'): Promise<unknown> {
  const stack = history[direction];
  const entry = stack.at(-1);
  if (!entry) return { ok: false, error: tr("没有可撤回或重做的操作") };
  sanitizeCloseHistory(entry);
  const operation = entry.retry ?? entry;
  const preview = clone(state);
  applyHistoryEntry(preview, operation, direction);
  const liveTabs = await chrome.tabs.query({});
  const liveById = new Map(liveTabs.map((tab) => [tab.id, tab]));
  const replayWindows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  const focusedWindowId = replayWindows.find(win => win.focused)?.id;
  const activeTabs = liveTabs.filter(tab => tab.active && tab.id !== undefined);
  let restoredSession = false;
  const restoreReplayFocus = async () => {
    if (!restoredSession) return;
    // sessions.restore has no background option. Return each surviving selection
    // immediately, then repeat after moves/grouping and on partial failure.
    for (const tab of activeTabs) {
      const current = await chrome.tabs.get(tab.id!).catch(() => null);
      if (current && current.windowId === tab.windowId && !current.active) {
        await chrome.tabs.update(tab.id!, { active: true }).catch(() => {});
      }
    }
    if (focusedWindowId !== undefined) {
      const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
      if (windows.some(win => win.id === focusedWindowId && !win.focused)) {
        await chrome.windows.update(focusedWindowId, { focused: true }).catch(() => {});
      }
    }
  };
  // A close/navigation event may still be queued when the user presses Undo.
  for (const node of Object.values(state.tabs)) {
    const live = liveById.get(node.tabId);
    if (node.virtual) continue;
    if (!live) delete state.tabs[node.tabId];
    else state.tabs[node.tabId] = { ...tabFromChrome(live, node, node.workspaceId), order: node.order };
  }
  const baseline = clone(state);
  const closedBefore = await recentlyClosedTabs();
  const skipped = applyHistoryEntry(state, operation, direction);
  let reopened = 0;
  const affectedWorkspaces = new Set(operation.workspaces.map((change) => change.id));
  const affectedWindows = new Set<number>();
  for (const change of operation.tabs) {
    const before = baseline.tabs[Number(change.id)];
    const after = state.tabs[Number(change.id)];
    if (before && after && before.workspaceId === after.workspaceId && before.windowId === after.windowId && before.order === after.order) continue;
    for (const current of [baseline.tabs[Number(change.id)], state.tabs[Number(change.id)]]) {
      if (current?.workspaceId) affectedWorkspaces.add(current.workspaceId);
    }
  }
  historyReplaying = true;
  try {
    const windowIds = new Set(replayWindows
      .filter(isTrackedNormalWindow).map((win) => win.id));
    const neededWindows = new Set<number>();
    for (const tab of Object.values(state.tabs)) {
      const previous = baseline.tabs[tab.tabId];
      if (!previous || previous.windowId !== tab.windowId) neededWindows.add(tab.windowId);
    }
    for (const change of operation.workspaces) {
      const ws = findWorkspaceById(change.id);
      if (ws?.windowId !== null && ws?.windowId !== undefined) neededWindows.add(ws.windowId);
    }
    const placeholderIds: number[] = [];
    for (const windowId of neededWindows) {
      if (windowIds.has(windowId)) continue;
      const win = await chrome.windows.create({ focused: false });
      if (win.id === undefined) throw new Error(tr("无法恢复原窗口"));
      registerTrackedWindow(win.id);
      windowIds.add(win.id);
      remapWindowEverywhere(windowId, win.id, baseline);
      for (const tab of win.tabs ?? []) if (tab.id !== undefined) placeholderIds.push(tab.id);
    }

    for (const saved of [...Object.values(state.tabs)]) {
      if (saved.virtual || baseline.tabs[saved.tabId]) continue;
      let restored: chrome.tabs.Tab | undefined;
      const sessionId = entry.closedSessions?.[saved.tabId];
      if (sessionId && chrome.sessions) {
        restoredSession = true;
        const result = await chrome.sessions.restore(sessionId).catch(() => null);
        restored = result?.tab;
        await restoreReplayFocus();
      }
      if (!restored) {
        restored = await chrome.tabs.create({ url: saved.url || 'chrome://newtab/', windowId: saved.windowId, active: false });
        reopened++;
      }
      if (restored.id === undefined) throw new Error(tr("无法重新打开标签页"));
      const oldId = saved.tabId;
      const targetWindowId = saved.windowId;
      const targetOrder = saved.order;
      markTabSkipDedup(restored.id);
      historyRestoredTabs.add(restored.id);
      const restoredId = restored.id;
      setTimeout(() => historyRestoredTabs.delete(restoredId), 5000);
      remapTabEverywhere(oldId, restored.id, baseline);
      state.tabs[restored.id] = tabFromChrome(restored, state.tabs[restored.id], saved.workspaceId, saved.parentTabId, saved.openedExternally);
      // Session restoration can reopen in a different window.
      state.tabs[restored.id].windowId = targetWindowId;
      state.tabs[restored.id].order = targetOrder;
      liveById.set(restored.id, restored);
    }

    for (const node of Object.values(state.tabs)) {
      const live = liveById.get(node.tabId);
      if (!live) continue;
      if (live.windowId !== node.windowId) {
        await chrome.tabs.move(node.tabId, { windowId: node.windowId, index: -1 });
        affectedWindows.add(node.windowId);
      }
    }

    const removedIds = Object.keys(baseline.tabs).map(Number).filter((id) => !state.tabs[id] && liveById.has(id));
    if (removedIds.length) await chrome.tabs.remove(removedIds);

    // Moving an unrelated group member by index can detach it, even at its
    // current index. Grouped tabs are ordered together in the workspace pass.
    const looseMoves: TabNode[] = [];
    const localAiLayout = (operation.label === HISTORY_LABELS.APPLY_AI_UNGROUPED ||
      operation.label === HISTORY_LABELS.APPLY_COMBINED) &&
      operation.tabs.every(change => change.before?.virtual || change.after?.virtual || change.before && change.after &&
        !('workspaceId' in change.before) && !('workspaceId' in change.after));
    for (const node of Object.values(state.tabs)) {
      if (node.virtual) continue;
      const previous = baseline.tabs[node.tabId];
      const moved = !previous || node.workspaceId !== previous.workspaceId || node.windowId !== previous.windowId;
      if (!moved && (localAiLayout || previous.order === node.order)) continue;
      affectedWindows.add(node.windowId);
      if (node.workspaceId) continue;
      if (moved) await chrome.tabs.ungroup(node.tabId);
      looseMoves.push(node);
    }
    logEvent('历史回放范围', [direction, '未分组移动 ' + looseMoves.length,
      '涉及工作区 ' + affectedWorkspaces.size, '移除 ' + removedIds.length].join(' · '));
    for (const node of looseMoves.sort((a, b) => a.order - b.order)) {
      const moved = await chrome.tabs.move(node.tabId, { index: Math.max(0, Math.floor(node.order)) });
      // A stale index can land between members of a different native group.
      if (moved && !Array.isArray(moved) && moved.groupId !== TAB_GROUP_NONE) await chrome.tabs.ungroup(node.tabId);
    }
    for (const ws of state.workspaces) {
      if (!affectedWorkspaces.has(ws.id)) continue;
      const ids = getWorkspaceTabs(ws.id).filter(tab => !tab.virtual).map((tab) => tab.tabId);
      if (!ids.length) {
        ws.chromeGroupId = null;
        continue;
      }
      const old = baseline.workspaces.find((item) => item.id === ws.id);
      if (old?.windowId !== ws.windowId) ws.chromeGroupId = null;
      if (ids.length && !(await syncTabsToChromeGroup(ws, ids))) throw new Error(tr("无法恢复标签页分组，请重试"));
      if (ws.windowId !== null && affectedWindows.has(ws.windowId)) await syncWorkspaceChromeTabOrder(ws);
      if (ws.chromeGroupId !== null) {
        internalGroupOps.add(ws.chromeGroupId);
        const groupId = ws.chromeGroupId;
        try {
          await chrome.tabGroups.update(groupId, { title: ws.name, color: getColorSpec(ws.color).chromeColor });
        } finally {
          setTimeout(() => internalGroupOps.delete(groupId), 400);
        }
      }
    }
    for (const id of placeholderIds) {
      const live = await chrome.tabs.get(id).catch(() => null);
      const hasRestoredTabs = Object.values(state.tabs).some((tab) => !tab.virtual && tab.windowId === live?.windowId);
      if (live && hasRestoredTabs) await chrome.tabs.remove(id);
    }
    await restoreReplayFocus();
    // Refresh volatile page information without replacing restored tree metadata.
    const afterReplay = await chrome.tabs.query({});
    const looseIds = new Set(looseMoves.map(node => node.tabId));
    let detached = 0;
    for (const live of afterReplay) {
      if (live.id === undefined || !state.tabs[live.id]) continue;
      const node = state.tabs[live.id];
      if (looseIds.has(live.id) && live.groupId !== undefined && live.groupId !== TAB_GROUP_NONE) {
        await chrome.tabs.ungroup(live.id);
      }
      const prior = liveById.get(live.id);
      if (node.workspaceId && !affectedWorkspaces.has(node.workspaceId) &&
          prior?.groupId !== TAB_GROUP_NONE && prior?.groupId !== live.groupId) detached++;
      state.tabs[live.id] = { ...tabFromChrome(live, node, node.workspaceId), order: node.order };
    }
    logEvent('历史回放核对', direction + ' · 标签 ' + afterReplay.length + ' · 无关组成员变动 ' + detached,
      false, { warning: detached > 0 });
    if (detached) throw new Error(tr("检测到其他工作区分组变化，已停止回放并重新核对"));
    protectUngroupedPlacement([...looseIds]);
    const remainingWindows = (await chrome.windows.getAll({ windowTypes: ['normal'] })).filter(isTrackedNormalWindow);
    const remainingIds = new Set(remainingWindows.map((win) => win.id));
    for (const id of trackedWindowIds) if (!remainingIds.has(id)) trackedWindowIds.delete(id);
    for (const win of remainingWindows) registerTrackedWindow(win.id, Boolean(win.focused));
    syncWorkspaceExpansion(state, logAutoCollapse, trackedWindowIds);
    const effective = direction === 'undo'
      ? createHistoryEntry(state, baseline, entry.label)
      : createHistoryEntry(baseline, state, entry.label);
    if (effective) {
      await captureClosedSessions(effective, closedBefore);
      // Undoing a creation closes tabs on the "after" side of a forward entry.
      if (direction === 'undo') {
        const closed = createHistoryEntry(baseline, state, entry.label)!;
        await captureClosedSessions(closed, closedBefore);
        effective.closedSessions = closed.closedSessions;
      }
    }
    stack.pop();
    const opposite = entry.retry ? entry : effective;
    if (opposite) {
      delete opposite.retry;
      history[direction === 'undo' ? 'redo' : 'undo'].push(opposite);
    }
    return { ok: true, label: entry.label, reopened, skipped, changed: Boolean(opposite) };
  } catch (error) {
    await restoreReplayFocus().catch(() => {});
    // Browser operations can partially succeed. Reconcile real tabs before allowing a retry.
    const desired = clone(state);
    await syncWithBrowser().catch(() => {});
    const remaining = direction === 'undo'
      ? createHistoryEntry(desired, state, entry.label)
      : createHistoryEntry(state, desired, entry.label);
    if (remaining) {
      remaining.closedSessions = entry.closedSessions;
      entry.retry = remaining;
    }
    return { ok: false, error: tr("恢复未完成：{0}。请检查标签后重试", error instanceof Error ? error.message : String(error)) };
  } finally {
    historyReplaying = false;
    rearmAllSedentaryAlarms();
    await saveHistory();
  }
}

function isTrackedNormalWindow(
  win: chrome.windows.Window | undefined
): win is chrome.windows.Window & { id: number } {
  return Boolean(win && win.id !== undefined && win.type === 'normal' && !win.incognito);
}

function registerTrackedWindow(windowId: number, focused = false): void {
  trackedWindowIds.add(windowId);
  if (!windowOrderMap.has(windowId)) {
    windowOrderMap.set(windowId, nextWindowOrder++);
  }
  if (focused) {
    for (const id of trackedWindowIds) {
      windowFocusedMap.set(id, id === windowId);
    }
  } else if (!windowFocusedMap.has(windowId)) {
    windowFocusedMap.set(windowId, false);
  }
}

function rebuildStateWindows(): void {
  const stats = new Map<number, { count: number; activeTitle?: string }>();
  for (const node of Object.values(state.tabs)) {
    if (node.virtual || !trackedWindowIds.has(node.windowId)) continue;
    const entry = stats.get(node.windowId) ?? { count: 0 };
    entry.count += 1;
    if (node.active) {
      entry.activeTitle = node.title || node.url;
    }
    stats.set(node.windowId, entry);
  }

  const list: WindowInfo[] = [];
  for (const windowId of trackedWindowIds) {
    const stat = stats.get(windowId);
    list.push({
      windowId,
      focused: windowFocusedMap.get(windowId) ?? false,
      order: windowOrderMap.get(windowId) ?? 0,
      activeTabTitle: stat?.activeTitle,
      tabCount: stat?.count ?? 0,
    });
  }
  list.sort((a, b) => a.order - b.order);
  state.windows = list;
}

async function ensureWindowTracked(windowId: number | undefined): Promise<boolean> {
  if (windowId === undefined || windowId < 0) return false;
  if (trackedWindowIds.has(windowId)) return true;
  try {
    const win = await chrome.windows.get(windowId);
    if (isTrackedNormalWindow(win)) {
      registerTrackedWindow(win.id, Boolean(win.focused));
      return true;
    }
  } catch {
    // Window may already be closed
  }
  return false;
}

async function getDefaultTargetWindowId(preferredWindowId?: number): Promise<number | undefined> {
  if (preferredWindowId !== undefined && (await ensureWindowTracked(preferredWindowId))) {
    return preferredWindowId;
  }
  for (const [id, focused] of windowFocusedMap) {
    if (focused && trackedWindowIds.has(id)) return id;
  }
  const ordered = Array.from(trackedWindowIds).sort(
    (a, b) => (windowOrderMap.get(a) ?? 0) - (windowOrderMap.get(b) ?? 0)
  );
  if (ordered.length > 0) return ordered[0];

  const allWins = await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => [] as chrome.windows.Window[]);
  const normalWins = allWins.filter(isTrackedNormalWindow);
  for (const w of normalWins) registerTrackedWindow(w.id, Boolean(w.focused));
  const focused = normalWins.find((w) => w.focused);
  return focused?.id ?? normalWins[0]?.id;
}

async function moveTabsToWindow(tabIds: number[], targetWindowId: number): Promise<boolean> {
  const virtuals = tabIds.map(id => state.tabs[id]).filter(tab => tab?.virtual);
  const finishVirtualMove = () => {
    for (const tab of virtuals) tab.windowId = targetWindowId;
    return true;
  };
  const originals = tabIds.map(id => state.tabs[id]).filter((node): node is TabNode =>
    Boolean(node && !node.virtual && node.windowId !== targetWindowId));
  if (!originals.length) return finishVirtualMove();

  const ids = originals.map(tab => tab.tabId);
  const finishMove = beginInternalTabMove(ids, true);
  try {
    await chrome.tabs.move(ids, { windowId: targetWindowId, index: -1 }).catch(() => {});
    const live = new Map((await chrome.tabs.query({})).map(tab => [tab.id, tab]));
    if (ids.every(id => live.get(id)?.windowId === targetWindowId && state.tabs[id])) {
      for (const id of ids) {
        state.tabs[id].windowId = targetWindowId;
        state.tabs[id].active = Boolean(live.get(id)?.active);
      }
      return finishVirtualMove();
    }

    // Roll back any tabs Chrome moved before refusing another tab in the batch.
    const displaced = originals.filter(tab => live.get(tab.tabId)?.windowId === targetWindowId);
    for (const tab of displaced) {
      await chrome.tabs.move(tab.tabId, { windowId: tab.windowId, index: -1 }).catch(() => {});
    }
    for (const id of new Set(displaced.map(tab => tab.workspaceId))) {
      const ws = findWorkspaceById(id);
      if (!ws) continue;
      const returned = displaced.filter(tab => tab.workspaceId === id).map(tab => tab.tabId);
      await syncTabsToChromeGroup(ws, returned);
    }
    // If a source window disappeared during rollback, show the actual surviving
    // tabs in their browser windows instead of leaving stale window ownership.
    await syncWithBrowser(true);
    return false;
  } finally {
    finishMove();
  }
}

async function closeBrowserTabs(ids: number[]): Promise<number[]> {
  const real = ids.filter(id => !state.tabs[id]?.virtual);
  if (!real.length) return ids;
  for (const id of ids) explicitlyClosingTabs.add(id);
  try {
    await chrome.tabs.remove(real);
    return ids;
  } catch {
    // A batch can close its first tabs before Chrome rejects the remainder.
    const liveIds = new Set((await chrome.tabs.query({})).map(tab => tab.id));
    return real.every(id => !liveIds.has(id)) ? ids : real.filter(id => !liveIds.has(id));
  } finally {
    for (const id of ids) explicitlyClosingTabs.delete(id);
  }
}

// Creation events may arrive before tabs.create/duplicate resolves. Hold new
// IDs until the caller assigns the ID returned by Chrome; never apply one
// global "next tab belongs to workspace X" context to unrelated browser tabs.
let tabCreationDepth = 0;
const deferredCreatedTabs = new Set<number>();
const deferredNavigationSources = new Map<number, number>();

async function flushDeferredCreatedTabs(): Promise<void> {
  if (tabCreationDepth) return;
  const ids = [...deferredCreatedTabs];
  deferredCreatedTabs.clear();
  for (const id of ids) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab || tab.id !== id) { deferredNavigationSources.delete(id); continue; }
    await onTabCreated(tab);
    const source = deferredNavigationSources.get(id);
    deferredNavigationSources.delete(id);
    if (source !== undefined && !pendingChildParentMap.has(id) && !skipDedupTabs.has(id) &&
      !historyRestoredTabs.has(id) && !state.tabs[id]?.createdFrom) await registerNewTab(tab, source);
  }
}

function applyDuplicatedTagInheritance(
  tabId: number,
  node: TabNode,
  sourceUrl: string,
  manualTag: TagBadge | null,
  autoTag: TagBadge | null,
  tagEmoji: string | null = null
): void {
  if (!node.url && sourceUrl) {
    node.url = sourceUrl;
  }
  if (tagEmoji) {
    node.tagEmoji = normalizeTagEmojiId(tagEmoji);
  }
  if (manualTag) {
    node.manualTag = { ...manualTag };
    duplicatedInheritedTags.delete(tabId);
  } else if (autoTag && (!node.url || node.url === sourceUrl)) {
    node.autoTag = { ...autoTag };
    if (sourceUrl) {
      duplicatedInheritedTags.set(tabId, { url: sourceUrl, tag: { ...autoTag } });
    }
  }
}

function markTabSkipDedup(tabId: number): void {
  skipDedupTabs.add(tabId);
  setTimeout(() => skipDedupTabs.delete(tabId), 5000);
}

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function broadcast(event: BroadcastEvent): void {
  chrome.runtime.sendMessage(event).catch(() => {
    // Side panel / options may not be open
  });
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let lastWindowClose = 0;
let closingTabCount = 0;
let saveNumber = 0;
let failedSave: number | undefined;
type SaveTrigger = '立即保存' | '延迟保存' | '浏览器同步' | '启动确认' | '关闭窗口' | '最后窗口关闭' |
  '恢复标签' | '请求提交' | '手动重试' | '恢复副本' | '暂存图片' | '清理前保存';

async function writeState(trigger: SaveTrigger, trace?: number) {
  const started = Date.now();
  const id = ++saveNumber;
  const closed = started - lastWindowClose < 3000 ? closingTabCount : 0;
  let writing: number | undefined;
  const detail = () => ['S' + id, trigger, writing == null ? '序列化' : '本地写入',
    closed ? '近期关窗标签 ' + closed : '', failedSave ? '上次失败 S' + failedSave : ''].filter(Boolean).join(' · ');
  const context = () => ({ trace, phase: '保存' as const, durationMs: Date.now() - started,
    queueMs: writing == null ? undefined : writing - started });
  try {
    await saveAppState(state, () => { writing = Date.now(); });
  } catch (error) {
    const reason = failureCode(error);
    logEvent('保存工作区', detail(), true, { ...context(), reason: writing == null ? '数据序列化失败'
      : reason === 'Error' ? '本地写入失败（原因未知）' : reason });
    failedSave = id;
    throw error;
  }
  if (failedSave && id > failedSave) {
    logEvent('保存已恢复', detail(), false, context());
    failedSave = undefined;
  } else if (trigger === '启动确认' || trigger === '手动重试') {
    logEvent('保存工作区', detail(), false, context());
  }
}

async function persistState(trace?: number, trigger: SaveTrigger = '恢复标签'): Promise<void> {
  try {
    await writeState(trigger, trace);
    if (state.persistenceError) {
      delete state.persistenceError;
      broadcast({ type: 'STATE_UPDATED', state });
    }
  } catch (error) {
    state.persistenceError = tr("本地保存失败，最近的修改尚未保存。请重试保存或导出备份。");
    broadcast({ type: 'STATE_UPDATED', state });
    console.error('TwigDesk: state save failed', error);
    throw new Error(state.persistenceError);
  }
}
function persistAndBroadcast(immediate = false, trigger: SaveTrigger = '立即保存'): void {
  assignTreeColors(state);
  publishState(immediate, trigger);
}

// History status notifications must not change tab metadata on rejected operations.
function publishState(immediate = false, trigger: SaveTrigger = '立即保存'): void {
  syncWorkspaceExpansion(state, logAutoCollapse, trackedWindowIds);
  syncTreeExpansion(state, (_node, limit) => logEvent('标签树自动收起', '展开上限 ' + limit));
  // A late native restore can resolve a previously ambiguous workspace.
  if (startupRecovery?.quietChecks === MAX_QUIET_CHECKS) {
    const signature = startupRecoverySignature();
    if (signature !== startupRecovery.signature) {
      startupRecovery.quietChecks = 0;
      startupRecovery.signature = signature;
      void scheduleStartupRecovery().catch(error => console.error(error));
    }
  }
  updateHistoryStatus();
  state.recentReturnTabs = externalTabReturn.recentTargets(state.tabs);
  syncBallColors(state);
  const returnSnapshot = externalTabReturn.snapshot();
  const serializedReturn = JSON.stringify(returnSnapshot);
  const closeFocusSnapshot = tabCloseFocus.snapshot();
  const serializedFocus = JSON.stringify(closeFocusSnapshot) ?? '';
  if (chrome.storage.session && (serializedReturn !== lastExternalReturnSnapshot || serializedFocus !== lastCloseFocusSnapshot)) {
    lastExternalReturnSnapshot = serializedReturn;
    lastCloseFocusSnapshot = serializedFocus;
    externalReturnSave = externalReturnSave.then(() =>
      chrome.storage.session.set({ [EXTERNAL_RETURN_STORAGE_KEY]: returnSnapshot,
        ...(closeFocusSnapshot ? { [CLOSE_FOCUS_STORAGE_KEY]: closeFocusSnapshot } : {}),
      })
    ).catch(() => { lastExternalReturnSnapshot = ''; lastCloseFocusSnapshot = ''; });
  }
  state.panelOrder = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
  rebuildStateWindows();
  broadcast({ type: 'STATE_UPDATED', state });
  titleService.changed();
  if (immediate) {
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = null;
    void persistState(undefined, trigger).catch(() => {});
    return;
  }
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void persistState(undefined, '延迟保存').catch(() => {});
  }, 150);
}

function findWidgetById(id: string | null): PanelWidget | undefined {
  if (!id) return undefined;
  return state.widgets.find((w) => w.id === id);
}

function createWidgetObject(
  widgetType: WidgetType,
  name?: string,
  color?: WorkspaceColorId
): PanelWidget {
  const now = Date.now();
  const entry = getWidgetCatalogEntry(widgetType);
  const existingCount = state.widgets.filter((w) => w.type === widgetType).length;
  const defaultName = existingCount === 0 ? entry.defaultName : `${entry.defaultName} ${existingCount + 1}`;
  if (widgetType === 'quickLinks') {
    return {
      id: uid('wgt'),
      type: 'quickLinks',
      name: name?.trim() || defaultName,
      color: color ?? entry.defaultColor,
      config: createDefaultQuickLinksConfig(),
      links: [],
      createdAt: now,
      updatedAt: now,
    };
  }
  const config = createDefaultSedentaryConfig();
  return {
    id: uid('wgt'),
    type: 'sedentary',
    name: name?.trim() || defaultName,
    color: color ?? entry.defaultColor,
    config,
    runtime: createDefaultSedentaryRuntime(),
    createdAt: now,
    updatedAt: now,
  };
}

function syncWorkspaceArrayOrderFromPanelOrder(): void {
  const wsById = new Map(state.workspaces.map((w) => [w.id, w]));
  const ordered: Workspace[] = [];
  for (const ref of state.panelOrder) {
    if (ref.kind === 'workspace') {
      const ws = wsById.get(ref.id);
      if (ws) {
        ordered.push(ws);
        wsById.delete(ref.id);
      }
    }
  }
  for (const ws of wsById.values()) ordered.push(ws);
  state.workspaces = ordered;
}

function scheduleSedentaryAlarm(widget: SedentaryWidget): void {
  const name = sedentaryAlarmName(widget.id);
  const targetAt =
    widget.runtime.status === 'running'
      ? widget.runtime.dueAt
      : widget.runtime.status === 'overdue'
        ? widget.runtime.nextReminderAt
        : null;
  if (targetAt) {
    chrome.alarms.create(name, { when: Math.max(Date.now() + 200, targetAt) }).catch(() => {});
  } else {
    chrome.alarms.clear(name).catch(() => {});
  }
}

function rearmAllSedentaryAlarms(): void {
  for (const widget of state.widgets) {
    if (widget.type === 'sedentary') {
      scheduleSedentaryAlarm(widget);
    }
  }
}

function applySedentaryAction(
  widget: SedentaryWidget,
  action: 'start' | 'standUp' | 'stop',
  now = Date.now()
): { counted: boolean } {
  const intervalMs = getSedentaryIntervalMs(widget.config);
  const today = getLocalDateKey(now);
  let counted = false;

  widget.runtime.dailyStats = sanitizeSedentaryDailyStats(widget.runtime.dailyStats, now);

  if (action === 'start') {
    const dueAt = now + intervalMs;
    widget.runtime = {
      ...widget.runtime,
      status: 'running',
      startedAt: now,
      dueAt,
      startedDate: today,
      overdueAlertCount: 0,
      nextReminderAt: dueAt,
    };
  } else if (action === 'standUp') {
    const stale = isSedentarySessionStale(widget.runtime, now);
    if (!stale && widget.runtime.startedAt) {
      const satMs = Math.max(0, now - widget.runtime.startedAt);
      const recorded = recordSedentaryStandUp(widget.runtime.dailyStats, satMs, now);
      widget.runtime.dailyStats = recorded.dailyStats;
      counted = recorded.counted;
    }
    const dueAt = now + intervalMs;
    widget.runtime = {
      ...widget.runtime,
      status: 'running',
      startedAt: now,
      dueAt,
      startedDate: today,
      overdueAlertCount: 0,
      nextReminderAt: dueAt,
    };
    chrome.notifications.clear(sedentaryNotificationId(widget.id));
  } else if (action === 'stop') {
    widget.runtime = {
      ...widget.runtime,
      status: 'idle',
      startedAt: null,
      dueAt: null,
      startedDate: null,
      overdueAlertCount: 0,
      nextReminderAt: null,
    };
    chrome.notifications.clear(sedentaryNotificationId(widget.id));
  }

  widget.updatedAt = now;
  scheduleSedentaryAlarm(widget);
  return { counted };
}

function findWorkspaceByChromeGroup(groupId: number): Workspace | undefined {
  if (groupId === TAB_GROUP_NONE) return undefined;
  return state.workspaces.find((w) => w.chromeGroupId === groupId);
}

function findWorkspaceById(id: string | null): Workspace | undefined {
  if (!id) return undefined;
  return state.workspaces.find((w) => w.id === id);
}

function createWorkspaceObject(
  name: string,
  color?: WorkspaceColorId,
  chromeGroupId: number | null = null,
  windowId: number | null = null
): Workspace {
  const now = Date.now();
  const chosenColor = color ?? pickNextWorkspaceColor(state.workspaces.map((w) => w.color));
  return {
    id: uid('ws'),
    name: name.trim() || tr("未命名工作区"),
    color: chosenColor,
    windowId,
    chromeGroupId,
    collapsed: false,
    activeTab: 'tree',
    todosEnabled: false,
    todos: [],
    dividers: [],
    rootOrder: [],
    createdAt: now,
    updatedAt: now,
  };
}

function getWorkspaceTabs(workspaceId: string): TabNode[] {
  return Object.values(state.tabs).filter((t) => t.workspaceId === workspaceId);
}

function findRootAncestorId(tabId: number): number {
  let curr = state.tabs[tabId];
  const seen = new Set<number>();
  while (curr && curr.parentTabId !== null) {
    if (seen.has(curr.parentTabId)) break;
    seen.add(curr.parentTabId);
    const parent = state.tabs[curr.parentTabId];
    if (!parent || parent.workspaceId !== curr.workspaceId) break;
    curr = parent;
  }
  return curr ? curr.tabId : tabId;
}

function removeTabFromRootOrder(ws: Workspace | undefined, tabId: number): void {
  if (!ws || !ws.rootOrder.length) return;
  ws.rootOrder = ws.rootOrder.filter((e) => !(e.kind === 'tab' && e.tabId === tabId));
}

// Nested siblings end with their parent's branch. Roots end with their workspace in this window.
function lastSiblingIndex(source: TabNode, tabs: chrome.tabs.Tab[], excludeId?: number): number | undefined {
  const branch = source.parentTabId === null ? null : new Set(collectSubtreeIds(state.tabs, source.parentTabId));
  let last: number | undefined;
  for (const tab of tabs) {
    if (tab.id === undefined || tab.id === excludeId) continue;
    const node = state.tabs[tab.id];
    if (node?.workspaceId !== source.workspaceId || node.windowId !== source.windowId) continue;
    if (!branch || branch.has(tab.id)) last = Math.max(last ?? -1, tab.index);
  }
  return last;
}

function branchEndIndex(source: TabNode, tabs: chrome.tabs.Tab[]): number | undefined {
  const subtree = new Set(collectSubtreeIds(state.tabs, source.tabId));
  let last: number | undefined;
  for (const tab of tabs) {
    if (tab.id === undefined || !subtree.has(tab.id)) continue;
    last = Math.max(last ?? -1, tab.index);
  }
  return last;
}

function restorePendingSiblingPlacement(tabId: number, persist = true): boolean {
  const pending = pendingSiblingPlacement.get(tabId);
  const node = state.tabs[tabId];
  const source = pending ? state.tabs[pending.sourceId] : undefined;
  if (!pending || !node || !source || node.windowId !== pending.windowId ||
      source.windowId !== pending.windowId || source.workspaceId !== pending.workspaceId) {
    return false;
  }
  const changed = node.workspaceId !== pending.workspaceId || node.parentTabId !== pending.parentTabId ||
    node.windowId !== pending.windowId || node.order !== pending.order;
  if (!changed) return false;
  node.workspaceId = pending.workspaceId;
  node.parentTabId = pending.parentTabId;
  node.windowId = pending.windowId;
  node.order = pending.order;
  placeNewSibling(state, node, pending.sourceId);
  if (persist) persistAndBroadcast();
  return true;
}

function guardSiblingPlacement(tabId: number, sourceId: number): void {
  const node = state.tabs[tabId];
  const source = state.tabs[sourceId];
  if (!node || !source) return;
  pendingSiblingPlacement.set(tabId, {
    sourceId,
    workspaceId: source.workspaceId,
    parentTabId: source.parentTabId,
    windowId: source.windowId,
    order: node.order,
  });
  // Chrome can emit the creation, grouping and attachment notifications in
  // separate turns. Reconcile after each turn while the explicit destination
  // is still pending, so a native snapshot cannot turn the new sibling into a
  // workspace-root tab.
  for (const delay of [0, 50, 150, 400, 1000, 2500]) {
    setTimeout(() => restorePendingSiblingPlacement(tabId), delay);
  }
  setTimeout(() => {
    pendingSiblingPlacement.delete(tabId);
  }, 5000);
}

// Chrome duplicates beside the original. Move only the copy after grouping.
async function appendNativeCopy(node: TabNode, trace: ReturnType<typeof traceAction>): Promise<void> {
  const { tabId, windowId } = node;
  try {
    const tabs = await chrome.tabs.query({ windowId });
    const current = tabs.find(tab => tab.id === tabId);
    const last = lastSiblingIndex(node, tabs, tabId);
    if (!current || last === undefined || current.index === last + 1) return;
    const finish = beginInternalTabMove([tabId]);
    try {
      await chrome.tabs.move(tabId, { index: current.index < last ? last : last + 1 });
    } finally {
      finish();
    }
  } catch (error) {
    trace.warn('浏览器同级标签排序失败 · ' + failureCode(error));
  }
}

function appendTabToRootOrder(ws: Workspace | undefined, tabId: number): void {
  if (!ws) return;
  if (!ws.rootOrder.some((e) => e.kind === 'tab' && e.tabId === tabId)) {
    insertTabInRootOrder(state.tabs, ws, tabId, null, 'after');
  }
}

async function syncWorkspaceChromeTabOrder(ws: Workspace, trace?: ReturnType<typeof traceAction>): Promise<void> {
  const rows = buildWorkspaceRootRows(getWorkspaceTabs(ws.id), ws.dividers, ws.rootOrder);
  const rootTrees = rows
    .filter((r): r is { kind: 'tab'; item: ReturnType<typeof buildWorkspaceRootRows>[number] & { kind: 'tab' } extends { item: infer T } ? T : never } => r.kind === 'tab')
    .map((r) => r.item);
  const orderedTabIds = flattenTreeTabIds(rootTrees).filter(id => !state.tabs[id]?.virtual);
  if (orderedTabIds.length <= 1) return;

  const byWindow = new Map<number, number[]>();
  for (const id of orderedTabIds) {
    const node = state.tabs[id];
    if (!node) continue;
    const arr = byWindow.get(node.windowId) ?? [];
    arr.push(id);
    byWindow.set(node.windowId, arr);
  }

  const finishMove = beginInternalTabMove(orderedTabIds);
  try {
    for (const [windowId, winTabIds] of byWindow) {
      if (winTabIds.length <= 1) continue;
      const liveTabs = await chrome.tabs.query({ windowId }).catch(error => {
        trace?.warn('排序前读取标签失败 · ' + failureCode(error));
        return [] as chrome.tabs.Tab[];
      });
      const liveIndex = new Map<number, number>();
      for (const t of liveTabs) {
        if (t.id !== undefined) liveIndex.set(t.id, t.index);
      }
      const validIds = winTabIds.filter((id) => liveIndex.has(id));
      if (validIds.length <= 1) continue;

      const startIndex = Math.min(...validIds.map((id) => liveIndex.get(id)!));
      try {
        await chrome.tabs.move(validIds, { index: startIndex });
      } catch {
        // Fallback: move tabs one by one
        let failed = 0;
        let reason = '';
        for (let i = 0; i < validIds.length; i++) {
          await chrome.tabs.move(validIds[i], { index: startIndex + i }).catch(error => {
            failed++;
            reason = failureCode(error);
          });
        }
        if (failed) trace?.warn('浏览器排序失败 ' + failed + '/' + validIds.length + ' · ' + reason);
      }

      if (ws.chromeGroupId !== null) {
        if (!await syncTabsToChromeGroup(ws, validIds, trace)) trace?.warn('浏览器分组未完成');
      }

      const refreshed = await chrome.tabs.query({ windowId }).catch(error => {
        trace?.warn('排序后读取标签失败 · ' + failureCode(error));
        return [] as chrome.tabs.Tab[];
      });
      // Native indices cannot represent the sidebar order of loose sections or virtual siblings.
      const hasLooseSections = Object.values(state.tabs).some(t =>
        t.windowId === windowId && t.workspaceId === null && t.ungroupedDividers);
      const mixedParents = new Set(Object.values(state.tabs).filter(t => t.virtual && t.windowId === windowId)
        .map(t => t.parentTabId));
      for (const t of refreshed) {
        if (t.id !== undefined && state.tabs[t.id] && !mixedParents.has(state.tabs[t.id].parentTabId)) {
          if (hasLooseSections && state.tabs[t.id].workspaceId === null) continue;
          state.tabs[t.id].order = t.index;
        }
      }
    }
  } finally {
    finishMove();
  }
}

function tabFromChrome(
  tab: chrome.tabs.Tab,
  prev?: TabNode,
  workspaceIdOverride?: string | null,
  parentTabIdOverride?: number | null,
  openedExternallyOverride?: boolean
): TabNode {
  const url = tab.url || tab.pendingUrl || prev?.url || '';
  const previousPage = prev?.url === url ? prev : undefined;
  // Restored discarded tabs often expose only a hostname until activated.
  // Keep the last known page title while the URL is unchanged.
  const title = (tab.discarded && previousPage?.title) ||
    tab.title || prev?.title || url || tr("新标签页");
  const wsFromGroup =
    tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE
      ? findWorkspaceByChromeGroup(tab.groupId)?.id ?? null
      : null;

  const workspaceId =
    workspaceIdOverride !== undefined ? workspaceIdOverride : wsFromGroup ?? prev?.workspaceId ?? null;

  const previousTag = previousPage?.autoTag ?? null;
  const autoTag = isTrackableUrl(url)
    ? evaluateTagRules(url, title, state.settings.tagRules,
        previousTag?.ruleId ? new Set([previousTag.ruleId]) : undefined)
    : null;

  return {
    tabId: tab.id!,
    windowId: tab.windowId,
    workspaceId,
    workspaceRecoveryUnmatched: prev?.workspaceId === workspaceId ? prev?.workspaceRecoveryUnmatched : undefined,
    pendingChromeGrouping: prev?.workspaceId === workspaceId ? prev?.pendingChromeGrouping : undefined,
    parentTabId: parentTabIdOverride !== undefined ? parentTabIdOverride : prev?.parentTabId ?? null,
    createdFrom: prev?.createdFrom,
    // Browser snapshots refresh tab metadata, not the saved tree position.
    // Explicit moves update order separately; recovery may remap tab/window IDs.
    order: prev && Number.isFinite(prev.order) && prev.order >= 0 ? prev.order : tab.index,
    url,
    title,
    // Keep an icon through discard, but never carry it back to a blank tab.
    favIconUrl: isPlaceholderUrl(url) ? undefined : tab.favIconUrl || previousPage?.favIconUrl,
    discarded: Boolean(tab.discarded),
    active: Boolean(tab.active),
    audible: Boolean(tab.audible),
    muted: Boolean(tab.mutedInfo?.muted),
    mutedByExtension: Boolean(tab.mutedInfo?.muted && tab.mutedInfo.extensionId === chrome.runtime.id),
    status: tab.status === 'loading' ? 'loading' : 'complete',
    collapsed: prev?.collapsed ?? false,
    treeColor: prev?.treeColor,
    autoTreeColor: prev?.autoTreeColor,
    ungroupedDividers: prev?.ungroupedDividers,
    reviewReason: prev?.reviewReason,
    autoTag: autoTag ?? (previousTag?.ruleId ? null : previousTag),
    manualTag: prev?.manualTag ?? null,
    tagEmoji: prev?.tagEmoji ?? null,
    openedExternally:
      openedExternallyOverride !== undefined
        ? openedExternallyOverride
        : prev?.openedExternally ?? false,
    lastAccessed:
      typeof tab.lastAccessed === 'number' && tab.lastAccessed > 0
        ? tab.lastAccessed
        : prev?.lastAccessed,
  };
}

function updateNativeTabPlacement(next: TabNode): void {
  const previous = state.tabs[next.tabId];
  const before = previous && (previous.workspaceId !== next.workspaceId || previous.parentTabId !== next.parentTabId)
    ? locationOf(state, next.tabId) : '';
  if (previous && (previous.workspaceId !== next.workspaceId ||
    (previous.workspaceId === null && previous.windowId !== next.windowId))) {
    const ws = findWorkspaceById(previous.workspaceId);
    removeTabFromTree(state.tabs, next.tabId, ws);
    delete next.ungroupedDividers;
    for (const pending of ws?.recoveryTabs ?? []) {
      if (pending.parentTabId === next.tabId) pending.parentTabId = previous.parentTabId;
    }
  }
  state.tabs[next.tabId] = next;
  if (before) logEvent('标签层级变化', before + ' → ' + locationOf(state, next.tabId));
}

function markInternalGroupingTabs(tabIds: number[], workspaceId: string | null): symbol {
  const token = Symbol('groupOp');
  for (const tid of tabIds) {
    internalGroupingTabs.set(tid, { workspaceId, token, active: true });
  }
  return token;
}

function clearInternalGroupingTabs(tabIds: number[], token: symbol, delayMs = 400): void {
  for (const tid of tabIds) {
    const grouping = internalGroupingTabs.get(tid);
    if (grouping?.token === token) grouping.active = false;
  }
  const cleanup = () => {
    for (const tid of tabIds) {
      if (internalGroupingTabs.get(tid)?.token === token) {
        internalGroupingTabs.delete(tid);
      }
    }
  };
  if (delayMs <= 0) {
    cleanup();
  } else {
    setTimeout(cleanup, delayMs);
  }
}

// Newly opened tabs have an explicit destination even while the native
// group is being looked up. Existing group members can still move freely.
async function groupCreatedTab(workspace: Workspace, tabId: number): Promise<void> {
  const finish = beginInternalTabMove([tabId]);
  try {
    await syncTabsToChromeGroup(workspace, [tabId]);
  } finally {
    finish();
  }
}

async function syncTabsToChromeGroup(workspace: Workspace, tabIds: number[], trace?: ReturnType<typeof traceAction>): Promise<boolean> {
  const ownedIds = () => [...new Set(tabIds)].filter(id => !state.tabs[id]?.virtual && state.tabs[id]?.workspaceId === workspace.id &&
    (workspace.windowId === null || state.tabs[id]?.windowId === workspace.windowId));
  let validTabIds = ownedIds();
  if (validTabIds.length === 0) return false;
  let groupedSuccessfully = false;

  try {
    let targetGroupId = workspace.chromeGroupId;
    if (targetGroupId !== null) {
      try {
        const group = await chrome.tabGroups.get(targetGroupId);
        if (group && (group.windowId !== state.tabs[validTabIds[0]]?.windowId ||
          state.workspaces.some(ws => ws.id !== workspace.id && ws.chromeGroupId === targetGroupId))) {
          targetGroupId = null;
          workspace.chromeGroupId = null;
        }
      } catch {
        targetGroupId = null;
        workspace.chromeGroupId = null;
      }
    }

    // The await above can deliver an external move. Resolve current ownership
    // again before issuing a browser operation with captured IDs.
    validTabIds = ownedIds();
    if (!validTabIds.length) return false;

    if (targetGroupId !== null) {
      const token = markInternalGroupingTabs(validTabIds, workspace.id);
      internalGroupOps.add(targetGroupId);
      try {
        await chrome.tabs.group({ groupId: targetGroupId, tabIds: validTabIds });
        groupedSuccessfully = true;
      } finally {
        setTimeout(() => internalGroupOps.delete(targetGroupId!), 400);
        clearInternalGroupingTabs(validTabIds, token, 400);
      }
    } else {
      // Group tabs in the window of the first tab
      const firstTab = state.tabs[validTabIds[0]];
      const sameWindowTabs = validTabIds.filter((id) => state.tabs[id]?.windowId === firstTab.windowId);
      const token = markInternalGroupingTabs(sameWindowTabs, workspace.id);
      internalGroupCreateDepth += 1;
      let newGroupId: number;
      try {
        newGroupId = await chrome.tabs.group({
          tabIds: sameWindowTabs,
          createProperties: { windowId: firstTab.windowId },
        });
        internalGroupOps.add(newGroupId);
        workspace.chromeGroupId = newGroupId;
        groupedSuccessfully = true;
      } catch (err) {
        clearInternalGroupingTabs(sameWindowTabs, token, 0);
        throw err;
      } finally {
        internalGroupCreateDepth = Math.max(0, internalGroupCreateDepth - 1);
      }
      try {
        await chrome.tabGroups.update(newGroupId, {
          title: workspace.name,
          color: getColorSpec(workspace.color).chromeColor,
        });
      } finally {
        setTimeout(() => internalGroupOps.delete(newGroupId), 400);
        clearInternalGroupingTabs(sameWindowTabs, token, 400);
      }
    }
  } catch (error) {
    logEvent(groupedSuccessfully ? '更新浏览器组信息' : '浏览器分组', locationOf(state, validTabIds[0]),
      true, { trace: trace?.id, reason: failureCode(error) });
    if (groupedSuccessfully) trace?.warn('浏览器组信息更新失败 · ' + failureCode(error));
  }
  for (const id of ownedIds()) {
    state.tabs[id].pendingChromeGrouping = groupedSuccessfully ? undefined : true;
  }
  // Chrome can temporarily reject grouping while the tab strip is being dragged.
  if (!groupedSuccessfully && !recoveringWorkspaceTabs && !historyReplaying && ownedIds().length) {
    startupRecovery ??= { workspaceIds: [], signature: '', failures: 0 };
    if (!startupRecovery.workspaceIds.includes(workspace.id)) startupRecovery.workspaceIds.push(workspace.id);
    startupRecovery.quietChecks = 0;
    startupRecovery.signature = startupRecoverySignature();
    await scheduleStartupRecovery().catch(error => console.error(error));
  }
  return groupedSuccessfully;
}

// The browser can move a tab and report inherited membership just after
// an operation has already confirmed it was outside any group.
function protectUngroupedPlacement(ids: number[]): void {
  if (ids.length) clearInternalGroupingTabs(ids, markInternalGroupingTabs(ids, null));
}

async function ungroupChromeTab(tabId: number): Promise<void> {
  if (state.tabs[tabId]?.virtual) return;
  const token = markInternalGroupingTabs([tabId], null);
  try {
    await chrome.tabs.ungroup(tabId);
  } catch {
    // Already ungrouped or closed
  } finally {
    clearInternalGroupingTabs([tabId], token);
  }
}

const domTagRetryTimers = new Map<number, ReturnType<typeof setTimeout>>();
const domTagRequests = new Map<number, symbol>();

function cancelDomTagging(tabId: number): void {
  domTagRequests.delete(tabId);
  const timer = domTagRetryTimers.get(tabId);
  if (timer) {
    clearTimeout(timer);
    domTagRetryTimers.delete(tabId);
  }
}

const DOM_TAG_RETRY_DELAYS = [800, 1500, 2500, 4000];

function applySettings(settings: Settings): void {
  // Preserve confirmed content matches while reordering rules or toggling protection,
  // even when Chrome has discarded the page and cannot check it again yet.
  const previous = new Map(state.settings.tagRules.filter(ruleNeedsDomCheck).map(rule => [rule.id, rule]));
  const unchanged = new Set(settings.tagRules.filter(rule => {
    const old = previous.get(rule.id);
    return old && old.domSelector === rule.domSelector && old.domTextPattern === rule.domTextPattern;
  }).map(rule => rule.id));
  if (settings.aiEnabled === false && state.settings.aiEnabled !== false) {
    cancelAiRequests();
    void clearCombinedPlans().catch(() => {});
  }
  state.settings = settings;
  for (const node of Object.values(state.tabs)) {
    if (node.manualTag || !isTrackableUrl(node.url)) continue;
    const id = node.autoTag?.ruleId;
    node.autoTag = evaluateTagRules(node.url, node.title, settings.tagRules,
      id && unchanged.has(id) ? new Set([id]) : undefined);
    if (!node.discarded) void runDomTagging(node.tabId).catch(() => {});
  }
}

async function runDomTagging(tabId: number, retryAttempt = 0, candidatesOnly = false): Promise<void> {
  cancelDomTagging(tabId);
  const node = state.tabs[tabId];
  if (!node || !isTrackableUrl(node.url) || node.discarded) return;
  if (node.manualTag) return;

  const candidates = getCandidateDomRules(node.url, node.title, state.settings.tagRules);
  if (candidates.length === 0) {
    if (candidatesOnly) return;
    // Stop an existing DOM watch when navigating away or disabling its rules.
    chrome.tabs.sendMessage(tabId, { type: 'EVAL_DOM_RULES', rules: [] }).catch(() => {});
    duplicatedInheritedTags.delete(tabId);
    const fallback = evaluateTagRules(node.url, node.title, state.settings.tagRules);
    if (
      node.autoTag?.label !== fallback?.label ||
      node.autoTag?.tone !== fallback?.tone ||
      node.autoTag?.ruleId !== fallback?.ruleId
    ) {
      node.autoTag = fallback;
      persistAndBroadcast();
    }
    return;
  }

  const expectedUrl = node.url;
  // Activation, navigation and DOM notifications can overlap even at the same URL.
  const request = Symbol();
  domTagRequests.set(tabId, request);
  const current = () => domTagRequests.get(tabId) === request && state.tabs[tabId]?.url === expectedUrl;
  const scheduleRetry = () => {
    if (!current() || retryAttempt >= DOM_TAG_RETRY_DELAYS.length) return;
    const delay = DOM_TAG_RETRY_DELAYS[retryAttempt];
    const timer = setTimeout(() => {
      domTagRetryTimers.delete(tabId);
      if (state.tabs[tabId]?.url === expectedUrl) {
        runDomTagging(tabId, retryAttempt + 1).catch(() => {});
      }
    }, delay);
    domTagRetryTimers.set(tabId, timer);
  };

  try {
    const read = (): Promise<DomTagResult | undefined> =>
      chrome.tabs.sendMessage(tabId, { type: 'EVAL_DOM_RULES', rules: candidates });
    let resp: DomTagResult | undefined;
    try {
      resp = await read();
    } catch {
      if (!current()) return;
      // Content script may not be injected into tabs that were already open before reload
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      if (!current()) return;
      resp = await read();
    }

    if (!current() || !resp || !Array.isArray(resp.matchedIds)) return;
    if (resp.url !== undefined && resp.url !== expectedUrl) {
      scheduleRetry();
      return;
    }
    const latest = state.tabs[tabId];
    if (latest.manualTag || latest.discarded) return;

    const matchedSet = new Set(resp.matchedIds);
    // tabFromChrome retains a confirmed tag only for the same URL. An unmounted
    // ONES type field is inconclusive even after retries, unlike a populated field.
    const previousType = resp.emptySelectorIds && candidates.find(c =>
      c.id === latest.autoTag?.ruleId && c.domSelector?.trim() === ONES_ISSUE_TYPE_DOM_SELECTOR);
    if (previousType && resp.emptySelectorIds?.includes(previousType.id)) {
      matchedSet.add(previousType.id);
      scheduleRetry();
    }
    const evaluated = evaluateTagRules(latest.url, latest.title, state.settings.tagRules, matchedSet);

    if (matchedSet.size || previousType) {
      duplicatedInheritedTags.delete(tabId);
      if (
        latest.autoTag?.label !== evaluated?.label ||
        latest.autoTag?.tone !== evaluated?.tone ||
        latest.autoTag?.ruleId !== evaluated?.ruleId
      ) {
        latest.autoTag = evaluated;
        persistAndBroadcast();
      }
      return;
    }

    const hasCandidateDomTag = Boolean(
      latest.autoTag?.ruleId && candidates.some((c) => c.id === latest.autoTag!.ruleId)
    );
    const inherited = duplicatedInheritedTags.get(tabId);
    const keepInheritedDomTag = Boolean(
      inherited &&
        inherited.url === latest.url &&
        inherited.tag.ruleId &&
        candidates.some((c) => c.id === inherited.tag.ruleId)
    );

    // SPA pages (e.g. ONES detail dialog) may still be fetching/mounting DOM fields.
    // Do not downgrade an existing/inherited candidate DOM tag while retries remain,
    // and preserve a duplicated tab's inherited DOM tag if the same URL hasn't mounted the dialog.
    if (retryAttempt < DOM_TAG_RETRY_DELAYS.length) {
      if (!hasCandidateDomTag && !keepInheritedDomTag) {
        if (
          latest.autoTag?.label !== evaluated?.label ||
          latest.autoTag?.tone !== evaluated?.tone ||
          latest.autoTag?.ruleId !== evaluated?.ruleId
        ) {
          latest.autoTag = evaluated;
          persistAndBroadcast();
        }
      }
      scheduleRetry();
      return;
    }

    if (keepInheritedDomTag && inherited) {
      if (
        latest.autoTag?.label !== inherited.tag.label ||
        latest.autoTag?.tone !== inherited.tag.tone ||
        latest.autoTag?.ruleId !== inherited.tag.ruleId
      ) {
        latest.autoTag = { ...inherited.tag };
        persistAndBroadcast();
      }
      return;
    }

    if (
      latest.autoTag?.label !== evaluated?.label ||
      latest.autoTag?.tone !== evaluated?.tone ||
      latest.autoTag?.ruleId !== evaluated?.ruleId
    ) {
      latest.autoTag = evaluated;
      persistAndBroadcast();
    }
  } catch {
    // Content script may not be injected on restricted pages or still loading
    scheduleRetry();
  } finally {
    if (domTagRequests.get(tabId) === request) domTagRequests.delete(tabId);
  }
}

async function tryDeduplicateTab(newTabId: number, url: string): Promise<boolean> {
  if (!state.settings.dedupEnabled || !isTrackableUrl(url)) return false;
  if (skipDedupTabs.has(newTabId) || historyRestoredTabs.has(newTabId) || dedupClosingTabs.has(newTabId)) return false;

  const newNode = state.tabs[newTabId];
  if (!newNode) return false;

  const key = getCanonicalUrlKey(url, state.settings.dedupNormalizeUrl);
  if (!key) return false;

  // Per-window deduplication: only match existing tabs in the same window
  const existing = Object.values(state.tabs).find(
    (t) =>
      t.tabId !== newTabId &&
      t.windowId === newNode.windowId && t.workspaceId === newNode.workspaceId &&
      isTrackableUrl(t.url) &&
      getCanonicalUrlKey(t.url, state.settings.dedupNormalizeUrl) === key
  );

  if (!existing) return false;

  // URL/title/loading events can replace a node while the live tabs are read.
  // Recheck identity and placement, rather than object identity, so an ordinary
  // metadata refresh does not randomly skip duplicate handling.
  const incomingPlacement = { ...newNode };
  const targetPlacement = { ...existing };
  const unchanged = (before: TabNode, latest?: TabNode) => latest &&
    latest.windowId === before.windowId && latest.workspaceId === before.workspaceId &&
    latest.parentTabId === before.parentTabId && latest.order === before.order &&
    getCanonicalUrlKey(latest.url, state.settings.dedupNormalizeUrl) === key;

  const [incoming, target] = await Promise.all([
    chrome.tabs.get(newTabId).catch(() => null),
    chrome.tabs.get(existing.tabId).catch(() => null),
  ]);
  if (!incoming || !target || incoming.windowId !== target.windowId ||
    (incoming.groupId ?? TAB_GROUP_NONE) !== (target.groupId ?? TAB_GROUP_NONE) ||
    getCanonicalUrlKey(incoming.url || incoming.pendingUrl || '', state.settings.dedupNormalizeUrl) !== key ||
    getCanonicalUrlKey(target.url || target.pendingUrl || '', state.settings.dedupNormalizeUrl) !== key ||
    !state.settings.dedupEnabled || skipDedupTabs.has(newTabId) || historyRestoredTabs.has(newTabId) ||
    !unchanged(incomingPlacement, state.tabs[newTabId]) || !unchanged(targetPlacement, state.tabs[existing.tabId]) ||
    dedupClosingTabs.has(newTabId) || dedupClosingTabs.has(existing.tabId)) return false;

  // Chrome may activate a neighbor between remove() and update(). This is an
  // automatic transition, so it must not pollute the MRU history.
  dedupReturnWindows.add(newNode.windowId);
  dedupClosingTabs.add(newTabId);
  try {
    await chrome.tabs.remove(newTabId);
  } catch (error) {
    logEvent('自动去重关闭', locationOf(state, newTabId), true, { reason: failureCode(error) });
    dedupClosingTabs.delete(newTabId);
    dedupReturnWindows.delete(newNode.windowId);
    return false;
  }
  logEvent('自动去重关闭', locationOf(state, newTabId) + ' → ' + locationOf(state, existing.tabId));
  setTimeout(() => dedupClosingTabs.delete(newTabId), 500);
  externalTabReturn.removed(newTabId);
  const remaining = state.tabs[newTabId];
  if (remaining) removeTabFromTree(state.tabs, newTabId, findWorkspaceById(remaining.workspaceId), true);

  // Focus existing tab and its window
  try {
    await chrome.windows.update(existing.windowId, { focused: true });
    await chrome.tabs.update(existing.tabId, { active: true });
  } catch (error) {
    logEvent('去重后激活', locationOf(state, existing.tabId), true, { reason: failureCode(error) });
  } finally {
    dedupReturnWindows.delete(newNode.windowId);
  }
  externalTabReturn.activated(existing.tabId, existing.windowId);

  if (existing.workspaceId) {
    const ws = findWorkspaceById(existing.workspaceId);
    if (ws && ws.collapsed) {
      ws.collapsed = false;
    }
  } else {
    revealDefaultTree(state, existing.windowId);
  }
  revealTabInTree(state, existing.tabId);

  persistAndBroadcast();
  broadcast({
    type: 'LOCATE_TAB_EFFECT',
    tabId: existing.tabId,
    workspaceId: existing.workspaceId,
    windowId: existing.windowId,
    toast: tr("已定位到已有标签「{0}」", existing.title.slice(0, 24)),
  });
  return true;
}

async function applyRebuild(sourceId: string | null, windowId: number, scope: RebuildScope,
  sections: AiOrganizeSection[], moving: boolean, trace: ReturnType<typeof traceAction>) {
  const ws = findWorkspaceById(sourceId);
  const scoped = () => Object.values(state.tabs).filter(t => t.workspaceId === sourceId && t.windowId === windowId);
  const outgoing = moving ? sections.filter(s => !s.review) : [];
  const local = moving ? sections.filter(s => s.review) : sections;
  if (outgoing.length) {
    // Detach only after the ticket, live pages and mandatory snapshot have
    // been checked. The normal mover would otherwise take whole subtrees.
    const before = scoped().map(t => ({ ...t }));
    for (const t of scoped()) {
      if (!scope.frozen.includes(t.tabId)) t.parentTabId = null;
      delete t.ungroupedDividers;
    }
    const args = { sections: outgoing, signature: layoutSignature(scoped(), ws, destinations(state, windowId, sourceId)) };
    let moved = false;
    try {
      const result = await applyCrossWorkspacePlan(sourceId === null
        ? { type: 'APPLY_AI_UNGROUPED', windowId, ...args }
        : { type: 'APPLY_AI_ORGANIZE_WORKSPACE', workspaceId: sourceId, ...args }, trace, true);
      if (!result.ok) return result;
      moved = true;
    } finally {
      if (!moved) {
        for (const old of before) {
          const t = state.tabs[old.tabId];
          if (t?.workspaceId !== sourceId) continue;
          if (old.parentTabId !== null && state.tabs[old.parentTabId]?.workspaceId === sourceId)
            t.parentTabId = old.parentTabId;
          t.ungroupedDividers = old.ungroupedDividers;
        }
        persistAndBroadcast(true);
      }
    }
  }
  const layout = rebuildLayout(state, scope, scoped(), local, () => uid('aidiv'),
    (title, ids) => createFoldedVirtualFolder(sourceId, windowId, title, ids));
  if (ws) {
    Object.assign(ws, layout, { activeTab: 'tree', collapsed: false, updatedAt: Date.now() });
    await syncWorkspaceChromeTabOrder(ws, trace);
  } else {
    saveUngroupedLayout(scoped(), layout);
    revealDefaultTree(state, windowId);
  }
  persistAndBroadcast(true);
  return { ok: true };
}

async function applyCrossWorkspacePlan(
  msg: Extract<RuntimeMessage, { type: 'APPLY_AI_UNGROUPED' | 'APPLY_AI_ORGANIZE_WORKSPACE' }>,
  trace: ReturnType<typeof traceAction>, rebuild = false
) {
  trace.phase = '核对预览';
  const stale = { ok: false, error: tr("页面或工作区已变化，请重新预览") };
  const sourceId = msg.type === 'APPLY_AI_UNGROUPED' ? null : msg.workspaceId;
  const source = findWorkspaceById(sourceId);
  const windowId = msg.type === 'APPLY_AI_UNGROUPED' ? msg.windowId : source?.windowId;
  if (windowId == null) return stale;
  const scoped = () => Object.values(state.tabs).filter(t => t.workspaceId === sourceId && t.windowId === windowId);
  const tabs = scoped();
  const targets = destinations(state, windowId, sourceId);
  if (layoutSignature(tabs, source, targets) !== msg.signature) {
    trace.detail = '源布局或目标工作区变化';
    return stale;
  }
  const eligible = (nodes: TabNode[]) => rebuild
    ? nodes.filter(t => !t.virtual && t.parentTabId === null).map(t => t.tabId)
    : aiRoots(state, nodes, source).map(r => r.node.tabId);
  const sections = parseSections(msg, eligible(tabs), targets, true, true);
  if (!sections.length || sections.length !== msg.sections.length ||
      sections.some((s,i) => s.tabIds.length !== msg.sections[i].tabIds.length)) {
    trace.detail = '分组或可整理根页变化';
    return stale;
  }
  const expected = new Map(tabs.map(t => [t.tabId, { url: t.url, parent: t.parentTabId }]));
  let applied = 0;
  let created = 0;
  for (const section of sections) {
    trace.phase = '核对预览';
    trace.detail = '已应用 ' + applied + '/' + sections.length + ' 组';
    const live = new Map((await chrome.tabs.query({ windowId })).map(t => [t.id, t]));
    const existing = destinations(state, windowId, sourceId).find(w => w.id === section.destination);
    const ids = section.tabIds.flatMap(id => collectSubtreeIds(state.tabs, id));
    const valid = new Set(eligible(scoped()));
    if ((rebuild && ids.length !== section.tabIds.length) || (section.destination && existing?.name !== section.title) || section.tabIds.some(id => !valid.has(id)) ||
        ids.some(id => {
          const t = live.get(id), prev = expected.get(id), current = state.tabs[id];
          return !t || !prev || !current || t.pinned || t.pendingUrl || t.url !== prev.url || current.url !== prev.url ||
            current.parentTabId !== prev.parent || current.workspaceId !== sourceId || (t.groupId ?? TAB_GROUP_NONE) !== (source?.chromeGroupId ?? TAB_GROUP_NONE);
        })) return applied ? { ok: false, applied, partial: true, error: tr("部分分组已应用，后续页面有变化，请撤销或重新预览") } : stale;
    const ws = existing ?? createWorkspaceObject(section.title, undefined, null, windowId);
    const toDefault = defaultWindow(ws.id) !== undefined;
    const targetId = toDefault ? null : ws.id;
    const order = toDefault ? [] : getNormalizedRootOrder(state.tabs, ws);
    let last = toDefault ? Math.max(0, ...Object.values(state.tabs).filter(t => t.workspaceId === null &&
      t.windowId === windowId && t.parentTabId === null).map(t => t.order)) : 0;
    if (!existing) state.workspaces.push(ws);
    const original = new Map(ids.map(id => [id, state.tabs[id].openedExternally]));
    for (const id of ids) {
      state.tabs[id].workspaceId = targetId;
      state.tabs[id].openedExternally = false;
    }
    trace.phase = '浏览器分组';
    let success: boolean;
    if (toDefault) {
      const token = markInternalGroupingTabs(ids, null);
      try {
        await chrome.tabs.ungroup(ids);
        success = true;
      } catch { success = false; }
      finally { clearInternalGroupingTabs(ids, token); }
    } else success = await syncTabsToChromeGroup(ws, ids, trace);
    if (!success) {
      for (const id of ids) {
        const t = state.tabs[id];
        if (t?.workspaceId === targetId) {
          t.workspaceId = sourceId;
          t.openedExternally = original.get(id)!;
        }
      }
      if (!existing) state.workspaces = state.workspaces.filter(w => w.id !== ws.id);
      persistAndBroadcast(true);
      return { ok: false, applied, partial: applied > 0, error: applied ? tr("部分分组已应用，可撤销后重试") : tr("浏览器未能分组，请重试") };
    }
    const moved = new Set(ids);
    if (source) source.rootOrder = getNormalizedRootOrder(state.tabs, source);
    const looseAndMoved = Object.values(state.tabs).filter(t =>
      t.windowId === windowId && (t.workspaceId === null || moved.has(t.tabId)));
    if (!source && looseAndMoved.some(t => t.ungroupedDividers)) removeMovedRoots(looseAndMoved, moved);
    const directRootIds = section.tabIds.filter(id => {
      const t = state.tabs[id];
      if (t?.workspaceId !== targetId) return false;
      const parent = section.parents?.[id];
      return !(parent && state.tabs[parent]?.workspaceId === targetId);
    });
    const folder = section.wrapVirtual && section.tabIds.length >= 2 && directRootIds.length > 0
      ? createFoldedVirtualFolder(targetId, windowId, section.title, directRootIds)
      : undefined;
    if (folder) order.push({ kind: 'tab', tabId: folder.tabId });
    else if (rebuild && section.tabIds.length > 1) {
      const divider = { id: uid('aidiv'), label: section.title, autoGenerated: true };
      if (toDefault) state.tabs[directRootIds[0]].ungroupedDividers = { before: [divider], after: [] };
      else {
        ws.dividers.push(divider);
        order.push({ kind: 'divider', id: divider.id });
      }
    }
    for (const id of section.tabIds) {
      const t = state.tabs[id];
      if (t?.workspaceId !== targetId) continue;
      delete t.reviewReason;
      const parent = section.parents?.[id];
      if (parent && state.tabs[parent]?.workspaceId === targetId) t.parentTabId = parent;
      else if (folder) t.parentTabId = folder.tabId;
      else order.push({ kind: 'tab', tabId: id });
    }
    if (toDefault) {
      for (const item of order) if (item.kind === 'tab') state.tabs[item.tabId].order = ++last;
    } else {
      ws.rootOrder = order;
      ws.updatedAt = Date.now();
      await syncWorkspaceChromeTabOrder(ws, trace);
    }
    applied++;
    if (!existing) created++;
    persistAndBroadcast(true);
  }
  trace.detail = '归入已有工作区 ' + sections.filter(s => s.destination).length + ' 组';
  trace.step('浏览器分组', '已应用 ' + applied + ' 组');
  return { ok: true, groupCount: applied, created };
}

// Save native members separately from the virtual rows. Window removal and
// browser reconciliation can observe the same closure in either order.
function detachWindowLayout(windowId: number, lastWindow: boolean, liveIds = new Set<number>()) {
  const removed = Object.values(state.tabs).filter(t => t.windowId === windowId && !liveIds.has(t.tabId));
  const members = removed.filter(t => !explicitlyClosingTabs.has(t.tabId));
  const virtuals = members.filter(t => t.virtual);
  const keep = new Set(virtuals.map(t => t.workspaceId));
  for (const ws of state.workspaces) {
    if (ws.windowId !== windowId || (!lastWindow && !keep.has(ws.id))) continue;
    ws.recoveryTabs = [...(ws.recoveryTabs ?? []), ...members.filter(t => !t.virtual && t.workspaceId === ws.id)];
    ws.chromeGroupId = null;
  }
  const loose = members.filter(t => t.workspaceId === null).map(t => ({ ...t, restoreOnStartup: lastWindow }));
  const byId = new Map([...(state.ungroupedRecoveryTabs ?? []), ...loose].map(t => [t.tabId, t]));
  const pending = recoveryCandidates([...byId.values()], chrome.runtime.id);
  state.ungroupedRecoveryTabs = pending.length ? pending : undefined;
  for (const node of removed) if (!node.virtual) delete state.tabs[node.tabId];
  if (virtuals.length) logEvent('保留虚拟标签', '关闭窗口 · 虚拟 ' + virtuals.length +
    ' · 未分组待恢复 ' + pending.length);
  return virtuals;
}

async function syncWithBrowser(restoreLayout = false, wakeTabs?: Set<number>): Promise<void> {
  const [chromeWindows, allChromeTabs, allChromeGroups] = await Promise.all([
    chrome.windows.getAll({ windowTypes: ['normal'] }),
    chrome.tabs.query({}),
    chrome.tabGroups.query({}),
  ]);

  const normalWindows = chromeWindows.filter(isTrackedNormalWindow);
  trackedWindowIds.clear();
  windowFocusedMap.clear();
  for (const win of normalWindows) {
    registerTrackedWindow(win.id, Boolean(win.focused));
  }
  for (const wid of Array.from(windowOrderMap.keys())) {
    if (!trackedWindowIds.has(wid)) {
      windowOrderMap.delete(wid);
    }
  }

  let chromeTabs = allChromeTabs.filter((t) => trackedWindowIds.has(t.windowId));
  const chromeGroups = allChromeGroups.filter((g) => trackedWindowIds.has(g.windowId));

  // A sync can run before windows.onRemoved, including when waking a worker.
  // Once the window has disappeared, normal same-session matching would drop
  // its native children as individually closed tabs.
  if (sameBrowserSession) {
    const missing = new Set(Object.values(state.tabs)
      .filter(t => t.virtual && !trackedWindowIds.has(t.windowId)).map(t => t.windowId));
    if (missing.size) {
      const liveIds = new Set(chromeTabs.flatMap(t => t.id === undefined ? [] : [t.id]));
      for (const id of missing) detachWindowLayout(id, !normalWindows.length, liveIds);
      restoreLayout = true;
    }
  }

  // onReplaced can itself wake the worker. Transfer the saved slot before
  // reconciliation drops the missing ID as a closed tab.
  if (sameBrowserSession && restoreLayout && pendingTabReplacements.size) {
    for (const [oldId, newId] of pendingTabReplacements) {
      if (chromeTabs.some(tab => tab.id === newId)) replaceTabId(oldId, newId);
    }
  }

  const savedGrouped = Object.values(state.tabs).filter(tab => !tab.virtual && tab.workspaceId).length;
  const nativeGrouped = chromeTabs.filter(tab => tab.groupId !== TAB_GROUP_NONE).length;
  const split = splitGroupMembers(state, chromeTabs, chromeGroups);
  if (split.size) {
    const ids = new Set<string>();
    // Keep the saved tree during matching, including on extension reload
    // (storage.session is cleared). The quiet startup pass retries grouping
    // existing IDs only. Never open a copy of a detached page.
    chromeTabs = chromeTabs.map(tab => {
      const groupId = tab.id === undefined ? undefined : split.get(tab.id);
      if (groupId === undefined || tab.id === undefined) return tab;
      const saved = state.tabs[tab.id];
      if (!saved.pendingChromeGrouping) ids.add(saved.workspaceId!);
      saved.pendingChromeGrouping = true;
      return { ...tab, groupId };
    });
    if (ids.size) {
      startupRecovery ??= { workspaceIds: [], signature: '', failures: 0 };
      startupRecovery.workspaceIds = [...new Set([...startupRecovery.workspaceIds, ...ids])];
      startupRecovery.quietChecks = 0;
      if (!restoreLayout) await scheduleStartupRecovery();
    }
    logEvent('原生分组异常', '保留 ' + split.size + ' 页 · 待重新分组 ' + new Set(split.values()).size + ' 组',
      false, { warning: true });
  }

  const primaryWindowId =
    normalWindows.find((w) => w.focused)?.id ?? normalWindows[0]?.id ?? null;

  const groupsById = new Map(chromeGroups.map(group => [group.id, group]));
  const tabsByGroup = new Map<number, chrome.tabs.Tab[]>();
  for (const tab of chromeTabs) {
    if (tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE) continue;
    const members = tabsByGroup.get(tab.groupId) ?? [];
    members.push(tab);
    tabsByGroup.set(tab.groupId, members);
  }

  for (const ws of state.workspaces) {
    const group = ws.chromeGroupId === null ? undefined : groupsById.get(ws.chromeGroupId);
    // Reloading the extension clears storage.session even when the browser
    // kept the entire group. Verify membership before discarding its binding.
    const verified = group && group.windowId === ws.windowId && tabsByGroup.get(group.id)?.some(tab => {
      const saved = tab.id === undefined ? undefined : state.tabs[tab.id];
      return saved?.workspaceId === ws.id && saved.windowId === group.windowId &&
        !isPlaceholderUrl(saved.url) && saved.url === (tab.url || tab.pendingUrl);
    });
    if (!group || (restoreLayout && !sameBrowserSession && !verified)) ws.chromeGroupId = null;
    else ws.windowId = group.windowId;
  }

  // Compare all detached workspaces and native groups before assigning any.
  // A matching URL can identify a slot inside a verified group, but one
  // group must not win a workspace just because Chrome enumerated it first.
  uncertainWorkspaceRecovery.clear();
  ambiguousWorkspaceGroups.clear();
  const detached = restoreLayout ? state.workspaces.filter(ws => ws.chromeGroupId === null &&
    (!sameBrowserSession || ws.recoveryTabs?.length)) : [];
  const savedMembers = new Map(detached.map(ws => [ws.id, [
    ...(ws.recoveryTabs ?? []), ...getWorkspaceTabs(ws.id).filter(tab => !tab.virtual),
  ]]));
  const savedUrls = new Map([...savedMembers].map(([id, tabs]) => [id, new Set(tabs.map(t => t.url).filter(Boolean))]));
  const groupCandidates = new Map<number, Workspace[]>();
  for (const group of chromeGroups) {
    if (findWorkspaceByChromeGroup(group.id)) continue;
    const tabs = tabsByGroup.get(group.id) ?? [];
    const title = group.title?.trim();
    const candidates = detached.filter(ws =>
      (title ? ws.name === title : ws.name === tr("未命名工作区") && ws.color === chromeColorToWorkspaceColor(group.color)) &&
      (!sameBrowserSession || startupRecovery?.workspaceIds.includes(ws.id) || ws.windowId === group.windowId) &&
      tabs.some(tab => savedUrls.get(ws.id)?.has(tab.url || tab.pendingUrl || '')));
    groupCandidates.set(group.id, candidates);
  }
  const originalCandidates = new Map(groupCandidates);
  resolveSameNameGroups(groupCandidates, tabsByGroup, savedMembers);
  const candidateCounts = new Map<string, number>();
  for (const candidates of groupCandidates.values()) {
    for (const ws of candidates) candidateCounts.set(ws.id, (candidateCounts.get(ws.id) ?? 0) + 1);
  }

  for (const group of chromeGroups) {
    const existing = findWorkspaceByChromeGroup(group.id);
    if (existing) {
      if (group.title && group.title !== existing.name) existing.name = group.title;
      continue;
    }

    const candidates = groupCandidates.get(group.id) ?? [];
    const match = candidates.length === 1 && candidateCounts.get(candidates[0].id) === 1 ? candidates[0] : undefined;
    const original = originalCandidates.get(group.id) ?? [];
    if (original.length > 1 || (original.length && !match)) {
      logGroupMatch(group.id, tabsByGroup.get(group.id) ?? [], original, savedMembers, match);
    }
    if (match) {
      match.chromeGroupId = group.id;
      match.windowId = group.windowId;
      match.color = chromeColorToWorkspaceColor(group.color);
    } else if (candidates.length) {
      // Keep the native group untouched and its saved workspaces retryable.
      for (const ws of candidates) ambiguousWorkspaceGroups.add(ws.id);
    } else {
      const title = group.title?.trim() || tr("未命名工作区");
      const tabs = tabsByGroup.get(group.id) ?? [];
      const unresolved = detached.filter(ws =>
        (!group.title?.trim() || ws.name === title) &&
        (!tabs.length || tabs.some(tab => !(tab.url || tab.pendingUrl) || tab.status === 'loading' ||
          (!group.title?.trim() && savedUrls.get(ws.id)?.has(tab.url || tab.pendingUrl || '')))));
      if (unresolved.length) {
        for (const ws of unresolved) uncertainWorkspaceRecovery.add(ws.id);
        continue;
      }
      state.workspaces.push(createWorkspaceObject(title, chromeColorToWorkspaceColor(group.color), group.id, group.windowId));
    }
  }

  for (const ws of state.workspaces) {
    if (ws.chromeGroupId === null && (ws.windowId === null || !trackedWindowIds.has(ws.windowId))) {
      ws.windowId = primaryWindowId;
    }
  }
  const restoredWindows = new Map<number, number>();
  const restoredUngrouped = restoreLayout ? restoreUngroupedTabs(state, chromeTabs, sameBrowserSession, chrome.runtime.id, restoredWindows) : new Map<number, TabNode>();
  if (restoreLayout && state.defaultWorkspaces?.length) {
    // Reuse the verified window associations of the restored pages. A single
    // saved window can also have only todos and no restorable web page.
    const oldWindows = state.expansionWindowIds ?? [];
    for (const card of state.defaultWorkspaces) {
      const old = card.windowId!;
      const next = restoredWindows.get(old) ?? (!trackedWindowIds.has(old) && oldWindows.length <= 1 &&
        normalWindows.length === 1 && state.defaultWorkspaces.length === 1 ? primaryWindowId : undefined);
      if (next == null || old === next || state.defaultWorkspaces.some(ws => ws.windowId === next)) continue;
      mergeDefaultWorkspace(state, old, next);
      state.expandedWorkspaceIds = state.expandedWorkspaceIds?.map(id => id === ungroupedKey(old) ? ungroupedKey(next) : id);
      state.expansionWindowIds = state.expansionWindowIds?.map(id => id === old ? next : id);
    }
  }
  const restoredTabs = restoreLayout ? restoreWorkspaceTabs(state, chromeTabs, sameBrowserSession) : new Map<number, TabNode>();
  if (restoreLayout && startupRecovery) {
    for (const ws of state.workspaces) {
      if (!ws.recoveryTabs?.length || !startupRecovery.workspaceIds.includes(ws.id)) continue;
      const pendingUrls = new Set(ws.recoveryTabs.map(tab => tab.url).filter(Boolean));
      const possibleNativeRestore = chromeTabs.some(tab => tab.id !== undefined && !restoredTabs.has(tab.id) &&
        // An unmatched page in a verified group may already be open at a redirected URL.
        ((ws.chromeGroupId !== null && tab.groupId === ws.chromeGroupId &&
          (!sameBrowserSession || state.tabs[tab.id]?.workspaceRecoveryUnmatched || !state.tabs[tab.id])) ||
          ((tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE) &&
            pendingUrls.has(tab.url || tab.pendingUrl || ''))));
      if (possibleNativeRestore) uncertainWorkspaceRecovery.add(ws.id);
    }
  }
  const nextTabs: Record<number, TabNode> = {};
  for (const ct of chromeTabs) {
    if (ct.id === undefined) continue;
    // A recovery sync can overlap a native move or ungroup in this session.
    // Unmatched live IDs still own their metadata even if their old placement
    // no longer qualifies as a recovery slot. IDs may only be reused on restart.
    const prev = restoredTabs.get(ct.id) ?? restoredUngrouped.get(ct.id) ??
      (!restoreLayout || sameBrowserSession ? state.tabs[ct.id] : undefined);
    const wsFromGroup =
      ct.groupId !== undefined && ct.groupId !== TAB_GROUP_NONE
        ? findWorkspaceByChromeGroup(ct.groupId)?.id ?? null
        : null;
    const node = tabFromChrome(ct, prev, wsFromGroup ?? restoredTabs.get(ct.id)?.workspaceId ?? null);
    const pendingSibling = ct.id === undefined ? undefined : pendingSiblingPlacement.get(ct.id);
    const pendingSource = pendingSibling ? state.tabs[pendingSibling.sourceId] : undefined;
    if (pendingSibling && pendingSource && ct.windowId === pendingSibling.windowId &&
        pendingSource.workspaceId === pendingSibling.workspaceId) {
      node.workspaceId = pendingSibling.workspaceId;
      node.parentTabId = pendingSibling.parentTabId;
      node.windowId = pendingSibling.windowId;
      node.order = pendingSibling.order;
    }
    if (restoreLayout && wsFromGroup && findWorkspaceById(wsFromGroup)?.recoveryTabs?.length &&
      !restoredTabs.has(ct.id) && (startupRecovery?.workspaceIds.includes(wsFromGroup) || isPlaceholderUrl(node.url))) {
      node.workspaceRecoveryUnmatched = true;
    }
    if (!prev && ct.active) wakeTabs?.add(ct.id);
    nextTabs[ct.id] = node;
  }

  // Re-bind workspace windowId after startup / restart:
  // workspaces with live tabs bind to their tabs' window; detached/empty workspaces
  // whose previous windowId is gone bind to the primary normal window.
  const tabsByWs = new Map<string, TabNode[]>();
  for (const node of Object.values(nextTabs)) {
    if (!node.workspaceId) continue;
    const arr = tabsByWs.get(node.workspaceId) ?? [];
    arr.push(node);
    tabsByWs.set(node.workspaceId, arr);
  }
  for (const ws of state.workspaces) {
    const wsTabs = tabsByWs.get(ws.id) ?? [];
    if (wsTabs.length > 0) {
      ws.windowId = wsTabs[0].windowId;
    } else if (ws.windowId === null || !trackedWindowIds.has(ws.windowId)) {
      ws.windowId = primaryWindowId;
    }
  }

  // Restore virtual rows after the real parents have been remapped. Empty
  // trees survive even when Chrome did not restore a single tab for them.
  for (const node of Object.values(state.tabs)) {
    if (!node.virtual) continue;
    const ws = findWorkspaceById(node.workspaceId);
    if (node.workspaceId && !ws) continue;
    node.windowId = ws?.windowId ?? (trackedWindowIds.has(node.windowId) ? node.windowId : primaryWindowId ?? node.windowId);
    nextTabs[node.tabId] = node;
  }

  bindVirtualTrees(nextTabs, state.ungroupedRecoveryTabs, !sameBrowserSession);

  // Clean up dangling parentTabIds
  for (const node of Object.values(nextTabs)) {
    if (node.parentTabId !== null) {
      const parent = nextTabs[node.parentTabId];
      const pendingParent = (node.workspaceId === null ? state.ungroupedRecoveryTabs
        : state.workspaces.find(ws => ws.id === node.workspaceId)?.recoveryTabs)
        ?.some(tab => tab.tabId === node.parentTabId);
      if ((!parent && !pendingParent) || (parent &&
        (parent.workspaceId !== node.workspaceId || parent.windowId !== node.windowId))) {
        node.parentTabId = null;
      }
    }
  }

  state.tabs = nextTabs;
  const virtualCount = Object.values(nextTabs).filter(tab => tab.virtual).length;
  const currentGrouped = Object.values(nextTabs).filter(tab => !tab.virtual && tab.workspaceId).length;
  logEvent('分组加载核对', '保存 ' + savedGrouped + ' · 原生 ' + nativeGrouped + ' · 加载 ' + currentGrouped +
    ' · 未分组 ' + (chromeTabs.length - currentGrouped), false,
    { warning: split.size > 0 || savedGrouped - currentGrouped >= 5 });
  const pending = state.workspaces.reduce((sum, ws) => sum + (ws.recoveryTabs?.length ?? 0), 0);
  logEvent(restoreLayout ? '同步并恢复布局' : '同步浏览器', [
    sameBrowserSession ? '同会话' : '新会话', normalWindows.length + ' 窗口', state.workspaces.length + ' 工作区',
    chromeTabs.length + ' 标签', '虚拟 ' + virtualCount, '匹配 ' + (restoredTabs.size + restoredUngrouped.size),
    '待恢复 ' + pending + ' 组内 / ' + (state.ungroupedRecoveryTabs?.length ?? 0) + ' 未分组',
    '分组歧义 ' + ambiguousWorkspaceGroups.size, '待确认 ' + uncertainWorkspaceRecovery.size,
    state.settings.dedupEnabled ? '自动去重开' : '自动去重关',
  ].join(' · '), false, { warning: Boolean(ambiguousWorkspaceGroups.size || uncertainWorkspaceRecovery.size) });
  for (const node of Object.values(nextTabs)) {
    if (node.active) {
      lastActiveWorkspaceByWindow.set(node.windowId, node.workspaceId);
    }
  }
  persistAndBroadcast(true, '浏览器同步');

  // Re-evaluate DOM-based tags for already-open tabs after startup / extension reload
  for (const node of Object.values(nextTabs)) {
    void runDomTagging(node.tabId, 0, true).catch(() => {});
  }
}

const languageReady = chrome.storage.onChanged ? startLanguage(() => {
  void chrome.action?.setTitle({ title: tr('打开 TwigDesk 工作区') });
}) : undefined;

async function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await languageReady;
      state = await loadAppState();
      // Preserve the last persisted layout before browser reconciliation can modify it.
      await snapshotStore.capture(state, 'startup', tr('浏览器同步前')).catch(error => {
        state.snapshotError = String(error);
        logEvent('启动快照', '', true, { reason: failureCode(error) });
        console.error(error);
      });
      let savedReturn: ExternalReturnSnapshot | undefined;
      let savedFocus: CloseFocusSnapshot | undefined;
      let resetRecoveryAlarm = false;
      if (chrome.storage.session) {
        const [savedHistory, session, returnSession, savedClosedLayouts, focusSession, recoverySession] = await Promise.all([
          chrome.storage.session.get(HISTORY_STORAGE_KEY),
          chrome.storage.session.get(TAB_SESSION_KEY),
          chrome.storage.session.get(EXTERNAL_RETURN_STORAGE_KEY),
          chrome.storage.session.get(CLOSED_LAYOUT_STORAGE_KEY),
          chrome.storage.session.get(CLOSE_FOCUS_STORAGE_KEY),
          chrome.storage.session.get(STARTUP_RECOVERY_KEY),
        ]);
        savedFocus = focusSession[CLOSE_FOCUS_STORAGE_KEY] as CloseFocusSnapshot | undefined;
        savedReturn = returnSession[EXTERNAL_RETURN_STORAGE_KEY] as ExternalReturnSnapshot | undefined;
        sameBrowserSession = session[TAB_SESSION_KEY] === true;
        startupRecovery = sameBrowserSession ? recoverySession[STARTUP_RECOVERY_KEY] ?? null : null;
        // Also migrate pending records left by versions that only offered manual recovery.
        if (!sameBrowserSession || recoverySession[STARTUP_RECOVERY_KEY] === undefined) {
          resetRecoveryAlarm = true;
          startupRecovery = { workspaceIds: state.workspaces.filter(ws => ws.recoveryTabs?.length ||
            (!sameBrowserSession && Object.values(state.tabs).some(tab => tab.workspaceId === ws.id)))
            .map(ws => ws.id), signature: '', failures: 0 };
        }
        const saved = savedHistory[HISTORY_STORAGE_KEY] as HistoryData | undefined;
        if (saved && Array.isArray(saved.undo) && Array.isArray(saved.redo)) {
          // Do not replay retired actions from an earlier extension version.
          const supported = new Set(Object.values(HISTORY_LABELS));
          const active = (entries: HistoryEntry[]) => entries.filter(entry => supported.has(entry.label)).slice(-HISTORY_LIMIT);
          history = { undo: active(saved.undo), redo: active(saved.redo) };
          for (const entry of [...history.undo, ...history.redo]) sanitizeCloseHistory(entry);
        }
        const layouts = savedClosedLayouts[CLOSED_LAYOUT_STORAGE_KEY];
        if (Array.isArray(layouts) && sameBrowserSession) closedLayouts = layouts.slice(-HISTORY_LIMIT);
      }
      await syncWithBrowser(true, sameBrowserSession ? wakeAddedTabs : undefined);
      if (sameBrowserSession) {
        for (const [oldId, newId] of pendingTabReplacements) {
          remapRecentTab(savedFocus, oldId, newId);
          remapRecentTab(savedReturn, oldId, newId);
        }
      }
      tabCloseFocus.initialize(state.tabs, savedFocus);
      externalTabReturn.initialize(state.tabs, savedReturn);
      persistAndBroadcast();
      // Leave the session marker unset if reconciliation could not be saved.
      // A later worker then starts from the last durable snapshot.
      if (await persistState(undefined, '启动确认').then(() => true, () => false)) {
        await chrome.storage.session?.set({ [TAB_SESSION_KEY]: true });
      }
      sameBrowserSession = true;
      if (!startupRecovery && state.ungroupedRecoveryTabs?.some(tab => tab.restoreOnStartup)) {
        startupRecovery = { workspaceIds: [], signature: '', failures: 0 };
      }
      if (startupRecovery && !startupRecovery.signature) startupRecovery.signature = startupRecoverySignature();
      if (resetRecoveryAlarm) await chrome.alarms.clear(ALARM_RECOVER_WORKSPACES);
      await scheduleStartupRecovery();
      await chrome.alarms.create(ALARM_TODO_CHECK, { periodInMinutes: 1 });
      if (await isOfficialStoreInstall()) {
        await chrome.alarms.create(ANALYTICS_ALARM_NAME, { periodInMinutes: ANALYTICS_FLUSH_INTERVAL_MINUTES });
      } else {
        // Never replay records from an older development build.
        await Promise.allSettled([
          chrome.alarms.clear(ANALYTICS_ALARM_NAME),
          chrome.storage.local.remove([ANALYTICS_QUEUE_KEY, ANALYTICS_META_KEY]),
        ]);
      }
      rearmAllSedentaryAlarms();
      await checkSedentaryTimers();
      await ensureSnapshotAlarm().catch(error => {
        logEvent('设置快照定时任务', '', true, { reason: failureCode(error) });
        console.error('快照定时任务未就绪', error);
      });
    })().catch(error => {
      initPromise = null;
      logEvent('初始化失败', '', true, { reason: failureCode(error) });
      throw error;
    });
  }
  await initPromise;
}

function startupRecoverySignature(): string {
  return JSON.stringify(Object.values(state.tabs).sort((a, b) => a.tabId - b.tabId)
    .map(tab => [tab.tabId, tab.windowId, tab.workspaceId, tab.url, tab.status]));
}

async function scheduleStartupRecovery(): Promise<void> {
  if (startupRecovery) {
    startupRecovery.workspaceIds = startupRecovery.workspaceIds.filter(id => {
      const ws = findWorkspaceById(id);
      return ws && (ws.recoveryTabs?.length || getWorkspaceTabs(id).some(tab => !tab.virtual && (ws.chromeGroupId === null || tab.pendingChromeGrouping)));
    });
    const hasUngrouped = state.ungroupedRecoveryTabs?.some(tab => tab.restoreOnStartup);
    if ((!startupRecovery.workspaceIds.length && !hasUngrouped) || startupRecovery.failures >= 3) startupRecovery = null;
  }
  await chrome.storage.session?.set({ [STARTUP_RECOVERY_KEY]: startupRecovery });
  if (startupRecovery && (startupRecovery.quietChecks ?? 0) < MAX_QUIET_CHECKS) {
    // Alarms survive worker suspension. Wait for a quiet interval before filling
    // gaps in native session restoration, rather than racing its loading tabs.
    if (!(await chrome.alarms.get(ALARM_RECOVER_WORKSPACES))) {
      await chrome.alarms.create(ALARM_RECOVER_WORKSPACES, { delayInMinutes: 0.5 });
    }
  } else await chrome.alarms.clear(ALARM_RECOVER_WORKSPACES);
}

function recoverStartupTabs(): Promise<void> {
  const run = async () => {
    await ensureInitialized();
    await chrome.alarms.clear(ALARM_RECOVER_WORKSPACES);
    if (!startupRecovery || startupRecovery.quietChecks === MAX_QUIET_CHECKS) return;
    const quietChecks = startupRecovery.quietChecks ?? 0;
    startupRecovery.quietChecks = 0;
    let reopened = 0;
    try {
      await syncWithBrowser(true);
      const signature = startupRecoverySignature();
      const unsettled = Object.values(state.tabs).some(tab => tab.status === 'loading' &&
        isPlaceholderUrl(tab.url));
      if (!trackedWindowIds.size || unsettled || signature !== startupRecovery.signature) {
        logEvent('启动恢复等待', !trackedWindowIds.size ? '无窗口' : unsettled ? '占位页加载中' : '标签仍在变化');
        startupRecovery.signature = signature;
        return;
      }
      tabCreationDepth++;
      try {
        let workspaceError: string | undefined;
        for (const id of startupRecovery.workspaceIds) {
          if (!findWorkspaceById(id) || uncertainWorkspaceRecovery.has(id) || ambiguousWorkspaceGroups.has(id)) continue;
          const result = await recoverWorkspaceTabs(id, true);
          reopened += result.restored;
          if (!result.ok) {
            workspaceError = result.error;
            break;
          }
        }
        const ungrouped = await recoverUngroupedTabs(true);
        reopened += ungrouped.restored;
        if (!ungrouped.ok || workspaceError) throw new Error(workspaceError ?? ungrouped.error);
      } finally {
        tabCreationDepth--;
        await flushDeferredCreatedTabs();
      }
      await persistState();
      if (reopened) void analytics.track('startup_recovery', {
        result: 'reopened', restored_bucket: bucketCount(reopened),
      }).catch(() => {});
      // Give Chrome one more quiet interval, then wait for a browser change
      // instead of polling forever or treating ambiguity as a failed attempt.
      startupRecovery.quietChecks = quietChecks + 1;
      logEvent('启动恢复检查', '第 ' + startupRecovery.quietChecks + ' 次 · 待检查工作区 ' + startupRecovery.workspaceIds.length);
      startupRecovery.signature = startupRecoverySignature();
      if (!startupRecovery.workspaceIds.length) startupRecovery = null;
    } catch (error) {
      void analytics.track('startup_recovery', {
        result: (startupRecovery?.failures ?? 0) >= 2 ? 'exhausted' : 'retry', restored_bucket: bucketCount(reopened),
      }).catch(() => {});
      console.warn('TwigDesk: startup recovery will retry', error);
      logEvent('启动恢复', (startupRecovery?.failures ?? 0) >= 2 ? '达到重试上限' : '计划重试',
        true, { reason: failureCode(error) });
      if (startupRecovery) {
        startupRecovery.failures++;
        startupRecovery.signature = startupRecoverySignature();
      }
    } finally {
      await scheduleStartupRecovery();
    }
  };
  const result = messageQueue.then(run, run);
  messageQueue = result.catch(() => {});
  return result;
}

async function tryRestorePendingTab(tab: chrome.tabs.Tab): Promise<boolean> {
  if (recoveringWorkspaceTabs) return false;
  const url = tab.url || tab.pendingUrl;
  const previous = tab.id === undefined ? undefined : state.tabs[tab.id];
  if ((tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE) && tab.id !== undefined && url &&
    state.ungroupedRecoveryTabs?.some(saved => matchesRecoveryUrl(saved, tab, state, sameBrowserSession)) &&
    (!previous || isPlaceholderUrl(previous.url))) {
    // Home emits title/status updates after the URL changes. A shared new-tab
    // URL does not identify a restored page. Only a provisional blank tab can
    // yield its slot when the real URL arrives, never an existing tree.
    if (previous && (isPlaceholderUrl(url) || previous.parentTabId !== null ||
        Object.values(state.tabs).some(child => child.parentTabId === tab.id))) return false;
    await syncWithBrowser(true);
    return Boolean(state.tabs[tab.id]);
  }
  if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE && !findWorkspaceByChromeGroup(tab.groupId) &&
    state.workspaces.some(ws => ws.recoveryTabs?.length)) {
    await syncWithBrowser(true);
    if (tab.id !== undefined && state.tabs[tab.id]) return true;
  }
  const ws = tab.groupId === undefined ? undefined : findWorkspaceByChromeGroup(tab.groupId);
  if (tab.id === undefined || !url || !ws?.recoveryTabs?.some(saved => saved.url === url)) return false;
  // A restore event may first expose a blank/loading tab before its URL arrives.
  // Use its saved layout rather than treating that placeholder as another tab.
  if (previous?.workspaceId === ws.id && previous.url === url && !previous.workspaceRecoveryUnmatched) return false;
  await syncWithBrowser(true);
  return Boolean(state.tabs[tab.id]);
}

function adoptRecoveryTab(tab: chrome.tabs.Tab, workspaceId: string, savedId: number): void {
  if (tab.id === undefined) return;
  const ws = findWorkspaceById(workspaceId);
  const saved = ws?.recoveryTabs?.find(node => node.tabId === savedId);
  if (!ws || !saved) return;
  state.tabs[tab.id] = tabFromChrome(tab, saved, ws.id, saved.parentTabId, false);
  state.tabs[tab.id].pendingChromeGrouping = true;
  ws.recoveryTabs = ws.recoveryTabs!.filter(node => node.tabId !== savedId);
  remapStateTab(state, savedId, tab.id);
  for (const workspace of state.workspaces) {
    if (!workspace.recoveryTabs?.length) delete workspace.recoveryTabs;
  }
  markTabSkipDedup(tab.id);
  // Ignore delayed creation events, just as when undo restores a browser tab.
  historyRestoredTabs.add(tab.id);
  const restoredId = tab.id;
  setTimeout(() => historyRestoredTabs.delete(restoredId), 5000);
}

async function recoverWorkspaceTabs(workspaceId?: string, automatic = false): Promise<{ ok: boolean; restored: number; error?: string }> {
  let restored = 0;
  if (workspaceId && !findWorkspaceById(workspaceId)) return { ok: false, restored, error: tr("工作区已不存在") };
  recoveringWorkspaceTabs = true;
  try {
    // Reconcile only verified native membership and already-owned live IDs.
    await syncWithBrowser(true);
    for (const ws of state.workspaces.filter(ws => !workspaceId || ws.id === workspaceId)) {
      if (ambiguousWorkspaceGroups.has(ws.id)) {
        if (automatic) continue;
        return { ok: false, restored, error: tr("有多个浏览器分组可能对应此工作区，已保留原有标签和恢复记录") };
      }
      if (automatic && uncertainWorkspaceRecovery.has(ws.id)) continue;
      const pending = [...(ws.recoveryTabs ?? [])].sort((a, b) => a.order - b.order);
      const liveTabs = getWorkspaceTabs(ws.id).filter(tab => !tab.virtual);
      if (!pending.length && (!liveTabs.length ||
        (ws.chromeGroupId !== null && !liveTabs.some(tab => tab.pendingChromeGrouping)))) {
        continue;
      }
      // Native restore has not exposed these URLs yet. Opening missing URLs now
      // creates duplicates of those loading placeholders. Keep manual recovery retryable.
      if (pending.length && liveTabs.some(tab => tab.status === 'loading' &&
        isPlaceholderUrl(tab.url))) {
        return { ok: false, restored, error: tr("浏览器仍在恢复页面，请加载完成后再点击恢复") };
      }
      const windowId = await getDefaultTargetWindowId(ws.windowId ?? undefined);
      if (windowId === undefined) continue; // Keep snapshots while the browser has no window.
      ws.windowId = windowId;
      if (pending.length) await persistState();
      const finishMoves: Array<() => void> = [];
      try {
        for (const saved of pending) {
          const created = await chrome.tabs.create({ windowId, url: saved.url || 'chrome://newtab/', active: false });
          if (created.id === undefined) throw new Error(tr("浏览器未能恢复标签页"));
          // Only the new IDs belong to this batch. Their native group can be
          // inherited while we persist each page before grouping the batch.
          finishMoves.push(beginInternalTabMove([created.id]));
          adoptRecoveryTab(created, ws.id, saved.tabId);
          restored++;
          await persistState();
        }
        const ids = getWorkspaceTabs(ws.id).filter(tab => !tab.virtual).map(tab => tab.tabId);
        if (ids.length && !(await syncTabsToChromeGroup(ws, ids))) {
          throw new Error(tr("标签页已打开，浏览器分组未完成，请重试恢复"));
        }
      } finally {
        for (const finish of finishMoves) finish();
      }
      persistAndBroadcast(true);
    }
    return { ok: true, restored };
  } catch (error) {
    persistAndBroadcast(true);
    return { ok: false, restored, error: error instanceof Error ? error.message : String(error) };
  } finally {
    recoveringWorkspaceTabs = false;
  }
}

async function recoverUngroupedTabs(automatic = false): Promise<{ ok: boolean; restored: number; error?: string }> {
  if (automatic && !state.ungroupedRecoveryTabs?.some(tab => tab.restoreOnStartup)) {
    return { ok: true, restored: 0 };
  }
  let restored = 0;
  recoveringWorkspaceTabs = true;
  try {
    await syncWithBrowser(true);
    const existingUrls = new Set(Object.values(state.tabs).filter(tab => !tab.virtual && tab.workspaceId === null).map(tab => tab.url));
    const fallbackWindow = await getDefaultTargetWindowId();
    if (state.ungroupedRecoveryTabs?.length) await persistState();
    const reopened = new Set<number>();
    for (const saved of [...(state.ungroupedRecoveryTabs ?? [])].sort((a, b) => a.order - b.order)) {
      let windowId: number | undefined;
      if (automatic) {
        if (!saved.restoreOnStartup) continue;
        // Use the focused normal window only when no live copy could own this record.
        if (saved.startupWindowVerified && trackedWindowIds.has(saved.windowId)) {
          windowId = saved.windowId;
        } else if (!existingUrls.has(saved.url)) {
          windowId = fallbackWindow;
        }
      } else {
        windowId = await getDefaultTargetWindowId(saved.windowId);
      }
      if (windowId === undefined) continue;
      if (Object.values(state.tabs).some(tab => !reopened.has(tab.tabId) && tab.workspaceId === null &&
        tab.windowId === windowId && tab.status === 'loading' && isPlaceholderUrl(tab.url))) {
        return { ok: false, restored, error: tr("浏览器仍在恢复页面，请加载完成后再点击恢复") };
      }
      const created = await chrome.tabs.create({ windowId, url: saved.url || 'chrome://newtab/', active: false });
      if (created.id === undefined) throw new Error(tr("浏览器未能恢复标签页"));
      reopened.add(created.id);
      state.tabs[created.id] = tabFromChrome(created, saved, null, saved.parentTabId, saved.openedExternally);
      state.ungroupedRecoveryTabs = state.ungroupedRecoveryTabs?.filter(tab => tab.tabId !== saved.tabId);
      remapUngroupedReferences(state, saved.tabId, created.id);
      bindVirtualTrees(state.tabs, state.ungroupedRecoveryTabs);
      markTabSkipDedup(created.id);
      historyRestoredTabs.add(created.id);
      const restoredId = created.id;
      setTimeout(() => historyRestoredTabs.delete(restoredId), 5000);
      await ungroupChromeTab(created.id);
      restored++;
      await persistState();
    }
    if (!state.ungroupedRecoveryTabs?.length) delete state.ungroupedRecoveryTabs;
    persistAndBroadcast(true);
    return { ok: true, restored };
  } catch (error) {
    return { ok: false, restored, error: error instanceof Error ? error.message : String(error) };
  } finally {
    recoveringWorkspaceTabs = false;
  }
}

async function restoreSnapshotCopy(snapshot: Snapshot, msg: Extract<RuntimeMessage, { type: 'RESTORE_SNAPSHOT' }>) {
  // Keep the retired option slot so existing snapshot receipts can resume.
  const signature = JSON.stringify([msg.snapshotId, [...new Set(msg.workspaceIds)].sort(), Boolean(msg.includeUngrouped),
    Boolean(msg.includeWidgets ?? msg.includeExtras), false, Boolean(msg.restoreSettings)]);
  const receipt = msg.requestId ? state.snapshotRestores?.[msg.requestId] : undefined;
  if (receipt) {
    if (receipt.signature !== signature) throw new Error(tr("恢复请求内容已改变，请重新预览"));
    let restored = 0;
    for (const workspaceId of receipt.workspaceIds) {
      if (!state.workspaces.some(ws => ws.id === workspaceId)) throw new Error(tr("恢复副本已被删除，请重新预览快照"));
      const result = await recoverWorkspaceTabs(workspaceId); restored += result.restored;
      if (!result.ok) return { ...result, restored, workspaceIds: receipt.workspaceIds, missingImages: receipt.missingImages };
    }
    return { ok: true, restored, workspaceIds: receipt.workspaceIds, missingImages: receipt.missingImages, partial: receipt.missingImages.length > 0 };
  }
  const selected = new Set(msg.workspaceIds);
  if ([...selected].some(id => !snapshot.data.workspaces.some(ws => ws.id === id))) throw new Error(tr("所选工作区不在快照中，请重新预览"));
  const includeWidgets = msg.includeWidgets ?? msg.includeExtras ?? false;
  const sources = snapshot.data.workspaces.filter(ws => selected.has(ws.id)).map(ws => ({ workspace: ws, tabs: snapshotTabs(snapshot.data, ws.id) }));
  const ungrouped = snapshotTabs(snapshot.data, null);
  if (msg.includeUngrouped && ungrouped.length) {
    const appearance = snapshot.data.settings?.ungroupedAppearance;
    const workspace = createWorkspaceObject(appearance?.name || tr("未分组"), appearance?.color ?? 'blue', null, null);
    workspace.id = '__ungrouped__';
    Object.assign(workspace, ungroupedLayout(ungrouped));
    sources.push({ workspace, tabs: ungrouped });
  }
  if (!sources.length && !includeWidgets && !msg.restoreSettings) throw new Error(tr("请至少选择一项内容"));
  const missingImages = await inspectStashedImages(sources.map(s => s.workspace));
  if (missingImages.length && !msg.allowMissingImages) return { ok: false, missingImages,
    error: tr("有 {0} 张原图缺失或损坏；请补回完整备份，或确认仅恢复可用内容", missingImages.length) };
  const windowId = await getDefaultTargetWindowId(msg.windowId);
  if (sources.length && windowId === undefined) throw new Error(tr("请先打开一个普通浏览器窗口"));
  const original = clone(state);
  const missing = new Set(missingImages);
  const availableImages = (images: Workspace['stashedImages']) => images?.filter(image => !missing.has(image.id)).map(image => ({ ...image }));
  let nextId = Math.min(0, ...Object.keys(state.tabs).map(Number), ...(state.ungroupedRecoveryTabs ?? []).map(t => t.tabId),
    ...state.workspaces.flatMap(ws => (ws.recoveryTabs ?? []).map(t => t.tabId))) - 1;
  const copies: Workspace[] = [];
  const panelCopies = new Map<string, PanelItemRef>();
  for (const { workspace: source, tabs } of sources) {
    const base = tr("{0}（恢复副本）", source.name);
    let name = base, suffix = 2;
    while (state.workspaces.some(ws => ws.name === name)) name = tr("{0}（恢复副本 {1}）", source.name, suffix++);
    const ws = createWorkspaceObject(name, source.color, null, windowId ?? null);
    const ids = new Map(tabs.map(tab => [tab.tabId, nextId--]));
    ws.collapsed = Boolean(source.collapsed);
    Object.assign(ws, workspaceTodoView(source));
    ws.todos = source.todos.map(todo => ({ ...todo, id: uid('todo'), notified: Boolean(todo.notified || (todo.dueAt && todo.dueAt <= Date.now())) }));
    ws.stashedImages = availableImages(source.stashedImages);
    ws.dividers = source.dividers.map(divider => ({ ...divider }));
    ws.rootOrder = source.rootOrder.flatMap<WorkspaceRootEntry>(entry => entry.kind === 'divider' ? [{ ...entry }]
      : ids.has(entry.tabId) ? [{ kind: 'tab' as const, tabId: ids.get(entry.tabId)! }] : []);
    ws.recoveryTabs = tabs.map(tab => ({ ...tab, ungroupedDividers: undefined, tabId: ids.get(tab.tabId)!, windowId: windowId!, workspaceId: ws.id,
      parentTabId: tab.parentTabId === null ? null : ids.get(tab.parentTabId) ?? null,
      createdFrom: tab.createdFrom && ids.has(tab.createdFrom.tabId) ? { ...tab.createdFrom, tabId: ids.get(tab.createdFrom.tabId)! } : undefined,
      manualTag: tab.manualTag ?? tab.domainTag ?? tab.autoTag,
    }));
    ws.recoveryTabs = ws.recoveryTabs.filter(tab => {
      if (tab.virtual) state.tabs[tab.tabId] = tab;
      return !tab.virtual;
    });
    state.workspaces.push(ws); copies.push(ws);
    panelCopies.set(source.id === '__ungrouped__' ? 'ungrouped:ungrouped' : `workspace:${source.id}`, { kind: 'workspace', id: ws.id });
  }
  if (includeWidgets) for (const source of snapshot.data.widgets) {
    const widget = sanitizeWidget({ ...source, id: uid('wgt'), name: tr("{0}（恢复副本）", source.name) }, { resetRunning: true });
    if (widget) { state.widgets.push(widget); panelCopies.set(`widget:${source.id}`, { kind: 'widget', id: widget.id }); }
  }
  const ordered: PanelItemRef[] = [];
  for (const item of snapshot.data.panelOrder) {
    const key = `${item.kind}:${item.id}`, copy = panelCopies.get(key);
    if (copy) { ordered.push(copy); panelCopies.delete(key); }
  }
  state.panelOrder.push(...ordered, ...panelCopies.values());
  syncWorkspaceArrayOrderFromPanelOrder();
  if (msg.restoreSettings) {
    if (snapshot.data.settings) state.settings = migrateSettings({
      ...snapshot.data.settings,
      aiEnabled: state.settings.aiEnabled,
      deepseekApiKey: state.settings.deepseekApiKey,
      ...localAiConnection(state.settings),
      analyticsEnabled: state.settings.analyticsEnabled,
    });
    state.settings = mergeDomainRules(state.settings, snapshot.data.domainTagging);
    if (snapshot.data.recentTagEmojis) state.recentTagEmojis = snapshot.data.recentTagEmojis.filter(isValidTagEmojiId).slice(0, MAX_RECENT_TAG_EMOJIS);
  }
  if (msg.requestId) {
    const retainedSources = new Set((await snapshotStore.list()).snapshots.map(point => point.id));
    retainedSources.add(snapshot.id);
    state.snapshotRestores = Object.fromEntries(Object.entries(state.snapshotRestores ?? {}).filter(([, receipt]) => retainedSources.has(receipt.snapshotId)));
    state.snapshotRestores[msg.requestId] = { snapshotId: snapshot.id, signature, workspaceIds: copies.map(ws => ws.id), missingImages, createdAt: Date.now() };
  }
  // Save the entire pending batch before opening pages. A rejected initial save rolls back the batch.
  syncWorkspaceExpansion(state, logAutoCollapse, trackedWindowIds);
  try { await writeState('恢复副本'); } catch (error) { state = original; throw error; }
  if (msg.restoreSettings) applySettings(state.settings);
  let restored = 0;
  for (const ws of copies) {
    const result = await recoverWorkspaceTabs(ws.id); restored += result.restored;
    if (!result.ok) return { ok: false, workspaceIds: copies.map(w => w.id), restored, missingImages,
      error: tr("恢复副本已保留，部分链接尚未恢复，可在侧栏继续恢复：{0}", result.error) };
  }
  persistAndBroadcast(true);
  return { ok: true, restored, workspaceIds: copies.map(w => w.id), missingImages,
    partial: missingImages.length > 0 };
}

async function checkSedentaryTimers(): Promise<void> {
  const now = Date.now();
  let changed = false;

  for (const widget of state.widgets) {
    if (widget.type !== 'sedentary') continue;
    if (widget.runtime.status === 'idle') continue;

    // Cross-day or >3h overdue protection: reset cleanly without firing stale notification or polluting stats
    if (isSedentarySessionStale(widget.runtime, now)) {
      widget.runtime = {
        ...widget.runtime,
        status: 'idle',
        startedAt: null,
        dueAt: null,
        startedDate: null,
        overdueAlertCount: 0,
        nextReminderAt: null,
        dailyStats: sanitizeSedentaryDailyStats(widget.runtime.dailyStats, now),
      };
      widget.updatedAt = now;
      scheduleSedentaryAlarm(widget);
      chrome.notifications.clear(sedentaryNotificationId(widget.id));
      changed = true;
      continue;
    }

    const dueAt = widget.runtime.dueAt!;
    let shouldNotify = false;

    if (widget.runtime.status === 'running' && now >= dueAt - 400) {
      widget.runtime.status = 'overdue';
      widget.runtime.overdueAlertCount = 1;
      widget.runtime.nextReminderAt =
        widget.runtime.overdueAlertCount < SEDENTARY_MAX_OVERDUE_ALERTS
          ? now + SEDENTARY_FOLLOWUP_INTERVAL_MS
          : null;
      widget.updatedAt = now;
      scheduleSedentaryAlarm(widget);
      changed = true;
      shouldNotify = true;
    } else if (
      widget.runtime.status === 'overdue' &&
      widget.runtime.overdueAlertCount < SEDENTARY_MAX_OVERDUE_ALERTS &&
      widget.runtime.nextReminderAt !== null &&
      now >= widget.runtime.nextReminderAt - 400
    ) {
      widget.runtime.overdueAlertCount += 1;
      widget.runtime.nextReminderAt =
        widget.runtime.overdueAlertCount < SEDENTARY_MAX_OVERDUE_ALERTS
          ? now + SEDENTARY_FOLLOWUP_INTERVAL_MS
          : null;
      widget.updatedAt = now;
      scheduleSedentaryAlarm(widget);
      changed = true;
      shouldNotify = true;
    }

    if (shouldNotify) {
      const satMinutes = widget.runtime.startedAt
        ? Math.max(1, Math.round((now - widget.runtime.startedAt) / 60_000))
        : widget.config.intervalMinutes;
      const overdueMinutes = Math.max(0, Math.floor((now - dueAt) / 60_000));
      const todayStat = getTodaySedentaryStat(widget.runtime, now);
      const message =
        widget.runtime.overdueAlertCount <= 1
          ? tr("已经连续坐了 {0} 分钟，起来接杯水、活动 1~3 分钟吧（今日已起身 {1} 次）", satMinutes, todayStat.standUps)
          : tr("已超时 {0} 分钟（累计坐了 {1} 分钟），记得起来活动一下", overdueMinutes, satMinutes);

      chrome.notifications.create(sedentaryNotificationId(widget.id), {
        type: 'basic',
        iconUrl: 'icons/icon-128.png',
        title: tr("该起身活动了 · {0}", widget.name),
        message,
        priority: 2,
        buttons: [{ title: tr("我站起来过了") }, { title: tr("停止提醒") }],
      });

      broadcast({
        type: 'SEDENTARY_REMINDER',
        widgetId: widget.id,
        widgetName: widget.name,
        overdueMinutes,
        alertCount: widget.runtime.overdueAlertCount,
        soundEnabled: widget.config.soundEnabled,
      });
    }
  }

  if (changed) persistAndBroadcast(true);
}

async function checkTodoReminders(): Promise<void> {
  await ensureInitialized();
  if (!state.settings.todoReminderEnabled) return;

  const now = Date.now();
  const leadMs = state.settings.todoReminderLeadMinutes * 60_000;
  let changed = false;

  for (const ws of [...state.workspaces, ...state.defaultWorkspaces ?? []]) {
    for (const todo of ws.todos) {
      if (todo.completed || !todo.dueAt || todo.notified) continue;
      const effectiveLeadMs =
        todo.isCountdown || todo.dueAt - todo.createdAt <= leadMs ? 0 : leadMs;
      if (todo.dueAt - now <= effectiveLeadMs) {
        todo.notified = true;
        changed = true;
        chrome.notifications.create(`todo_${ws.id}_${todo.id}`, {
          type: 'basic',
          iconUrl: 'icons/icon-128.png',
          title: `${todo.isCountdown ? tr("倒计时结束") : tr("待办提醒")} · ${ws.name}`,
          message: todo.title,
          priority: 1,
        });
      }
    }
  }

  if (changed) persistAndBroadcast(true);
}

// Configure Side Panel to open on extension icon click
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

async function closeSidePanelForFullscreen(tabId: number, windowId?: number): Promise<void> {
  if (!state.settings.autoHideSidePanelOnFullscreen) return;
  const targetWindowId = windowId ?? state.tabs[tabId]?.windowId;

  // Broadcast to sidepanel.html so the panel in that specific window calls window.close()
  broadcast({ type: 'CLOSE_SIDE_PANEL', windowId: targetWindowId });

  // Also invoke chrome.sidePanel.close() on Chrome 141+ if available
  const sidePanelApi = chrome.sidePanel as unknown as {
    close?: (options: { windowId?: number; tabId?: number }) => Promise<void>;
  };
  if (sidePanelApi?.close) {
    await sidePanelApi
      .close(targetWindowId !== undefined ? { windowId: targetWindowId } : { tabId })
      .catch(() => {});
  }
}

async function injectContentScriptIntoOpenTabs(): Promise<void> {
  if (!chrome.scripting?.executeScript) return;
  const openTabs = await chrome.tabs.query({}).catch(() => [] as chrome.tabs.Tab[]);
  await Promise.all(
    openTabs.map(async (tab) => {
      if (tab.id === undefined || tab.discarded || !isTrackableUrl(tab.url || '')) return;
      await chrome.scripting
        .executeScript({
          target: { tabId: tab.id },
          files: ['content.js'],
        })
        .catch(() => {});
    })
  );
}

async function openFirstInstallQuests() {
  // An unpacked extension can receive "install" again on a later browser launch.
  const key = 'twigdesk_welcome_opened';
  if ((await chrome.storage.local.get(key))[key]) return false;
  await chrome.tabs.create({ url: chrome.runtime.getURL(questPage), active: true });
  await chrome.storage.local.set({ [key]: true });
  return true;
}

chrome.runtime.onInstalled.addListener(({ reason, previousVersion }) => {
  logEvent(reason === 'install' ? '安装扩展' : '更新扩展', chrome.runtime.getManifest().version);
  const welcome = reason === 'install' && openFirstInstallQuests()
    .catch(error => { logEvent('打开新手任务', '', true, { source: '后台', reason: failureCode(error) }); return false; });
  ensureInitialized()
    .then(async () => {
      if (await welcome) {
        void analytics.track('extension_installed', {}, 'background', { immediate: true }).catch(() => {});
      } else if (reason === 'update') {
        void analytics.track(
          'extension_updated',
          previousVersion ? { previous_version: previousVersion } : {},
          'background',
          { immediate: true },
        ).catch(() => {});
      }
      return injectContentScriptIntoOpenTabs();
    })
    .catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  logEvent('浏览器启动');
  ensureInitialized().catch(() => {});
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ANALYTICS_ALARM_NAME) {
    ensureInitialized()
      .then(() => analytics.flush())
      .catch(() => {});
    return;
  }
  if (alarm.name === SNAPSHOT_ALARM) {
    handleMessage({ type: 'CREATE_SNAPSHOT', scheduled: true }, '定时任务').catch(error => console.error(error));
    return;
  }
  if (alarm.name === ALARM_RECOVER_WORKSPACES) {
    return recoverStartupTabs().catch(error => console.error(error));
  }
  if (alarm.name === ALARM_TODO_CHECK || alarm.name.startsWith(ALARM_TODO_PREFIX)) {
    checkTodoReminders().catch(() => {});
  }
  if (alarm.name === ALARM_TODO_CHECK || alarm.name.startsWith(ALARM_SEDENTARY_PREFIX)) {
    ensureInitialized()
      .then(() => titleService.changed())
      .then(() => checkSedentaryTimers())
      .catch(() => {});
  }
});

chrome.notifications.onButtonClicked.addListener((notificationId, buttonIndex) => {
  if (!notificationId.startsWith(NOTIF_SEDENTARY_PREFIX)) return;
  const widgetId = notificationId.slice(NOTIF_SEDENTARY_PREFIX.length);
  ensureInitialized()
    .then(() => {
      const widget = findWidgetById(widgetId);
      if (!widget || widget.type !== 'sedentary') return;
      const action = buttonIndex === 0 ? 'standUp' : 'stop';
      applySedentaryAction(widget, action, Date.now());
      persistAndBroadcast(true);
    })
    .catch(() => {});
});

// ==================== Chrome Tabs Listeners ====================

function inferExternalParentTabId(
  tab: chrome.tabs.Tab,
  previousActiveId = tab.id === undefined ? undefined : externalTabReturn.previousForCreation(tab.windowId, tab.id),
): number | undefined {
  if (tab.id === undefined || tab.openerTabId !== undefined || skipDedupTabs.has(tab.id) || !isExternalWebLink(tab)) {
    return undefined;
  }
  if (previousActiveId === undefined || state.tabs[previousActiveId]?.windowId !== tab.windowId ||
    isDescendant(state.tabs, previousActiveId, tab.id)) {
    return undefined;
  }
  return previousActiveId;
}

function hasCollapsedAncestor(tabId: number): boolean {
  let current = state.tabs[tabId];
  const seen = new Set<number>();
  while (current && current.parentTabId !== null && !seen.has(current.tabId)) {
    seen.add(current.tabId);
    const parent = state.tabs[current.parentTabId];
    if (!parent || parent.workspaceId !== current.workspaceId || parent.windowId !== current.windowId) {
      return false;
    }
    if (parent.collapsed) return true;
    current = parent;
  }
  return false;
}

function maybeAutoLocateBackgroundChildParent(
  tab: chrome.tabs.Tab,
  parentTabId: number | null,
  ancestorRevealed = false,
): { tabId: number; workspaceId: string | null; windowId: number; revealed: boolean } | null {
  if (state.settings.autoLocateOnBackgroundChild === false) return null;
  if (tab.active || parentTabId === null) return null;
  const parent = state.tabs[parentTabId];
  if (!parent || !parent.active || parent.windowId !== tab.windowId) return null;

  let revealed = ancestorRevealed;
  if (parent.workspaceId) {
    const ws = findWorkspaceById(parent.workspaceId);
    if (ws) {
      if (ws.collapsed) {
        ws.collapsed = false;
        revealed = true;
      }
      if (ws.activeTab !== 'tree') {
        ws.activeTab = 'tree';
        revealed = true;
      }
    }
  } else {
    const ungroupedCollapsed =
      (state.expansionWindowIds?.includes(parent.windowId) ?? false) &&
      !(state.expandedWorkspaceIds?.includes(ungroupedKey(parent.windowId)) ?? false);
    const ungroupedOnTodos = state.defaultWorkspaces?.some(
      w => w.windowId === parent.windowId && w.activeTab === 'todos'
    ) ?? false;
    if (ungroupedCollapsed || ungroupedOnTodos) {
      revealDefaultTree(state, parent.windowId);
      revealed = true;
    }
  }
  return {
    tabId: parent.tabId,
    workspaceId: parent.workspaceId,
    windowId: parent.windowId,
    revealed,
  };
}

async function registerNewTab(
  tab: chrome.tabs.Tab,
  sourceTabId?: number,
  event: '创建' | '更新先到' | '地址补齐' = '创建',
): Promise<void> {
  if (tab.id === undefined) return;
  const wake = wakeAddedTabs.delete(tab.id);
  const previousActiveId = externalTabReturn.previousForCreation(tab.windowId, tab.id);
  const inferredParentId = sourceTabId === undefined ? inferExternalParentTabId(tab, previousActiveId) : undefined;
  const logPlacement = (reason: string, warning = false) => {
    logEvent('新标签归属', tabPlacementDetail(state, tab, {
      event: sourceTabId === undefined ? event : '导航',
      wake,
      sourceTabId,
      previousActiveId,
      usedPrevious: inferredParentId !== undefined && state.tabs[tab.id!]?.parentTabId === inferredParentId,
    }), false, { reason, warning });
  };
  const existing = state.tabs[tab.id];
  let workspaceId: string | null = null;
  let parentTabId: number | null = null;
  let openedExternally = true;

  const openerId = sourceTabId ?? tab.openerTabId ?? inferredParentId;
  const candidate = openerId !== undefined ? state.tabs[openerId] : undefined;
  const opener = candidate?.windowId === tab.windowId ? candidate : undefined;
  const rawInitialUrl = tab.pendingUrl || tab.url || '';
  const isBlankNewTab =
    rawInitialUrl.startsWith('chrome://newtab') ||
    rawInitialUrl.startsWith('edge://newtab');
  const nativeWorkspace = tab.groupId !== undefined ? findWorkspaceByChromeGroup(tab.groupId) : undefined;
  const followActiveWorkspace = state.settings.newBlankTabFollowWorkspace !== false;
  let placementReason: string | undefined;
  if (nativeWorkspace && nativeWorkspace.windowId === tab.windowId) {
    workspaceId = nativeWorkspace.id;
    openedExternally = false;
    if (opener?.workspaceId === workspaceId && !isBlankNewTab) parentTabId = opener.tabId;
    else if (opener && opener.workspaceId !== workspaceId) placementReason = '优先保留原生分组';
  } else if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE) {
    // Unknown native groups are still a boundary; an old opener is no reason
    // to move their tabs into another group.
    placementReason = '原生组未匹配当前窗口工作区';
    workspaceId = null;
  } else if (existing && sourceTabId !== undefined && existing.workspaceId !== opener?.workspaceId) {
    // A delayed navigation-target event must not undo a later manual move.
    placementReason = '保留已调整的工作区';
    workspaceId = existing.workspaceId;
    parentTabId = existing.parentTabId;
    openedExternally = existing.openedExternally;
  } else if (opener && (sourceTabId !== undefined || !isBlankNewTab)) {
    workspaceId = opener.workspaceId;
    parentTabId = opener.tabId;
    openedExternally = false;
  } else if (opener && opener.workspaceId && (!isBlankNewTab || followActiveWorkspace)) {
    workspaceId = opener.workspaceId;
    openedExternally = false;
  } else if (isBlankNewTab && tab.active && followActiveWorkspace) {
    const activeWsId = lastActiveWorkspaceByWindow.get(tab.windowId) ?? null;
    const activeWorkspace = findWorkspaceById(activeWsId);
    if (activeWorkspace?.windowId === tab.windowId) {
      workspaceId = activeWsId;
      openedExternally = false;
    }
  }

  const previous = state.tabs[tab.id!];
  const node = tabFromChrome(tab, previous, workspaceId, parentTabId, openedExternally);
  if (nativeWorkspace?.id === workspaceId && nativeWorkspace?.recoveryTabs?.length && isPlaceholderUrl(node.url)) {
    node.workspaceRecoveryUnmatched = true;
  }
  state.tabs[tab.id!] = node;
  let newlyAttachedChild = false;
  let parentAncestorWasCollapsed = false;
  if (parentTabId !== null) {
    if (previous?.parentTabId !== parentTabId || previous.workspaceId !== workspaceId) {
      newlyAttachedChild = true;
      node.order = newSiblingOrder(state.tabs, node, state.settings.newChildFirst !== false);
      placementReason = state.settings.newChildFirst !== false ? '插入首个子页' : '追加到子页末尾';
      if (workspaceId === null) protectUngroupedPlacement([node.tabId]);
    }
    parentAncestorWasCollapsed = hasCollapsedAncestor(parentTabId);
    revealTabInTree(state, tab.id!);
    if (tab.active) lastActiveWorkspaceByWindow.set(tab.windowId, workspaceId);
    // A provisional root may already have been indexed before its source arrived.
    for (const ws of state.workspaces) removeTabFromRootOrder(ws, tab.id!);
  }

  let placementWarning = false;
  if (!placementReason) {
    if (parentTabId !== null) placementReason = '保留已有父级';
    else if (isBlankNewTab) placementReason = '空白新标签';
    else if (openerId !== undefined) {
      placementReason = candidate ? '来源在其他窗口' : '未找到来源页';
      placementWarning = !candidate;
    } else if (skipDedupTabs.has(tab.id!)) placementReason = '跳过来源推断';
    else if (!rawInitialUrl) placementReason = '等待地址';
    else if (!tab.active) placementReason = '后台页无来源';
    else if (!isExternalWebLink(tab)) placementReason = '非网页链接';
    else if (previousActiveId === undefined) placementReason = '没有上一页';
    else { placementReason = '上一页不可用'; placementWarning = true; }
  }
  logPlacement(placementReason, placementWarning);

  // Keep child tabs opened from inside a workspace synced into its Chrome TabGroup
  if (workspaceId && tab.groupId !== findWorkspaceById(workspaceId)?.chromeGroupId) {
    const ws = findWorkspaceById(workspaceId);
    if (ws) await groupCreatedTab(ws, tab.id!);
  }

  if ((wake || !previous || isPlaceholderUrl(previous.url)) && isTrackableUrl(node.url)) {
    const deduped = await tryDeduplicateTab(tab.id!, node.url);
    if (deduped) return;
  }

  const autoLocate = newlyAttachedChild
    ? maybeAutoLocateBackgroundChildParent(tab, parentTabId, parentAncestorWasCollapsed)
    : null;
  persistAndBroadcast();
  if (autoLocate) {
    broadcast({
      type: 'LOCATE_TAB_EFFECT',
      tabId: autoLocate.tabId,
      workspaceId: autoLocate.workspaceId,
      windowId: autoLocate.windowId,
      mode: 'gentle',
      revealed: autoLocate.revealed,
    });
  }
}

// Navigation targets supply the actual source even when the tab snapshot has
// no openerTabId yet. This event may arrive before or after tabs.onCreated.
chrome.webNavigation?.onCreatedNavigationTarget?.addListener(async (details) => {
  if (historyReplaying) return;
  await ensureInitialized();
  if (historyReplaying) return;
  const tab = await chrome.tabs.get(details.tabId).catch(() => null);
  const source = state.tabs[details.sourceTabId];
  if (!tab || tab.incognito || !source || source.tabId === tab.id || source.windowId !== tab.windowId ||
    !(await ensureWindowTracked(tab.windowId))) return;
  if (pendingChildParentMap.has(details.tabId) || skipDedupTabs.has(details.tabId) ||
    historyRestoredTabs.has(details.tabId) || state.tabs[details.tabId]?.createdFrom) return;
  if (tabCreationDepth && !state.tabs[details.tabId]) {
    deferredCreatedTabs.add(details.tabId);
    deferredNavigationSources.set(details.tabId, source.tabId);
    return;
  }
  await registerNewTab(tab, source.tabId);
});

async function onTabCreated(tab: chrome.tabs.Tab): Promise<void> {
  if (historyReplaying) return;
  // A native Duplicate command already carries the copied URL/title in the
  // creation snapshot. Its opener may instead be the active API caller.
  // Ordinary link targets start with an empty URL/title. Preserve this signal
  // before tabs.get() makes a newly loaded link look like a copy.
  const preserveNativeCopy = () => {
    if (tab.id !== undefined && tab.title && isTrackableUrl(tab.url || '') &&
      Object.values(state.tabs).some(source => source.tabId !== tab.id &&
        source.windowId === tab.windowId && source.url === tab.url && source.title === tab.title)) {
      markTabSkipDedup(tab.id);
    }
  };
  preserveNativeCopy();
  await ensureInitialized();
  preserveNativeCopy();
  if (historyReplaying) return;
  if (tab.id === undefined) return;
  if (tabCreationDepth && !state.tabs[tab.id]) {
    deferredCreatedTabs.add(tab.id);
    return;
  }
  const current = await chrome.tabs.get(tab.id).catch(() => null);
  if (!current || current.id !== tab.id) return;
  tab = { ...current, openerTabId: current.openerTabId ?? tab.openerTabId };
  if (tab.id === undefined) return;
  if (trackedWindowIds.has(tab.windowId)) {
    tabCloseFocus.created(tab);
    externalTabReturn.created(tab);
  }
  if (historyRestoredTabs.has(tab.id) && state.tabs[tab.id]) return;
  if (!(await ensureWindowTracked(tab.windowId))) return;

  const pending = pendingChildParentMap.get(tab.id);
  const creationStatus = pending ? '指定位置' : wakeAddedTabs.has(tab.id) ? '唤醒时已登记'
    : state.tabs[tab.id] ? '已有位置' : '待定位';
  logEvent('浏览器创建标签', locationOf(state, tab.id) + ' · ' + creationStatus);
  if (pending) {
    // The explicit destination also wins over a navigation source queued during tabs.create.
    deferredNavigationSources.delete(tab.id);
    pendingChildParentMap.delete(tab.id);
    if (state.tabs[tab.id]?.createdFrom || state.tabs[tab.id]?.parentTabId === pending.parentTabId) return;
    const node = tabFromChrome(tab, undefined, pending.workspaceId, pending.parentTabId, false);
    // Native indices cannot encode the saved slot under a virtual parent.
    node.order = pending.order;
    node.createdFrom = pending.createdFrom;
    state.tabs[tab.id] = node;
    if (pending.workspaceId) {
      const ws = findWorkspaceById(pending.workspaceId);
      if (ws) await groupCreatedTab(ws, tab.id);
    }
    persistAndBroadcast();
    return;
  }

  if (await tryRestoreClosedLayout(tab)) return;

  // Initialization can already have recovered this tab from tabs.query().
  if (await tryRestorePendingTab(tab)) return;
  const existingNode = state.tabs[tab.id];
  const wakeAdded = wakeAddedTabs.has(tab.id);
  const needsWakePlacement = wakeAdded && isExternalWebLink(tab) &&
    existingNode?.parentTabId === null && !existingNode.createdFrom && !skipDedupTabs.has(tab.id);
  if (existingNode && !needsWakePlacement) {
    wakeAddedTabs.delete(tab.id);
    const parentAncestorWasCollapsed = wakeAdded && existingNode.parentTabId !== null
      ? hasCollapsedAncestor(existingNode.parentTabId)
      : false;
    const autoLocate = wakeAdded
      ? maybeAutoLocateBackgroundChildParent(tab, existingNode.parentTabId, parentAncestorWasCollapsed)
      : null;
    if (autoLocate) revealTabInTree(state, tab.id);
    persistAndBroadcast();
    if (autoLocate) {
      broadcast({
        type: 'LOCATE_TAB_EFFECT',
        tabId: autoLocate.tabId,
        workspaceId: autoLocate.workspaceId,
        windowId: autoLocate.windowId,
        mode: 'gentle',
        revealed: autoLocate.revealed,
      });
    }
    return;
  }
  await registerNewTab(tab);
}
chrome.tabs.onCreated.addListener(onTabCreated);

function replaceTabId(oldId: number, newId: number): void {
  if (!state.tabs[oldId]) return;
  // An update may already have registered the new ID as a provisional root.
  for (const ws of state.workspaces) removeTabFromRootOrder(ws, newId);
  remapTabEverywhere(oldId, newId);
  tabCloseFocus.replaced(oldId, newId);
  externalTabReturn.replaced(oldId, newId);
  cancelDomTagging(oldId);
  duplicatedInheritedTags.delete(oldId);
}

chrome.tabs.onReplaced?.addListener(async (newId, oldId) => {
  pendingTabReplacements.set(oldId, newId);
  try {
    await ensureInitialized();
    replaceTabId(oldId, newId);
    const live = await chrome.tabs.get(newId).catch(() => null);
    const node = state.tabs[newId];
    if (live && node) state.tabs[newId] = tabFromChrome(live, node, node.workspaceId);
    persistAndBroadcast();
    await saveHistory();
  } finally {
    pendingTabReplacements.delete(oldId);
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (historyReplaying) return;
  await ensureInitialized();
  if (historyReplaying) return;
  if (dedupClosingTabs.has(tabId)) return;
  if (tabCreationDepth && !state.tabs[tabId]) {
    deferredCreatedTabs.add(tabId);
    return;
  }
  if (!(await ensureWindowTracked(tab.windowId))) return;

  // Group/restore events can arrive after a later regrouping has completed.
  if ('groupId' in changeInfo) {
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (!current) return;
    tab = current;
  }

  // The move owns placement until it can reconcile the destination and source tree.
  if (internalActiveTabMoves.has(tabId) && state.tabs[tabId]?.windowId !== tab.windowId) return;

  if (!historyRestoredTabs.has(tabId) && await tryRestoreClosedLayout(tab)) return;
  if (await tryRestorePendingTab(tab)) return;

  const prev = state.tabs[tabId];
  // An update can finish before the asynchronous creation listener. Apply the
  // same source and placement rules instead of installing an unrelated root.
  if (!prev) {
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (!current) return;
    if (!state.tabs[tabId]) await registerNewTab(current, undefined, '更新先到');
    if (state.tabs[tabId] && (changeInfo.status === 'complete' || changeInfo.url)) {
      await runDomTagging(tabId);
    }
    return;
  }
  const urlChanged = Boolean(changeInfo.url && changeInfo.url !== prev?.url);
  const nextUrl = tab.url || tab.pendingUrl || changeInfo.url || prev.url;

  // Ego Lite can report the group change for a navigation before the URL
  // update has finished. Capture the tree slot immediately, then let later
  // group/attachment events reuse it instead of briefly turning the parent
  // into an ungrouped root.
  if (urlChanged && !isPlaceholderUrl(prev.url) && isPlaceholderUrl(nextUrl)) {
    pendingPlaceholderNavigation.set(tabId, {
      order: prev.order,
      workspaceId: prev.workspaceId,
      parentTabId: prev.parentTabId,
      windowId: prev.windowId,
      expiresAt: Date.now() + 5000,
    });
  }
  let pendingPlaceholder = pendingPlaceholderNavigation.get(tabId);
  // A navigation can expose groupId=-1 while the old URL is still loading.
  // Keep the subtree intact for this short transition, then commit a genuine
  // ungroup only if no placeholder navigation follows.
  const hasChildren = Object.values(state.tabs).some(child => child.tabId !== tabId && child.parentTabId === tabId);
  if (!urlChanged && 'groupId' in changeInfo && hasChildren &&
      (tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE) &&
      (tab.status === 'loading' || changeInfo.status === 'loading') && prev.workspaceId !== null) {
    pendingPlaceholder = {
      order: prev.order,
      workspaceId: prev.workspaceId,
      parentTabId: prev.parentTabId,
      windowId: prev.windowId,
      expiresAt: Date.now() + 5000,
      deferUngroup: true,
    };
    pendingPlaceholderNavigation.set(tabId, pendingPlaceholder);
    setTimeout(() => {
      const pending = pendingPlaceholderNavigation.get(tabId);
      const current = state.tabs[tabId];
      if (!pending || pending !== pendingPlaceholder || !pending.deferUngroup || !current ||
          isPlaceholderUrl(current.url) || current.workspaceId !== pending.workspaceId) return;
      pendingPlaceholderNavigation.delete(tabId);
      updateNativeTabPlacement({ ...current, workspaceId: null, parentTabId: null });
      persistAndBroadcast();
    }, 5000);
  }
  const placeholderGuard = pendingPlaceholder && Date.now() <= pendingPlaceholder.expiresAt &&
    (isPlaceholderUrl(nextUrl) || pendingPlaceholder.deferUngroup) &&
    tab.windowId === pendingPlaceholder.windowId;

  // A loading placeholder can arrive before Chrome supplies the link's opener.
  // Resolve it once on navigation; later updates must respect manual tree moves.
  if (urlChanged && (!prev.url || prev.url === 'about:blank') &&
    prev.parentTabId === null && !prev.createdFrom &&
    !historyRestoredTabs.has(tabId) && !pendingChildParentMap.has(tabId) &&
    ((tab.openerTabId !== undefined && tab.openerTabId !== tabId &&
      state.tabs[tab.openerTabId]?.windowId === tab.windowId) ||
      (!prev.url && inferExternalParentTabId(tab) !== undefined))) {
    await registerNewTab(tab, undefined, '地址补齐');
    if (state.tabs[tabId]) await runDomTagging(tabId);
    return;
  }

  let workspaceId = prev?.workspaceId ?? null;
  let parentTabId = prev?.parentTabId ?? null;
  const pendingSibling = pendingSiblingPlacement.get(tabId);
  const pendingSource = pendingSibling ? state.tabs[pendingSibling.sourceId] : undefined;
  if (pendingSibling && pendingSource && tab.windowId === pendingSibling.windowId &&
      pendingSource.workspaceId === pendingSibling.workspaceId) {
    workspaceId = pendingSibling.workspaceId;
    parentTabId = pendingSibling.parentTabId;
  }

  if ('groupId' in changeInfo && !internalActiveTabMoves.has(tabId)) {
    const pendingGrouping = internalGroupingTabs.get(tabId);
    if (pendingGrouping) {
      if (pendingGrouping.workspaceId === null) {
        // Only an existing group can be inherited. A new group can report
        // its members before tabGroups.onCreated establishes the workspace.
        workspaceId = null;
        if (tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE && findWorkspaceByChromeGroup(tab.groupId)) {
          await ungroupChromeTab(tabId);
        }
      } else {
        const nativeWorkspace = tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE
          ? undefined : findWorkspaceByChromeGroup(tab.groupId);
        const ungrouped = tab.groupId === undefined || tab.groupId === TAB_GROUP_NONE;
        workspaceId = nativeWorkspace?.id ?? (ungrouped && !pendingGrouping.active ? null : pendingGrouping.workspaceId);
      }
      if (parentTabId !== null && state.tabs[parentTabId]?.workspaceId !== workspaceId) parentTabId = null;
    } else {
      const hasNativeGroup = tab.groupId !== undefined && tab.groupId !== TAB_GROUP_NONE;
      const wsFromGroup = hasNativeGroup
        ? findWorkspaceByChromeGroup(tab.groupId)?.id ?? workspaceId
        : null;
      if (wsFromGroup !== workspaceId) {
        workspaceId = wsFromGroup;
        if (parentTabId !== null && state.tabs[parentTabId]?.workspaceId !== workspaceId) {
          parentTabId = null;
        }
      }
    }
  }

  // A placeholder navigation owns its saved tree location for the whole
  // native event burst. This must run after group inference because a
  // transient groupId=-1 update is the event that previously broke the tree.
  if (placeholderGuard && pendingPlaceholder) {
    workspaceId = pendingPlaceholder.workspaceId;
    parentTabId = pendingPlaceholder.parentTabId;
  }

  const next = tabFromChrome(tab, prev, workspaceId, parentTabId);
  if (urlChanged && !isPlaceholderUrl(next.url)) {
    pendingPlaceholderNavigation.delete(tabId);
  }
  if (urlChanged) {
    const inherited = duplicatedInheritedTags.get(tabId);
    if (inherited && next.url === inherited.url) {
      next.autoTag = { ...inherited.tag };
    } else {
      duplicatedInheritedTags.delete(tabId);
      next.autoTag = isTrackableUrl(next.url)
        ? evaluateTagRules(next.url, next.title, state.settings.tagRules)
        : null;
    }
  }
  updateNativeTabPlacement(next);

  if (urlChanged && isPlaceholderUrl(prev.url) && isTrackableUrl(next.url)) {
    const deduped = await tryDeduplicateTab(tabId, next.url);
    if (deduped) return;
  }

  persistAndBroadcast();

  if (changeInfo.status === 'complete' || urlChanged) {
    await runDomTagging(tabId);
  }
});

chrome.tabs.onRemoved.addListener(async (tabId, removeInfo) => {
  if (historyReplaying) {
    await tabCloseFocus.removed(tabId, removeInfo.windowId, true);
    return;
  }
  await ensureInitialized();
  if (historyReplaying) return;
  if (trackedWindowIds.has(removeInfo.windowId)) {
    if (removeInfo.isWindowClosing) {
      const now = Date.now();
      closingTabCount = now - lastWindowClose < 3000 ? closingTabCount + 1 : 1;
      lastWindowClose = now;
    }
    const context = removeInfo.isWindowClosing ? '关闭窗口' : dedupClosingTabs.has(tabId) ? '自动去重'
      : explicitlyClosingTabs.has(tabId) ? '扩展请求' : '来源未确认';
    logEvent('浏览器关闭标签', context + ' · ' + locationOf(state, tabId));
    const followNativeCloseFocus = state.settings.closeTabReturnToPrevious === false;
    await tabCloseFocus.removed(tabId, removeInfo.windowId,
      removeInfo.isWindowClosing || dedupReturnWindows.has(removeInfo.windowId) || followNativeCloseFocus);
    if (!removeInfo.isWindowClosing && followNativeCloseFocus && !dedupReturnWindows.has(removeInfo.windowId) &&
        tabCloseFocus.activeTab(removeInfo.windowId) === undefined) {
      const [nativeActive] = await chrome.tabs.query({ windowId: removeInfo.windowId, active: true }).catch(() => []);
      if (nativeActive?.id !== undefined) {
        await tabCloseFocus.activated(nativeActive.id, removeInfo.windowId);
      }
    }
    const activeTabId = tabCloseFocus.activeTab(removeInfo.windowId);
    if (!removeInfo.isWindowClosing && activeTabId !== undefined && state.tabs[activeTabId]) {
      logEvent('关闭后焦点', locationOf(state, activeTabId));
      for (const node of Object.values(state.tabs)) {
        if (node.windowId === removeInfo.windowId) node.active = node.tabId === activeTabId;
      }
    }
  }
  externalTabReturn.removed(tabId);
  pendingPlaceholderNavigation.delete(tabId);
  cancelDomTagging(tabId);
  duplicatedInheritedTags.delete(tabId);
  const removed = state.tabs[tabId];
  if (!removed) {
    persistAndBroadcast();
    return;
  }

  if (explicitlyClosingTabs.has(tabId)) return;

  // Keep the layout intact until windows.onRemoved handles the whole window.
  if (removeInfo.isWindowClosing && trackedWindowIds.has(removeInfo.windowId)) {
    return;
  }

  const beforeClose = clone(state);
  removeTabFromTree(state.tabs, tabId, findWorkspaceById(removed.workspaceId));
  persistAndBroadcast();
  await rememberClosedLayout(beforeClose, tabId);
});

chrome.tabs.onActivated.addListener(async ({ tabId, windowId }) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (!trackedWindowIds.has(windowId)) return;
  if (!(await tabCloseFocus.activated(tabId, windowId))) return;
  externalTabReturn.activated(tabId, windowId, dedupReturnWindows.has(windowId));
  for (const node of Object.values(state.tabs)) {
    if (node.windowId === windowId) {
      node.active = node.tabId === tabId;
    }
  }
  if (state.tabs[tabId]) {
    state.tabs[tabId].lastAccessed = Date.now();
    const changedWorkspace = lastActiveWorkspaceByWindow.get(windowId) !== state.tabs[tabId].workspaceId;
    logEvent(changedWorkspace ? '切换工作区' : '窗口内激活', locationOf(state, tabId));
    lastActiveWorkspaceByWindow.set(windowId, state.tabs[tabId].workspaceId);
    // Restored background pages can mount their detail view only when shown.
    void runDomTagging(tabId, 0, true).catch(() => {});
  }
  persistAndBroadcast();
});

chrome.tabs.onMoved.addListener(async (tabId, { toIndex }) => {
  await ensureInitialized();
  if (historyReplaying || internalMovingTabs.has(tabId) || internalGroupingTabs.has(tabId)) return;
  const pendingPlaceholder = pendingPlaceholderNavigation.get(tabId);
  if (pendingPlaceholder) {
    const node = state.tabs[tabId];
    if (node && Date.now() <= pendingPlaceholder.expiresAt &&
        (isPlaceholderUrl(node.url) || pendingPlaceholder.deferUngroup) &&
        node.windowId === pendingPlaceholder.windowId &&
        node.workspaceId === pendingPlaceholder.workspaceId &&
        node.parentTabId === pendingPlaceholder.parentTabId) {
      if (node.order !== pendingPlaceholder.order) {
        node.order = pendingPlaceholder.order;
        persistAndBroadcast();
      }
      return;
    }
    pendingPlaceholderNavigation.delete(tabId);
  }
  // Ego Lite may emit more than one native move for the same navigation. Even
  // after the short marker expires, a populated new-tab parent still has no
  // meaningful native position to copy back into the tree. Keep its saved
  // order until it navigates to real content again.
  const placeholderNode = state.tabs[tabId];
  if (placeholderNode && isPlaceholderUrl(placeholderNode.url) &&
      Object.values(state.tabs).some(child => child.tabId !== tabId &&
        child.parentTabId === tabId && child.workspaceId === placeholderNode.workspaceId &&
        child.windowId === placeholderNode.windowId)) {
    pendingPlaceholderNavigation.delete(tabId);
    return;
  }
  const pendingSibling = pendingSiblingPlacement.get(tabId);
  if (pendingSibling) {
    const node = state.tabs[tabId];
    const source = state.tabs[pendingSibling.sourceId];
    if (node && source && node.workspaceId === source.workspaceId && node.windowId === source.windowId) {
      restorePendingSiblingPlacement(tabId, true);
      return;
    }
  }
  if (state.tabs[tabId]) {
    const before = locationOf(state, tabId);
    state.tabs[tabId].order = toIndex;
    logEvent('浏览器移动标签', before + ' → ' + locationOf(state, tabId));
    persistAndBroadcast();
  }
});

chrome.tabs.onAttached.addListener(async (tabId, { newWindowId }) => {
  await ensureInitialized();
  if (historyReplaying || internalActiveTabMoves.has(tabId)) return;
  externalTabReturn.moved(tabId);
  tabCloseFocus.forget(tabId);

  const isTracked = await ensureWindowTracked(newWindowId);
  const live = await chrome.tabs.get(tabId).catch(() => null);
  if (!live || live.windowId !== newWindowId || internalActiveTabMoves.has(tabId)) return;
  const node = state.tabs[tabId];
  if (!isTracked) {
    if (node) {
      removeTabFromTree(state.tabs, tabId, findWorkspaceById(node.workspaceId));
      persistAndBroadcast();
    }
    return;
  }

  const target = live.groupId === undefined ? undefined : findWorkspaceByChromeGroup(live.groupId);
  const pendingSibling = pendingSiblingPlacement.get(tabId);
  if (pendingSibling && newWindowId === pendingSibling.windowId &&
      state.tabs[pendingSibling.sourceId]?.workspaceId === pendingSibling.workspaceId) {
    if (restorePendingSiblingPlacement(tabId, true)) return;
  }
  if (target) {
    target.windowId = newWindowId;
    for (const tab of getWorkspaceTabs(target.id)) if (tab.virtual) tab.windowId = newWindowId;
  }
  const pendingPlaceholder = pendingPlaceholderNavigation.get(tabId);
  if (pendingPlaceholder && Date.now() <= pendingPlaceholder.expiresAt &&
      isPlaceholderUrl(live.url || live.pendingUrl || '') && live.windowId === pendingPlaceholder.windowId) {
    updateNativeTabPlacement({
      ...tabFromChrome(live, node, pendingPlaceholder.workspaceId, pendingPlaceholder.parentTabId, false),
      order: pendingPlaceholder.order,
    });
    persistAndBroadcast();
    return;
  }
  const parent = node?.parentTabId == null ? undefined : state.tabs[node.parentTabId];
  // A native group move can report children before other tabs in that group.
  const parentId = parent && parent.workspaceId === (target?.id ?? null) && (target || parent.windowId === newWindowId)
    ? parent.tabId : null;
  updateNativeTabPlacement({ ...tabFromChrome(live, node, target?.id ?? null, parentId), order: live.index });
  persistAndBroadcast();
});

// ==================== Chrome Windows Listeners ====================

chrome.windows.onCreated.addListener(async (win) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (!isTrackedNormalWindow(win)) return;
  registerTrackedWindow(win.id, Boolean(win.focused));
  if (trackedWindowIds.size > 1) persistAndBroadcast();
  // macOS can leave the browser running after the last window closes.
  if (trackedWindowIds.size === 1) {
    for (const node of Object.values(state.tabs)) {
      if (!node.virtual || trackedWindowIds.has(node.windowId)) continue;
      node.windowId = win.id;
      const ws = findWorkspaceById(node.workspaceId);
      if (ws) ws.windowId = win.id;
    }
    persistAndBroadcast();
    const workspaceIds = state.workspaces.filter(ws => ws.recoveryTabs?.length).map(ws => ws.id);
    if (!workspaceIds.length && !state.ungroupedRecoveryTabs?.some(tab => tab.restoreOnStartup)) return;
    startupRecovery = { workspaceIds, signature: startupRecoverySignature(), failures: 0 };
    await scheduleStartupRecovery();
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  if (!trackedWindowIds.has(windowId)) return;
  for (const id of trackedWindowIds) {
    windowFocusedMap.set(id, id === windowId);
  }
  rebuildStateWindows();
  broadcast({ type: 'STATE_UPDATED', state });
});

chrome.windows.onRemoved.addListener(async (windowId) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (!trackedWindowIds.has(windowId)) return;
  externalTabReturn.removedWindow(windowId);
  tabCloseFocus.removedWindow(windowId);
  // The source can also be closed by the user immediately after an undo.
  // Skip workspace removal only when the browser confirms the moved tabs survived.
  const operations = internalMovingSourceWindows.get(windowId);
  if (operations?.size) {
    const movingIds = new Set([...operations.values()].flat());
    const live = await chrome.tabs.query({}).catch(() => []);
    const movedAway = new Set(live.filter(tab => tab.id !== undefined && movingIds.has(tab.id) &&
      tab.windowId !== windowId).map(tab => tab.id));
    if (movedAway.size && Object.values(state.tabs).filter(tab => !tab.virtual && tab.windowId === windowId)
      .every(tab => movedAway.has(tab.tabId))) {
      trackedWindowIds.delete(windowId);
      windowOrderMap.delete(windowId);
      windowFocusedMap.delete(windowId);
      lastActiveWorkspaceByWindow.delete(windowId);
      persistAndBroadcast();
      return;
    }
  }

  const remainingWins = (await chrome.windows.getAll({ windowTypes: ['normal'] }).catch(() => []))
    .filter((w) => isTrackedNormalWindow(w) && w.id !== windowId);

  // Shutdown can emit a sequence of window removals. A virtual row has no
  // browser tab to recreate it, so keep it and its workspace on every removal.
  const closing = state.workspaces.filter(ws => ws.windowId === windowId);
  const hasVirtual = Object.values(state.tabs).some(t => t.virtual && t.windowId === windowId);
  const safetySnapshot = remainingWins.length && (closing.length || hasVirtual || state.defaultWorkspaces?.some(ws => ws.windowId === windowId))
    ? snapshotStore.capture(state, 'before-change', tr("关闭窗口前"))
    : undefined;
  const fallbackId = remainingWins.find(w => w.focused)?.id ?? remainingWins[0]?.id;
  const virtuals = detachWindowLayout(windowId, fallbackId === undefined);
  if (fallbackId !== undefined) {
    for (const node of virtuals) {
      node.windowId = fallbackId;
      const ws = findWorkspaceById(node.workspaceId);
      if (ws) ws.windowId = fallbackId;
    }
    state.workspaces = state.workspaces.filter(ws => ws.windowId !== windowId);
    if (state.defaultWorkspaces) state.defaultWorkspaces = state.defaultWorkspaces.filter(ws => ws.windowId !== windowId);
  }

  trackedWindowIds.delete(windowId);
  windowOrderMap.delete(windowId);
  windowFocusedMap.delete(windowId);
  lastActiveWorkspaceByWindow.delete(windowId);

  persistAndBroadcast(true, remainingWins.length ? '关闭窗口' : '最后窗口关闭');
  await safetySnapshot?.catch(error => {
    logEvent('关闭窗口快照', '', true, { reason: failureCode(error) });
    state.snapshotError = error instanceof Error ? error.message : String(error);
    persistAndBroadcast();
  });
});

// ==================== Chrome TabGroups Listeners ====================

chrome.tabGroups.onCreated.addListener(async (eventGroup) => {
  await ensureInitialized();
  if (historyReplaying || internalGroupCreateDepth > 0 || internalGroupOps.has(eventGroup.id)) return;
  if (!(await ensureWindowTracked(eventGroup.windowId)) || findWorkspaceByChromeGroup(eventGroup.id)) return;
  logEvent('浏览器创建标签组');
  if (state.workspaces.some(ws => ws.chromeGroupId === null && ws.recoveryTabs?.length)) {
    if (!recoveringWorkspaceTabs) await syncWithBrowser(true);
    return;
  }

  const members = await chrome.tabs.query({ groupId: eventGroup.id });
  // A title update can arrive while the native members are being queried.
  const group = await chrome.tabGroups.get(eventGroup.id).catch(() => null);
  if (!group || historyReplaying || findWorkspaceByChromeGroup(group.id) || internalGroupOps.has(group.id)) return;
  const ws = createWorkspaceObject(
    group.title || tr("未命名工作区"),
    chromeColorToWorkspaceColor(group.color),
    group.id,
    group.windowId
  );
  state.workspaces.push(ws);
  for (const tab of members) {
    if (tab.id === undefined || tab.groupId !== group.id || tab.windowId !== group.windowId ||
      internalActiveTabMoves.has(tab.id) || internalGroupingTabs.get(tab.id)?.active) continue;
    // A fresh native group supersedes a completed operation's grace period.
    internalGroupingTabs.delete(tab.id);
    const previous = state.tabs[tab.id];
    updateNativeTabPlacement(tabFromChrome(tab, previous, ws.id, null, false));
  }
  persistAndBroadcast();
});

chrome.tabGroups.onUpdated.addListener(async (group) => {
  await ensureInitialized();
  if (historyReplaying) return;
  if (internalGroupOps.has(group.id)) return;
  if (!trackedWindowIds.has(group.windowId)) return;
  if (!recoveringWorkspaceTabs && state.workspaces.some(ws => ws.chromeGroupId === null && ws.recoveryTabs?.length &&
      (ws.name === group.title || ambiguousWorkspaceGroups.has(ws.id)))) {
    await syncWithBrowser(true);
  }
  const ws = findWorkspaceByChromeGroup(group.id);
  if (!ws) return;
  logEvent('浏览器修改标签组');

  ws.windowId = group.windowId;
  if (group.title && group.title !== ws.name) {
    ws.name = group.title;
    ws.updatedAt = Date.now();
  }
  // Keep the sidebar in sync with edits made in Chrome's native group menu.
  // Several workspace colors share a Chrome color; preserve the finer choice
  // when Chrome reports the same color during a rename or collapse event.
  if (getColorSpec(ws.color).chromeColor !== group.color) {
    ws.color = chromeColorToWorkspaceColor(group.color);
    ws.updatedAt = Date.now();
  }
  persistAndBroadcast();
});

chrome.tabGroups.onRemoved.addListener(async (group) => {
  await ensureInitialized();
  if (historyReplaying) return;
  // Moving an entire native group emits removed/created for the same group ID.
  // The removal belongs to its old window; keep its workspace and tree when
  // Chrome already exposes that group in the destination window.
  const live = await chrome.tabGroups.get(group.id).catch(() => null);
  if (historyReplaying) return;
  const ws = findWorkspaceByChromeGroup(group.id);
  if (!ws) return;
  if (live) {
    ws.windowId = live.windowId;
    persistAndBroadcast();
    return;
  }
  logEvent('浏览器移除标签组');
  // Keep workspace alive even when its Chrome group disappears
  ws.chromeGroupId = null;
  persistAndBroadcast();
});

function appendWorkspace(ws: Workspace): void {
  state.panelOrder = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
  state.workspaces.push(ws);
  state.panelOrder.push({ kind: 'workspace', id: ws.id });
}

async function createWorkspaceTab(
  ws: Workspace | undefined,
  trace: ReturnType<typeof traceAction>,
  { windowId, newWorkspace, url }: { windowId?: number; newWorkspace?: boolean; url?: string }
) {
  try {
    const createProps: chrome.tabs.CreateProperties = url ? { active: false, url } : { active: true };
    if (windowId !== undefined) createProps.windowId = windowId;
    const first = !!url || state.settings.newWorkspaceTabFirst !== false;
    const workspaceId = ws?.id ?? null;
    if (!newWorkspace && windowId !== undefined) {
      // Saved tree positions can be fractional or stale after a close. Use live strip indices.
      const tabs = await chrome.tabs.query({ windowId }).catch(() => []);
      const indices = tabs.filter(tab => tab.id !== undefined && state.tabs[tab.id]?.workspaceId === workspaceId)
        .map(tab => tab.index);
      if (indices.length) createProps.index = first ? Math.min(...indices) : Math.max(...indices) + 1;
    }

    const created = await chrome.tabs.create(createProps);
    if (created.id === undefined) return trace.reject(tr("未返回新标签"));

    if (url) markTabSkipDedup(created.id);
    // Keep the workspace out of the panel and history until Chrome accepts its first tab.
    if (newWorkspace && ws) appendWorkspace(ws);
    const node = tabFromChrome(
      created,
      state.tabs[created.id],
      workspaceId,
      null,
      workspaceId === null
    );
    state.tabs[created.id] = node;
    placeNewWorkspaceTab(state.tabs, ws, node, first);

    if (ws) {
      if (!url) {
        ws.collapsed = false;
        ws.activeTab = 'tree';
      }
      ws.windowId ??= created.windowId;
      ws.updatedAt = Date.now();
      await groupCreatedTab(ws, created.id);
      if (url) await syncWorkspaceChromeTabOrder(ws);
    } else {
      if (!url) revealDefaultTree(state, node.windowId);
      // The create snapshot may precede Chrome's inherited group update.
      // Explicit ungrouped creation must also clear the browser's group.
      await ungroupChromeTab(created.id);
    }

    if (!url && created.windowId !== undefined) {
      lastActiveWorkspaceByWindow.set(created.windowId, workspaceId);
      await chrome.windows.update(created.windowId, { focused: true }).catch(() => {});
    }

    persistAndBroadcast(true);
    return { ok: true, tabId: created.id };
  } catch (error) {
    return trace.reject(failureCode(error));
  }
}

// ==================== Runtime Message Handler ====================

async function executeMessage(msg: RuntimeMessage, trace: ReturnType<typeof traceAction>, restoreSource?: Snapshot): Promise<unknown> {
  await ensureInitialized();
  if (isUngroupedDividerAction(msg)) {
    const result = await editUngroupedDividers(state, msg, () => uid('div'),
      tabId => executeMessage({
        type: 'MOVE_TAB', tabId, targetWorkspaceId: null, targetParentTabId: null, targetWindowId: msg.windowId,
      }, trace) as Promise<{ ok: boolean; error?: string }>);
    if (result.ok) persistAndBroadcast(true);
    return result;
  }

  switch (msg.type) {
    case 'UPDATE_UNGROUPED': {
      state.settings.ungroupedAppearance = { ...state.settings.ungroupedAppearance, ...msg.patch };
      persistAndBroadcast(true);
      return { ok: true };
    }
    case 'RECOVER_WORKSPACE_TABS':
      return recoverWorkspaceTabs(msg.workspaceId);
    case 'UNDO':
    case 'REDO':
      if (msg.expectedAction && history.undo.at(-1)?.actionId !== msg.expectedAction)
        return { ok: false, error: tr("已有新的操作，请从历史记录中撤销") };
      if (msg.expectedAction) {
        const entry = history.undo.at(-1)!;
        // Native new tabs can enter a freshly created group without a history entry.
        for (const change of entry.workspaces.filter(c => !c.before && c.after)) {
          const ws = findWorkspaceById(change.id);
          const original = new Set(entry.tabs.filter(t => t.after?.workspaceId === change.id).map(t => Number(t.id)));
          if (!ws || ws.todos.length || ws.stashedImages?.length || ws.dividers.length ||
              Object.values(state.tabs).some(t => t.workspaceId === change.id && !original.has(t.tabId)) ||
              (ws.chromeGroupId !== null && (await chrome.tabs.query({ groupId: ws.chromeGroupId }))
                .some(t => !original.has(t.id!)))) return { ok: false };
        }
      }
      return replayHistory(msg.type === 'UNDO' ? 'undo' : 'redo');

    case 'CREATE_WORKSPACE_WITH_TAB': {
      if (!state.tabs[msg.tabId]) return trace.reject(tr("源标签不存在"));
      const created = await executeMessage({ type: 'CREATE_WORKSPACE', windowId: msg.windowId }, trace) as { ok: boolean; workspace: Workspace };
      const moved = await executeMessage({ type: 'MOVE_TAB', tabId: msg.tabId, targetWorkspaceId: created.workspace.id, targetParentTabId: null }, trace) as { ok: boolean };
      return { ...moved, workspace: created.workspace };
    }

    case 'REPAIR_GROUPS':
      try {
        return await repairGroups(state, msg.plans, () => persistState());
      } finally {
        publishState(true);
      }

    case 'GET_STATE':
      state.snapshotError = (await chrome.storage.local.get(SNAPSHOT_STATUS_KEY))[SNAPSHOT_STATUS_KEY]?.error ?? undefined;
      await checkSedentaryTimers();
      state.recentReturnTabs = externalTabReturn.recentTargets(state.tabs);
      return { ok: true, state };

    case 'RETRY_SAVE':
      return { ok: true };

    case 'RECOVER_UNGROUPED_TABS':
      return recoverUngroupedTabs();

    case 'LIST_SNAPSHOTS':
      return { ok: true, ...await snapshotStore.list() };

    case 'RENAME_SNAPSHOT':
      await snapshotStore.rename(msg.snapshotId, msg.label);
      return { ok: true };

    case 'DELETE_SNAPSHOT':
      await snapshotStore.delete(msg.snapshotId);
      return { ok: true };

    case 'EXPORT_SNAPSHOT_BACKUP': {
      const aiTitles = typeof indexedDB !== 'undefined' ? await titleService.backup().catch(error => {
        logEvent('AI 标题导出失败', '', true, { trace: trace.id, reason: failureCode(error) });
        return null;
      }) : undefined;
      return { ok: true, data: { format: 'tabspace-full-backup', version: 1,
        exportedAt: Date.now(), current: backupData(state), history: await snapshotStore.exportRaw(),
        ...(aiTitles ? { aiTitles } : {}) }, titlesUnavailable: aiTitles === null };
    }

    case 'IMPORT_SNAPSHOT_BACKUP': {
      if (!Array.isArray(msg.snapshots) || !msg.snapshots.every(s => parseSnapshot(s))) throw new Error(tr("导入快照结构无效"));
      // Missing originals remain explicit metadata and will be reported before recovery.
      const missing = new Set(await inspectStashedImages(msg.snapshots));
      await commitImageBlobs([...collectStashedImages(msg.snapshots).values()].filter(image => !missing.has(image.id)));
      const added = await snapshotStore.merge(msg.snapshots, msg.invalid);
      const titlesUnavailable = msg.aiTitles && !await titleService.restore(msg.aiTitles).then(() => true, error => {
        logEvent('AI 标题导入失败', '', true, { trace: trace.id, reason: failureCode(error) });
        return false;
      });
      return { ok: true, added, missingImages: [...missing], titlesUnavailable };
    }

    case 'CHECK_SNAPSHOT_IMAGES': {
      const snapshot = await snapshotStore.get(msg.snapshotId);
      return { ok: true, missingImages: await inspectStashedImages(
        snapshot.data.workspaces.filter(ws => msg.workspaceIds.includes(ws.id))) };
    }

    case 'GET_SNAPSHOT':
      return { ok: true, snapshot: await snapshotStore.get(msg.snapshotId) };

    case 'CONFIGURE_SNAPSHOTS':
      await snapshotStore.configure(msg.intervalMinutes);
      await ensureSnapshotAlarm();
      return { ok: true };

    case 'CREATE_SNAPSHOT': {
      if (msg.scheduled && (await snapshotStore.list()).intervalMinutes === 0) return { ok: true, skipped: true };
      let snapshot;
      try { snapshot = await snapshotStore.capture(state, msg.scheduled ? 'scheduled' : 'manual', msg.scheduled ? tr('定时快照') : tr('手动快照')); }
      catch (error) { state.snapshotError = String(error); persistAndBroadcast(); throw error; }
      state.snapshotError = undefined;
      persistAndBroadcast();
      return { ok: true, snapshot };
    }

    case 'RESTORE_SNAPSHOT':
      return restoreSnapshotCopy(restoreSource ?? await snapshotStore.get(msg.snapshotId), msg);

    case 'RETURN_TO_RECENT_TAB': {
      const recent = externalTabReturn.recentTargets(state.tabs)[msg.windowId] ?? [];
      const targetId = msg.tabId !== undefined
        ? (recent.includes(msg.tabId) ? msg.tabId : undefined)
        : recent[0];
      if (targetId === undefined || !trackedWindowIds.has(msg.windowId)) {
        return { ok: false, error: tr("暂无可返回的标签页") };
      }
      try {
        // Recheck browser state: the target may have closed or moved since the
        // last broadcast. Never activate a tab in another window.
        const target = await chrome.tabs.get(targetId);
        if (target.windowId !== msg.windowId || target.incognito) {
          externalTabReturn.removed(targetId);
          persistAndBroadcast();
          return { ok: false, error: tr("原标签页已关闭或移到其他窗口") };
        }
        await chrome.tabs.update(targetId, { active: true });
        externalTabReturn.activated(targetId, msg.windowId);
        for (const tab of Object.values(state.tabs)) {
          if (tab.windowId === msg.windowId) tab.active = tab.tabId === targetId;
        }
        const node = state.tabs[targetId];
        const ws = node?.workspaceId ? findWorkspaceById(node.workspaceId) : undefined;
        if (ws) { ws.collapsed = false; ws.activeTab = 'tree'; }
        else if (node?.workspaceId === null) revealDefaultTree(state, node.windowId);
        persistAndBroadcast();
        if (node) broadcast({ type: 'LOCATE_TAB_EFFECT', tabId: targetId,
          workspaceId: node.workspaceId, windowId: msg.windowId });
        return { ok: true };
      } catch {
        // Keep a still-live destination retryable when activation alone fails.
        const target = await chrome.tabs.get(targetId).catch(() => undefined);
        if (!target || target.windowId !== msg.windowId) externalTabReturn.removed(targetId);
        persistAndBroadcast();
        return { ok: false, error: target ? tr("返回未完成，请重试") : tr("原标签页已关闭") };
      }
    }

    case 'CREATE_WORKSPACE': {
      const windowId = await getDefaultTargetWindowId(msg.windowId);
      const ws = createWorkspaceObject(
        msg.name || tr("工作区 {0}", state.workspaces.length + 1),
        msg.color,
        null,
        windowId
      );
      if (msg.withNewTab) {
        const result = await createWorkspaceTab(ws, trace, { windowId, newWorkspace: true });
        return result.ok ? { ...result, workspace: ws } : result;
      }
      appendWorkspace(ws);
      persistAndBroadcast(true);
      return { ok: true, workspace: ws };
    }

    case 'MOVE_WORKSPACE_TO_WINDOW': {
      const from = defaultWindow(msg.workspaceId);
      if (from !== undefined) {
        const to = msg.targetWindowId;
        if (!trackedWindowIds.has(from) || !await ensureWindowTracked(to)) return trace.reject(tr("窗口不可用"));
        if (from === to) return { ok: true };
        const members = Object.values(state.tabs).filter(t => t.workspaceId === null && t.windowId === from);
        const roots = buildWorkspaceRootRows(members).flatMap(row => row.kind === 'tab' ? [row.item] : []);
        const ids = flattenTreeTabIds(roots);
        const offset = Math.max(0, ...Object.values(state.tabs).filter(t => t.workspaceId === null &&
          t.windowId === to && t.parentTabId === null).map(t => t.order));
        if (!await moveTabsToWindow(ids, to)) return { ok: false, error: tr("浏览器未能移动工作区") };
        roots.forEach(({ node }, i) => {
          const moved = state.tabs[node.tabId];
          if (moved) moved.order = offset + i + 1;
        });
        mergeDefaultWorkspace(state, from, to);
        setUngroupedCollapsed(state, to, false);
        persistAndBroadcast(true);
        return { ok: true };
      }
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return trace.reject(tr("工作区不存在"));
      if (!(await ensureWindowTracked(msg.targetWindowId))) return trace.reject(tr("目标窗口不可用"));
      if (ws.windowId === msg.targetWindowId) return { ok: true };

      const wsTabs = getWorkspaceTabs(ws.id);
      const wsTabIds = wsTabs.map((t) => t.tabId);
      if (wsTabIds.length > 0) {
        if (!(await moveTabsToWindow(wsTabIds, msg.targetWindowId))) return { ok: false, error: tr("浏览器未能移动工作区") };
      }
      ws.chromeGroupId = null;
      ws.windowId = msg.targetWindowId;
      ws.updatedAt = Date.now();
      if (wsTabIds.length > 0) {
        await syncTabsToChromeGroup(ws, wsTabIds);
        await syncWorkspaceChromeTabOrder(ws);
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'UPDATE_WORKSPACE': {
      const ws = workspaceForEdit(state, msg.workspaceId);
      if (!ws) return trace.reject(tr("工作区不存在"));
      const error = updateWorkspace(ws, msg);
      if (error) return { ...trace.reject(error), error };
      if (defaultWindow(ws.id) !== undefined && msg.patch.collapsed !== undefined) {
        setUngroupedCollapsed(state, ws.windowId!, msg.patch.collapsed);
      }
      if (ws.chromeGroupId !== null && (msg.patch.name !== undefined || msg.patch.color !== undefined)) {
        internalGroupOps.add(ws.chromeGroupId);
        try {
          await chrome.tabGroups.update(ws.chromeGroupId, {
            title: ws.name,
            color: getColorSpec(ws.color).chromeColor,
          });
        } catch (error) {
          logEvent('更新浏览器组信息', '', true, { trace: trace.id, reason: failureCode(error) });
          ws.chromeGroupId = null;
        } finally {
          const gid = ws.chromeGroupId;
          if (gid !== null) setTimeout(() => internalGroupOps.delete(gid), 400);
        }
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'REORDER_WORKSPACE': {
      if (msg.workspaceId === msg.targetWorkspaceId) return trace.reject(tr("排序目标相同"));
      const order = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
      const fromIdx = order.findIndex((r) => r.kind === 'workspace' && r.id === msg.workspaceId);
      const targetExists = order.some((r) => r.kind === 'workspace' && r.id === msg.targetWorkspaceId);
      if (fromIdx === -1 || !targetExists) return trace.reject(tr("排序对象不存在"));
      const [moved] = order.splice(fromIdx, 1);
      const targetIdx = order.findIndex((r) => r.kind === 'workspace' && r.id === msg.targetWorkspaceId);
      if (targetIdx === -1) return trace.reject(tr("排序目标不存在"));
      const insertIdx = msg.position === 'before' ? targetIdx : targetIdx + 1;
      order.splice(insertIdx, 0, moved);
      state.panelOrder = order;
      syncWorkspaceArrayOrderFromPanelOrder();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'REORDER_PANEL_ITEM': {
      if (isSamePanelItem(msg.item, msg.target)) return trace.reject(tr("排序目标相同"));
      const order = normalizePanelOrder(state.panelOrder, state.workspaces, state.widgets);
      const fromIdx = order.findIndex((r) => isSamePanelItem(r, msg.item));
      const targetExists = order.some((r) => isSamePanelItem(r, msg.target));
      if (fromIdx === -1 || !targetExists) return trace.reject(tr("排序对象不存在"));
      const [moved] = order.splice(fromIdx, 1);
      const targetIdx = order.findIndex((r) => isSamePanelItem(r, msg.target));
      if (targetIdx === -1) return trace.reject(tr("排序目标不存在"));
      const insertIdx = msg.position === 'before' ? targetIdx : targetIdx + 1;
      order.splice(insertIdx, 0, moved);
      state.panelOrder = order;
      syncWorkspaceArrayOrderFromPanelOrder();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'CREATE_WIDGET': {
      const widget = createWidgetObject(msg.widgetType, msg.name, msg.color);
      state.widgets.unshift(widget);
      state.panelOrder.unshift({ kind: 'widget', id: widget.id });
      persistAndBroadcast(true);
      return { ok: true, widget };
    }

    case 'UPDATE_WIDGET': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget) return trace.reject(tr("小组件不存在"));
      if (typeof msg.patch.name === 'string') {
        const trimmed = msg.patch.name.trim();
        if (trimmed) widget.name = trimmed;
      }
      if (msg.patch.color) {
        widget.color = msg.patch.color;
      }
      if (msg.patch.config && widget.type === 'sedentary') {
        const prevMinutes = widget.config.intervalMinutes;
        widget.config = sanitizeSedentaryConfig({
          ...widget.config,
          ...(msg.patch.config as Partial<SedentaryConfig>),
        });
        if (
          widget.config.intervalMinutes !== prevMinutes &&
          widget.runtime.status === 'running' &&
          widget.runtime.startedAt
        ) {
          const now = Date.now();
          const newIntervalMs = getSedentaryIntervalMs(widget.config);
          const candidateDueAt = widget.runtime.startedAt + newIntervalMs;
          const nextDueAt = candidateDueAt > now ? candidateDueAt : now + newIntervalMs;
          widget.runtime.dueAt = nextDueAt;
          widget.runtime.nextReminderAt = nextDueAt;
          scheduleSedentaryAlarm(widget);
        }
      } else if (msg.patch.config && widget.type === 'quickLinks') {
        widget.config = sanitizeQuickLinksConfig({
          ...widget.config,
          ...(msg.patch.config as Partial<QuickLinksConfig>),
        });
      }
      widget.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true, widget };
    }

    case 'DELETE_WIDGET': {
      const idx = state.widgets.findIndex((w) => w.id === msg.widgetId);
      if (idx === -1) return trace.reject(tr("小组件不存在"));
      chrome.alarms.clear(sedentaryAlarmName(msg.widgetId)).catch(() => {});
      chrome.notifications.clear(sedentaryNotificationId(msg.widgetId));
      state.widgets.splice(idx, 1);
      state.panelOrder = state.panelOrder.filter(
        (ref) => !(ref.kind === 'widget' && ref.id === msg.widgetId)
      );
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'QUICK_LINK_ADD': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return trace.reject(tr("收藏组件不可用"));
      const normalizedUrl = normalizeQuickLinkUrl(msg.link.url);
      if (!normalizedUrl) return { ok: false, error: 'invalid_url' };

      const targetKey = getCanonicalUrlKey(normalizedUrl, true);
      const exists = widget.links.some(
        (item) => getCanonicalUrlKey(item.url, true) === targetKey
      );
      if (exists) {
        return { ok: false, duplicate: true };
      }

      const now = Date.now();
      const newItem: QuickLinkItem = {
        id: uid('ql'),
        title: deriveQuickLinkTitle(normalizedUrl, msg.link.title),
        url: normalizedUrl,
        favIconUrl: msg.link.favIconUrl?.trim() || undefined,
        customIcon: msg.link.customIcon?.trim() || undefined,
        createdAt: now,
      };
      widget.links.push(newItem);
      widget.updatedAt = now;
      persistAndBroadcast(true);
      return { ok: true, link: newItem };
    }

    case 'QUICK_LINK_UPDATE': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return trace.reject(tr("收藏组件不可用"));
      const item = widget.links.find((l) => l.id === msg.linkId);
      if (!item) return trace.reject(tr("收藏不存在"));

      let nextUrl = item.url;
      if (typeof msg.patch.url === 'string') {
        const normalizedUrl = normalizeQuickLinkUrl(msg.patch.url);
        if (!normalizedUrl) return { ok: false, error: 'invalid_url' };
        const targetKey = getCanonicalUrlKey(normalizedUrl, true);
        const dup = widget.links.some(
          (other) => other.id !== item.id && getCanonicalUrlKey(other.url, true) === targetKey
        );
        if (dup) return { ok: false, duplicate: true };
        nextUrl = normalizedUrl;
      }

      item.url = nextUrl;
      if (typeof msg.patch.title === 'string') {
        item.title = deriveQuickLinkTitle(nextUrl, msg.patch.title);
      }
      if ('favIconUrl' in msg.patch) {
        item.favIconUrl = msg.patch.favIconUrl?.trim() || undefined;
      }
      if ('customIcon' in msg.patch) {
        item.customIcon = msg.patch.customIcon?.trim() || undefined;
      }
      widget.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true, link: item };
    }

    case 'QUICK_LINK_DELETE': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return trace.reject(tr("收藏组件不可用"));
      const idx = widget.links.findIndex((l) => l.id === msg.linkId);
      if (idx === -1) return trace.reject(tr("收藏不存在"));
      widget.links.splice(idx, 1);
      widget.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'QUICK_LINK_REORDER': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return trace.reject(tr("收藏组件不可用"));
      if (msg.linkId === msg.targetLinkId) return { ok: true };
      const srcIdx = widget.links.findIndex((l) => l.id === msg.linkId);
      if (srcIdx === -1) return trace.reject(tr("收藏不存在"));
      const [moved] = widget.links.splice(srcIdx, 1);
      const targetIdx = widget.links.findIndex((l) => l.id === msg.targetLinkId);
      if (targetIdx === -1) {
        widget.links.splice(srcIdx, 0, moved);
        return trace.reject(tr("排序目标不存在"));
      }
      const insertIdx = msg.position === 'before' ? targetIdx : targetIdx + 1;
      widget.links.splice(insertIdx, 0, moved);
      widget.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'QUICK_LINK_IMPORT': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'quickLinks') return { ok: false, added: 0, skipped: 0 };
      const existingKeys = new Set(
        widget.links.map((item) => getCanonicalUrlKey(item.url, true))
      );
      const now = Date.now();
      let added = 0;
      let skipped = 0;

      for (const raw of msg.links) {
        if (!raw || typeof raw.url !== 'string') {
          skipped++;
          continue;
        }
        const normalizedUrl = normalizeQuickLinkUrl(raw.url);
        if (!normalizedUrl) {
          skipped++;
          continue;
        }
        const key = getCanonicalUrlKey(normalizedUrl, true);
        if (existingKeys.has(key)) {
          skipped++;
          continue;
        }
        existingKeys.add(key);
        widget.links.push({
          id: uid('ql'),
          title: deriveQuickLinkTitle(normalizedUrl, raw.title),
          url: normalizedUrl,
          favIconUrl: raw.favIconUrl?.trim() || undefined,
          customIcon: raw.customIcon?.trim() || undefined,
          createdAt: now,
        });
        added++;
      }

      if (added > 0) {
        widget.updatedAt = now;
        persistAndBroadcast(true);
      }
      return { ok: true, added, skipped };
    }

    case 'OPEN_QUICK_LINK': {
      const normalizedUrl = normalizeQuickLinkUrl(msg.url);
      if (!normalizedUrl) return trace.reject(tr("收藏地址无效"));
      await chrome.tabs.create({
        url: normalizedUrl,
        active: msg.active !== false,
      });
      return { ok: true };
    }

    case 'SEDENTARY_ACTION': {
      const widget = findWidgetById(msg.widgetId);
      if (!widget || widget.type !== 'sedentary') return trace.reject(tr("久坐组件不可用"));
      const result = applySedentaryAction(widget, msg.action, Date.now());
      persistAndBroadcast(true);
      return { ok: true, widget, counted: result.counted };
    }

    case 'SET_UNGROUPED_COLLAPSED': {
      if (!trackedWindowIds.has(msg.windowId)) return trace.reject(tr("目标窗口不可用"));
      setUngroupedCollapsed(state, msg.windowId, msg.collapsed);
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'SET_ALL_WORKSPACES_COLLAPSED': {
      setAllWorkspacesCollapsed(state, msg.collapsed, msg.windowId);
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'DELETE_WORKSPACE': {
      const idx = state.workspaces.findIndex((w) => w.id === msg.workspaceId);
      if (idx === -1) return trace.reject(tr("工作区不存在"));
      const ws = state.workspaces[idx];
      const wsTabs = getWorkspaceTabs(ws.id);
      const ids = wsTabs.map(tab => tab.tabId);
      if (msg.closeTabs) {
        const closed = await closeBrowserTabs(ids);
        if (closed.length !== ids.length) {
          for (const id of closed) removeTabFromTree(state.tabs, id, ws);
          persistAndBroadcast(true);
          return { ok: false, error: tr("部分标签页未关闭，工作区仍保留") };
        }
        for (const id of closed) delete state.tabs[id];
      } else {
        const real = ids.filter(id => !state.tabs[id]?.virtual);
        const finishMove = beginInternalTabMove(real);
        try {
          if (real.length) await chrome.tabs.ungroup(real);
          protectUngroupedPlacement(real);
        } catch (error) {
          return trace.reject(failureCode(error));
        } finally {
          finishMove();
        }
        for (const id of ids) {
          const tab = state.tabs[id];
          if (!tab) continue;
          tab.workspaceId = null;
          if (tab.parentTabId !== null && !tab.virtual && !state.tabs[tab.parentTabId]?.virtual) tab.parentTabId = null;
          tab.openedExternally = !tab.virtual;
        }
      }
      state.workspaces = state.workspaces.filter((w) => w.id !== msg.workspaceId);
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'ADD_STASH_IMAGES':
    case 'DELETE_STASH_IMAGE': {
      const drop = msg.type === 'ADD_STASH_IMAGES' ? msg.drop : undefined;
      const created = drop?.create ? createWorkspaceObject(drop.create, undefined, null, drop.windowId) : undefined;
      if (drop && !created && msg.workspaceId !== ungroupedKey(drop.windowId)) {
        const ws = findWorkspaceById(msg.workspaceId);
        if (!ws || (ws.windowId !== null && ws.windowId !== drop.windowId)) return { ok: false };
      }
      if (created) appendWorkspace(created);
      const result = await updateImageStash(state, created ? { ...msg, workspaceId: created.id } : msg, () => writeState('暂存图片', trace.id));
      if (created && !result.ok) {
        state.workspaces = state.workspaces.filter(ws => ws.id !== created.id);
        state.panelOrder = state.panelOrder.filter(ref => ref.id !== created.id);
      }
      if (result.ok) persistAndBroadcast(true);
      return result;
    }

    case 'ADD_TODO': {
      const ws = workspaceForEdit(state, msg.workspaceId);
      if (!ws || !msg.title.trim()) return trace.reject(!ws ? tr("工作区不存在") : tr("待办为空"));
      const todoId = uid('todo');
      const now = Date.now();
      ws.todosEnabled = true;
      ws.todos.push({
        id: todoId,
        title: msg.title.trim(),
        completed: false,
        dueAt: msg.dueAt,
        isCountdown: msg.isCountdown,
        notified: false,
        createdAt: now,
      });
      if (msg.isCountdown && msg.dueAt && msg.dueAt > now) {
        chrome.alarms.create(todoAlarmName(todoId), { when: msg.dueAt }).catch(() => {});
      }
      ws.updatedAt = now;
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'UPDATE_TODO': {
      const ws = workspaceForEdit(state, msg.workspaceId);
      const todo = ws?.todos.find((t) => t.id === msg.todoId);
      if (!ws || !todo) return trace.reject(tr("待办或工作区不存在"));
      const { dueAt, ...restPatch } = msg.patch;
      Object.assign(todo, restPatch);
      if (dueAt === null) {
        delete todo.dueAt;
        todo.isCountdown = false;
        todo.notified = false;
      } else if (dueAt !== undefined) {
        if (dueAt !== todo.dueAt) {
          todo.notified = false;
        }
        todo.dueAt = dueAt;
      }
      if (todo.completed || !todo.dueAt || !todo.isCountdown) {
        chrome.alarms.clear(todoAlarmName(todo.id)).catch(() => {});
      } else if (todo.dueAt > Date.now()) {
        chrome.alarms.create(todoAlarmName(todo.id), { when: todo.dueAt }).catch(() => {});
      }
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'DELETE_TODO': {
      const ws = workspaceForEdit(state, msg.workspaceId);
      if (!ws) return trace.reject(tr("工作区不存在"));
      ws.todos = ws.todos.filter((t) => t.id !== msg.todoId);
      chrome.alarms.clear(todoAlarmName(msg.todoId)).catch(() => {});
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'CREATE_VIRTUAL_TAB': {
      const target = msg.workspaceId === null ? msg.windowId : findWorkspaceById(msg.workspaceId)?.windowId;
      if (target == null || !trackedWindowIds.has(target)) return trace.reject(tr("目标窗口不可用"));
      try {
        const node = createVirtualTab(state, msg);
        persistAndBroadcast(true);
        if (msg.placement.mode === 'wrap' && !msg.title.trim()) {
          scheduleAutoNameVirtualTab(node.tabId);
        }
        return { ok: true, tabId: node.tabId };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : tr("创建失败") };
      }
    }

    case 'AI_NAME_VIRTUAL_TAB': {
      const node = state.tabs[msg.tabId];
      if (!node || !node.virtual) return trace.reject(tr("虚拟标签页不存在"));
      try {
        const res = await generateVirtualTabName(state, msg.tabId);
        if (!res.ok) return res;
        const latest = state.tabs[msg.tabId];
        if (!latest || !latest.virtual) return trace.reject(tr("虚拟标签页已不存在"));
        if (msg.auto && latest.title.trim()) return { ok: true, changed: false, title: latest.title };
        latest.title = res.title;
        if (!latest.tagEmoji && res.emoji) latest.tagEmoji = res.emoji;
        persistAndBroadcast(true);
        return { ok: true, title: latest.title, emoji: latest.tagEmoji };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : tr("AI 命名失败") };
      }
    }
    case 'RENAME_VIRTUAL_TAB': {
      const node = state.tabs[msg.tabId];
      if (!node?.virtual || typeof msg.title !== 'string') return trace.reject(tr("虚拟标签页或名称无效"));
      node.title = msg.title.trim().slice(0, 150);
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'ACTIVATE_TAB': {
      const node = state.tabs[msg.tabId];
      if (msg.expectedWindowId !== undefined && (node?.virtual || node?.windowId !== msg.expectedWindowId ||
          (await chrome.tabs.get(msg.tabId)).windowId !== msg.expectedWindowId)) return { ok: false };
      if (!node) return trace.reject(tr("标签不存在"));
      if (node.virtual) return executeMessage({ type: 'TOGGLE_TAB_COLLAPSE', tabId: msg.tabId }, trace);
      if (msg.reveal) {
        // Activate first so a closed destination never pulls another window forward.
        const active = await chrome.tabs.update(msg.tabId, { active: true });
        if (!active?.active) return trace.reject(tr("标签页未激活"));
        await chrome.windows.update(active.windowId, { focused: true });
        return executeMessage({ type: 'LOCATE_ACTIVE_TAB', windowId: active.windowId, returnedTabId: msg.tabId }, trace);
      }
      await chrome.windows.update(node.windowId, { focused: true }).catch(error =>
        trace.warn('聚焦窗口失败 · ' + failureCode(error)));
      await chrome.tabs.update(msg.tabId, { active: true }).catch(error =>
        trace.warn('激活失败 · ' + failureCode(error)));
      return { ok: true };
    }

    case 'SET_TABS_MUTED': {
      if (!Array.isArray(msg.tabIds) || typeof msg.muted !== 'boolean') return trace.reject(tr("静音参数无效"));
      const results = await Promise.allSettled([...new Set(msg.tabIds)].map(async tabId => {
        if (!state.tabs[tabId] || state.tabs[tabId].virtual) throw new Error(tr("标签页不可用"));
        // Recheck live status to preserve tabs muted manually since rendering.
        let tab = await chrome.tabs.get(tabId);
        const owned = tab.mutedInfo?.muted && tab.mutedInfo.extensionId === chrome.runtime.id;
        const shouldUpdate = msg.muted ? tab.audible && !tab.mutedInfo?.muted : owned;
        if (shouldUpdate) {
          tab = await chrome.tabs.update(tabId, { muted: msg.muted }) ?? await chrome.tabs.get(tabId);
        }
        const node = state.tabs[tabId];
        if (node) {
          node.audible = Boolean(tab.audible);
          node.muted = Boolean(tab.mutedInfo?.muted);
          node.mutedByExtension = Boolean(tab.mutedInfo?.muted && tab.mutedInfo.extensionId === chrome.runtime.id);
        }
        return Boolean(shouldUpdate);
      }));
      persistAndBroadcast();
      const failedCount = results.filter(result => result.status === 'rejected').length;
      const updatedCount = results.filter(result => result.status === 'fulfilled' && result.value).length;
      return { ok: failedCount === 0, updatedCount, failedCount };
    }

    case 'CREATE_WORKSPACE_TAB': {
      if (msg.collect) {
        const { url, create } = msg.collect;
        const win = msg.windowId;
        if (!win || !/^https?:\/\//i.test(url)) return { ok: false };
        const ws = create ? createWorkspaceObject(create, undefined, null, win)
          : msg.workspaceId ? findWorkspaceById(msg.workspaceId) : undefined;
        if ((msg.workspaceId && !ws) || (ws && ws.windowId !== null && ws.windowId !== win)) return { ok: false };
        const key = (value: string) => getCanonicalUrlKey(value, state.settings.dedupNormalizeUrl);
        const wanted = key(url);
        if (!create && Object.values(state.tabs).some(t => !t.virtual && t.windowId === win &&
          t.workspaceId === msg.workspaceId && key(t.url) === wanted)) return { ok: false, duplicate: true };
        const result = await createWorkspaceTab(ws, trace, { windowId: win, url, newWorkspace: !!create });
        return { ...result, workspace: ws };
      }
      const ws = msg.workspaceId ? findWorkspaceById(msg.workspaceId) : undefined;
      if (msg.workspaceId && !ws) return trace.reject(tr("工作区不存在"));

      let targetWindowId: number | undefined;

      if (ws) {
        if (ws.windowId !== null && trackedWindowIds.has(ws.windowId)) {
          targetWindowId = ws.windowId;
        }
        targetWindowId ??= getWorkspaceTabs(ws.id).find(t => !t.virtual)?.windowId;
      }

      if (targetWindowId === undefined) {
        targetWindowId = await getDefaultTargetWindowId(msg.windowId);
      }

      return createWorkspaceTab(ws, trace, { windowId: targetWindowId });
    }

    case 'REPLACE_WITH_NEW_TAB':
    case 'CREATE_SIBLING_TAB':
    case 'CREATE_CHILD_TAB': {
      const replace = msg.type === 'REPLACE_WITH_NEW_TAB';
      const sibling = msg.type === 'CREATE_SIBLING_TAB';
      const source = state.tabs[replace ? msg.tabId : sibling ? msg.sourceTabId : msg.parentTabId];
      if (!source) return trace.reject(tr("源标签不存在"));
      if (replace && !source.virtual) return trace.reject(tr("仅可替换虚拟标签页"));
      const parentTabId = sibling || replace ? source.parentTabId : source.tabId;
      const first = replace || (!sibling && state.settings.newChildFirst !== false);
      if (source.virtual && !replace) {
        const entry = msg.type === 'CREATE_CHILD_TAB' && msg.virtualEntry;
        trace.detail = sibling ? '虚拟标签同级' :
          [entry === 'row' ? '虚拟行加号' : entry === 'menu' ? '虚拟菜单加号' : '虚拟子页', first ? '首位' : '末尾'].join(' · ');
      }
      try {
        const browserTabs = await chrome.tabs.query({ windowId: source.windowId });
        let index: number | undefined;
        if (sibling) {
          const last = state.settings.newSiblingAfterCurrent === false
            ? lastSiblingIndex(source, browserTabs)
            : branchEndIndex(source, browserTabs);
          if (last !== undefined) index = last + 1;
        } else if (first && !source.virtual) {
          const parent = browserTabs.find(tab => tab.id === source.tabId);
          if (parent) index = parent.index + 1;
        } else {
          // A virtual parent has no browser tab. Its first real descendant marks the front.
          const subtree = new Set(collectSubtreeIds(state.tabs, source.tabId));
          const indexes = browserTabs.filter(t => t.id !== undefined && subtree.has(t.id)).map(t => t.index);
          if (indexes.length) index = first ? Math.min(...indexes) : Math.max(...indexes) + 1;
        }
        const created = await chrome.tabs.create({ windowId: source.windowId, index, active: true });
        if (created.id === undefined) return trace.reject(tr("未返回新标签"));
        const fresh = tabFromChrome(created, state.tabs[created.id], source.workspaceId, parentTabId, false);
        const node = replace ? replaceTreeSlot(state, source, fresh) : fresh;
        node.createdFrom = sibling ? { tabId: source.tabId, title: source.title || source.url || tr("新标签页") } : undefined;
        state.tabs[created.id] = node;
        if (sibling) {
          placeNewSibling(state, node, source.tabId);
          guardSiblingPlacement(node.tabId, source.tabId);
        }
        else if (!replace) {
          node.order = newSiblingOrder(state.tabs, node, first);
          revealTabInTree(state, created.id);
        }
        // A delayed onCreated must restore the same parent and order as the original request.
        pendingChildParentMap.set(created.id, {
          workspaceId: node.workspaceId, parentTabId, createdFrom: node.createdFrom, order: node.order,
        });
        setTimeout(() => pendingChildParentMap.delete(created.id!), 5000);
        if (source.workspaceId) {
          const ws = findWorkspaceById(source.workspaceId);
          if (ws) {
            ws.collapsed = false;
            ws.activeTab = 'tree';
            await groupCreatedTab(ws, created.id);
          }
        } else {
          // A late inherited group would detach the new tab from its ungrouped parent.
          await ungroupChromeTab(created.id);
        }
        persistAndBroadcast(true);
        return { ok: true, tabId: created.id };
      } catch (error) {
        return trace.reject(failureCode(error));
      }
    }

    case 'DUPLICATE_TAB': {
      if (state.tabs[msg.tabId]?.virtual) return trace.reject(tr("虚拟标签页无法复制网页"));
      const source = state.tabs[msg.tabId];
      if (!source) return trace.reject(tr("源标签不存在"));

      try {
        const duplicated = await chrome.tabs.duplicate(msg.tabId);
        if (!duplicated || duplicated.id === undefined) return trace.reject(tr("未返回副本"));

        markTabSkipDedup(duplicated.id);
        const node = tabFromChrome(
          duplicated,
          state.tabs[duplicated.id],
          source.workspaceId,
          source.parentTabId,
          false
        );
        applyDuplicatedTagInheritance(
          duplicated.id,
          node,
          source.url,
          source.manualTag,
          source.autoTag,
          source.tagEmoji ?? null
        );
        state.tabs[duplicated.id] = node;

        placeNewSibling(state, node, source.tabId);
        guardSiblingPlacement(node.tabId, source.tabId);

        if (source.workspaceId) {
          const ws = findWorkspaceById(source.workspaceId);
          if (ws) {
            if (duplicated.groupId !== ws.chromeGroupId) {
              await groupCreatedTab(ws, duplicated.id);
            }
          }
        } else {
          await ungroupChromeTab(duplicated.id);
        }
        if (state.settings.newSiblingAfterCurrent === false) await appendNativeCopy(node, trace);

        persistAndBroadcast(true);
        return { ok: true, tabId: duplicated.id };
      } catch (error) {
        return trace.reject(failureCode(error));
      }
    }

    case 'REPLACE_WITH_VIRTUAL_TAB':
    case 'CLOSE_TABS':
    case 'CLOSE_TAB': {
      if (msg.type === 'CLOSE_TABS' && !Array.isArray(msg.tabIds)) return trace.reject(tr("所选标签无效"));
      const source = state.tabs[msg.type === 'CLOSE_TABS' ? msg.tabIds[0] : msg.tabId];
      if (!source) return trace.reject(tr("标签不存在"));
      const { windowId } = source;
      if (msg.type === 'REPLACE_WITH_VIRTUAL_TAB') {
        if (source.virtual || typeof msg.title !== 'string') return trace.reject(tr("替换目标或标题无效"));
        const live = await chrome.tabs.query({ windowId });
        if (!live.some(tab => tab.id === msg.tabId)) return trace.reject(tr("标签已关闭或移出窗口"));
        if (live.length === 1) return { ok: false, error: tr("替换会关闭整个窗口，请先在此窗口新建一个标签页。") };
      }
      const includeSubtree = msg.type === 'CLOSE_TAB' && msg.includeSubtree;
      const ids = msg.type === 'CLOSE_TABS' ? [...new Set(msg.tabIds)]
        : includeSubtree ? collectSubtreeIds(state.tabs, msg.tabId) : [msg.tabId];
      if (msg.type === 'CLOSE_TABS') {
        if (ids.length < 2 || !ids.every(Number.isSafeInteger)) return trace.reject(tr("请选择至少两个标签页"));
        const groupId = findWorkspaceById(msg.workspaceId)?.chromeGroupId ?? TAB_GROUP_NONE;
        const live = new Map((await chrome.tabs.query({ windowId })).map(tab => [tab.id, tab]));
        if (ids.some(id => {
          const node = state.tabs[id];
          return !node || node.windowId !== msg.windowId || node.workspaceId !== msg.workspaceId ||
            (!node.virtual && live.get(id)?.groupId !== groupId);
        })) {
          const error = tr("所选标签页已关闭或移动，请重新选择");
          return { ...trace.reject(error), closedCount: 0, error };
        }
      }
      const nativeIds = ids.filter(id => !state.tabs[id]?.virtual);
      const displacedId = nativeIds.length && state.settings.closeTabReturnToPrevious !== false
        ? await tabCloseFocus.activatePreviousBeforeRemoval(windowId, nativeIds)
        : undefined;
      const closedIds = await closeBrowserTabs(ids);
      const partial = closedIds.length !== ids.length;
      if (partial && displacedId !== undefined && !closedIds.includes(displacedId)) {
        await chrome.tabs.update(displacedId, { active: true }).catch(() => {});
      }
      if (msg.type === 'REPLACE_WITH_VIRTUAL_TAB') {
        if (partial) return { ok: false, error: tr("浏览器未关闭原网页，已保留原标签页。") };
        const node = replaceWithVirtualTab(state, state.tabs[msg.tabId] ?? source, msg.title);
        persistAndBroadcast(true);
        return { ok: true, tabId: node.tabId };
      }
      for (const id of closedIds) {
        const removed = state.tabs[id];
        if (!removed) continue;
        const beforeClose = removed.virtual ? undefined : clone(state);
        removeTabFromTree(state.tabs, id, findWorkspaceById(removed.workspaceId), !includeSubtree || partial);
        if (beforeClose) await rememberClosedLayout(beforeClose, id);
      }
      persistAndBroadcast(true);
      if (msg.type === 'CLOSE_TABS') {
        const closedCount = closedIds.length;
        return partial
          ? { ...trace.reject(tr("浏览器未能关闭全部标签页")), closedCount,
              error: tr("已删除 {0} 项，剩余 {1} 项未删除，可重新选择后重试", closedCount, ids.length - closedCount) }
          : { ok: true, closedCount };
      }
      return partial ? { ok: false, error: tr("部分标签页未关闭，仍保留在原位置") } : { ok: true };
    }

    case 'TOGGLE_TAB_COLLAPSE': {
      const node = state.tabs[msg.tabId];
      if (!node) return trace.reject(tr("标签不存在"));
      node.collapsed = !node.collapsed;
      setTabExpansionOrder(state, node);
      persistAndBroadcast();
      return { ok: true };
    }

    case 'SET_TREE_COLOR': {
      if (!setTreeColor(state.tabs, msg.tabId, msg.color)) return trace.reject(tr("标签树已变化或颜色无效"));
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'SET_TAB_TAG': {
      const node = state.tabs[msg.tabId];
      if (!node) return trace.reject(tr("标签不存在"));
      duplicatedInheritedTags.delete(msg.tabId);
      node.manualTag = msg.tag;
      if (!node.manualTag && isTrackableUrl(node.url)) {
        node.autoTag = evaluateTagRules(node.url, node.title, state.settings.tagRules);
        if (!node.discarded) void runDomTagging(node.tabId).catch(() => {});
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'SET_TAB_EMOJI': {
      const node = state.tabs[msg.tabId];
      if (!node) return trace.reject(tr("标签不存在"));
      const emoji = msg.emoji === null ? null : normalizeTagEmojiId(msg.emoji);
      if (msg.emoji !== null && !emoji) return trace.reject(tr("表情无效"));
      node.tagEmoji = emoji;
      if (emoji) {
        state.recentTagEmojis = pushRecentTagEmoji(state.recentTagEmojis, emoji);
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'MOVE_TAB_TO_NEW_WINDOW': {
      if (state.settings.dragTabToNewWindow === false) return trace.reject(tr("已关闭拖出拆分为新窗口"));
      const source = state.tabs[msg.tabId];
      if (source?.virtual) return trace.reject(tr("虚拟标签页请拖到工作区或窗口标题"));
      if (!source || !msg.bounds) return trace.reject(!source ? tr("源标签不存在") : tr("窗口参数缺失"));
      const { left, top, width, height } = msg.bounds;
      const current = await chrome.tabs.get(msg.tabId).catch(() => null);
      if (!current || current.incognito || current.windowId !== source.windowId) return trace.reject(tr("源标签不可用或已移窗"));

      const finishMove = beginInternalTabMove([msg.tabId], true);
      try {
        const displacedId = current.active && state.settings.closeTabReturnToPrevious !== false
          ? await tabCloseFocus.activatePreviousBeforeRemoval(current.windowId, [msg.tabId])
          : undefined;
        const options = { tabId: msg.tabId, type: 'normal' as const, focused: true };
        // Start at the drop point when we have screen-clamped bounds. Other displays may reject them.
        const opened = await (width && height
          ? chrome.windows.create({ ...options, left, top, width, height }).catch(() => chrome.windows.create(options))
          : chrome.windows.create(options)
        ).catch(() => undefined);
        if (!isTrackedNormalWindow(opened)) {
          if (displacedId !== undefined) {
            await chrome.tabs.update(displacedId, { active: true }).catch(() => {});
          }
          return trace.reject(tr("新窗口创建失败"));
        }

        const [live, sourceWindow] = await Promise.all([
          chrome.tabs.get(msg.tabId).catch(() => null),
          chrome.windows.get(source.windowId).catch(() => null),
        ]);
        if (!live || live.windowId !== opened.id) return trace.reject(tr("标签未进入新窗口"));
        registerTrackedWindow(opened.id, Boolean(opened.focused));
        updateNativeTabPlacement({
          ...tabFromChrome(live, state.tabs[msg.tabId] ?? source, null, null),
          order: live.index,
        });
        if (!sourceWindow) {
          // Chrome closes a window when its last tab leaves. Keep its empty workspaces accessible.
          for (const workspace of state.workspaces) {
            if (workspace.windowId === source.windowId) workspace.windowId = null;
          }
        }
        externalTabReturn.moved(msg.tabId);
        tabCloseFocus.forget(msg.tabId);
        tabCloseFocus.created(live);
        if (live.active) lastActiveWorkspaceByWindow.set(opened.id, null);
        persistAndBroadcast(true);
        // Some versions of Chrome ignore initial sizing when moving an existing tab.
        if (opened.left !== left || opened.top !== top || opened.width !== width || opened.height !== height) {
          await chrome.windows.update(opened.id, { left, top, width, height }).catch(() => {});
        }
        return { ok: true };
      } finally {
        finishMove();
      }
    }

    case 'MOVE_TAB': {
      let node = state.tabs[msg.tabId];
      if (!node) return trace.reject(tr("源标签不存在"));

      if (
        msg.targetParentTabId !== null &&
        (msg.targetParentTabId === msg.tabId ||
          isDescendant(state.tabs, msg.targetParentTabId, msg.tabId))
      ) {
        return trace.reject(tr("不能移动到自身或子级"));
      }

      if (
        msg.referenceTabId !== undefined &&
        (msg.referenceTabId === msg.tabId ||
          isDescendant(state.tabs, msg.referenceTabId, msg.tabId))
      ) {
        return trace.reject(tr("参照标签是自身或子级"));
      }

      if (msg.quickMove) {
        const live = await chrome.tabs.query({ windowId: msg.targetWindowId });
        const moving = msg.quickMove.single ? [node.tabId] : collectSubtreeIds(state.tabs, node.tabId);
        if (live.some(t => t.pinned && moving.includes(t.id!))) return { ok: false, pinned: true };
        if (!live.some(t => t.id === node.tabId) || node !== state.tabs[msg.tabId] ||
            node.workspaceId !== msg.quickMove.from || node.windowId !== msg.targetWindowId ||
            msg.targetParentTabId !== null) return { ok: false };
        if (msg.quickMove.create) {
          const created = createWorkspaceObject(msg.quickMove.create, undefined, null, node.windowId);
          appendWorkspace(created);
          msg.targetWorkspaceId = created.id;
        }
      }
      const prevWorkspaceId = node.workspaceId;
      const prevParentTabId = node.parentTabId;
      const targetWs = msg.targetWorkspaceId ? findWorkspaceById(msg.targetWorkspaceId) : undefined;
      if (msg.targetWorkspaceId && !targetWs) return trace.reject(tr("目标工作区不存在"));
      const targetWindowId =
        targetWs?.windowId ?? msg.targetWindowId ?? node.windowId;
      if (msg.quickMove && (msg.quickMove.from !== prevWorkspaceId || prevWorkspaceId === msg.targetWorkspaceId ||
          node.windowId !== msg.targetWindowId || targetWindowId !== node.windowId || msg.targetParentTabId !== null)) {
        return trace.reject(tr("标签位置已变化，请重新选择"));
      }
      const parent = msg.targetParentTabId === null ? undefined : state.tabs[msg.targetParentTabId];
      if (msg.targetParentTabId !== null && (!parent || parent.workspaceId !== msg.targetWorkspaceId ||
        parent.windowId !== targetWindowId)) return trace.reject(tr("目标父级已变化"));
      const reference = msg.referenceTabId === undefined ? undefined : state.tabs[msg.referenceTabId];
      if (msg.referenceTabId !== undefined && (!reference || reference.workspaceId !== msg.targetWorkspaceId ||
        reference.windowId !== targetWindowId || reference.parentTabId !== msg.targetParentTabId)) return trace.reject(tr("参照标签已变化"));
      if (msg.reviewPlacement) {
        if (!node.reviewReason || node.workspaceId !== msg.targetWorkspaceId || node.windowId !== targetWindowId)
          return trace.reject(tr("标签位置已变化，请重新选择"));
        const tabs = Object.values(state.tabs).filter(t => t.workspaceId === node.workspaceId && t.windowId === targetWindowId);
        const layout = targetWs ?? ungroupedLayout(tabs);
        const divider = msg.reviewPlacement.dividerId;
        const order = layout.rootOrder.filter(r => r.kind !== 'tab' || r.tabId !== node.tabId);
        const index = divider ? order.findIndex(r => r.kind === 'divider' && r.id === divider) : -1;
        if (divider && index < 0) return trace.reject(tr("标签位置已变化，请重新选择"));
        node.parentTabId = msg.targetParentTabId;
        delete node.reviewReason;
        if (!parent) order.splice(index + 1, 0, { kind: 'tab', tabId: node.tabId });
        if (!tabs.some(t => t.reviewReason)) {
          layout.dividers = layout.dividers.filter(d => !d.id.startsWith('review-') || !d.autoGenerated);
        }
        layout.rootOrder = order.filter(r => r.kind === 'tab' || layout.dividers.some(d => d.id === r.id));
        if (!targetWs) saveUngroupedLayout(tabs, layout);
        else await syncWorkspaceChromeTabOrder(targetWs, trace);
        if (parent) revealTabInTree(state, node.tabId);
        persistAndBroadcast(true);
        return { ok: true };
      }
      const isCrossWindow = targetWindowId !== node.windowId;

      if (msg.quickMove?.single) {
        // Reuse close-row promotion without closing or recreating the browser tab.
        removeTabFromTree(state.tabs, msg.tabId, findWorkspaceById(prevWorkspaceId));
        state.tabs[msg.tabId] = node;
      }
      const subtreeIds = collectSubtreeIds(state.tabs, msg.tabId);
      if (isCrossWindow) {
        if (!(await ensureWindowTracked(targetWindowId)) || !(await moveTabsToWindow(subtreeIds, targetWindowId))) {
          return { ok: false, error: tr("浏览器未能移动标签页") };
        }
        node = state.tabs[msg.tabId];
        if (!node) return trace.reject(tr("移动后标签不存在"));
      }

      if (msg.targetWorkspaceId !== null || msg.targetParentTabId !== null) releaseUngroupedDividers(state.tabs, node);
      node.workspaceId = msg.targetWorkspaceId;
      node.parentTabId = msg.targetParentTabId;
      delete node.reviewReason;
      if (node.active) {
        lastActiveWorkspaceByWindow.set(node.windowId, msg.targetWorkspaceId);
      }

      if (msg.referenceTabId !== undefined && msg.position) {
        positionSiblingOrder(state.tabs, node, msg.referenceTabId, msg.position);
      }

      if (prevWorkspaceId !== msg.targetWorkspaceId || isCrossWindow) {
        if (prevWorkspaceId && prevWorkspaceId !== msg.targetWorkspaceId) {
          removeTabFromRootOrder(findWorkspaceById(prevWorkspaceId), msg.tabId);
        }
        // Also move subtree into target workspace so tree stays intact
        for (const id of subtreeIds) {
          if (state.tabs[id]) state.tabs[id].workspaceId = msg.targetWorkspaceId;
        }
        if (msg.quickMove) {
          if (targetWs && targetWs.windowId === null) targetWs.windowId = node.windowId;
          placeNewWorkspaceTab(state.tabs, targetWs, node, true);
        }
        if (msg.targetWorkspaceId && targetWs) {
          if (!msg.quickMove && msg.targetParentTabId === null) {
            if (msg.referenceTabId !== undefined && msg.position) {
              insertTabInRootOrder(state.tabs, targetWs, msg.tabId, msg.referenceTabId, msg.position);
            } else {
              appendTabToRootOrder(targetWs, msg.tabId);
            }
          }
          await syncTabsToChromeGroup(targetWs, subtreeIds);
          await syncWorkspaceChromeTabOrder(targetWs);
        } else {
          for (const id of subtreeIds) await ungroupChromeTab(id);
        }
      } else if (msg.targetWorkspaceId && targetWs) {
        if (msg.targetParentTabId !== null) {
          removeTabFromRootOrder(targetWs, msg.tabId);
        } else if (msg.referenceTabId !== undefined && msg.position) {
          insertTabInRootOrder(state.tabs, targetWs, msg.tabId, msg.referenceTabId, msg.position);
        } else {
          appendTabToRootOrder(targetWs, msg.tabId);
        }
        await syncWorkspaceChromeTabOrder(targetWs);
      }

      if (msg.targetParentTabId !== null) {
        revealTabInTree(state, node.tabId);
      } else if (!node.collapsed && (prevWorkspaceId !== msg.targetWorkspaceId || isCrossWindow || prevParentTabId !== null)) {
        setTabExpansionOrder(state, node);
      }

      persistAndBroadcast(true);
      if (msg.targetParentTabId !== null) {
        const parentNode = state.tabs[msg.targetParentTabId];
        if (
          parentNode?.virtual &&
          !parentNode.title.trim() &&
          collectVirtualDescendants(state, parentNode.tabId).length >= 2
        ) {
          scheduleAutoNameVirtualTab(parentNode.tabId);
        }
      }
      return { ok: true };
    }

    case 'ADD_DIVIDER': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return trace.reject(tr("工作区不存在"));

      const order = getNormalizedRootOrder(state.tabs, ws);
      const trimmed = msg.label?.trim();
      const divider: WorkspaceDivider = {
        id: uid('div'),
        ...(trimmed ? { label: trimmed } : {}),
      };
      ws.dividers.push(divider);

      const activeTabInWs = Object.values(state.tabs).find(
        (t) => t.workspaceId === ws.id && t.active
      );
      if (activeTabInWs) {
        const rootId = findRootAncestorId(activeTabInWs.tabId);
        const rootIdx = order.findIndex((e) => e.kind === 'tab' && e.tabId === rootId);
        if (rootIdx !== -1) {
          order.splice(rootIdx + 1, 0, { kind: 'divider', id: divider.id });
        } else {
          order.push({ kind: 'divider', id: divider.id });
        }
      } else {
        order.push({ kind: 'divider', id: divider.id });
      }

      ws.rootOrder = order;
      ws.activeTab = 'tree';
      ws.collapsed = false;
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true, divider };
    }

    case 'UPDATE_DIVIDER': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return trace.reject(tr("工作区不存在"));
      const divider = ws.dividers.find((d) => d.id === msg.dividerId);
      if (!divider) return trace.reject(tr("分隔线不存在"));
      const trimmed = msg.label.trim();
      if (trimmed) {
        divider.label = trimmed;
        delete divider.autoGenerated;
      } else {
        delete divider.label;
        delete divider.autoGenerated;
      }
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'DELETE_DIVIDER': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return trace.reject(tr("工作区不存在"));
      ws.dividers = ws.dividers.filter((d) => d.id !== msg.dividerId);
      ws.rootOrder = ws.rootOrder.filter(
        (e) => !(e.kind === 'divider' && e.id === msg.dividerId)
      );
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'REORDER_WORKSPACE_ITEM': {
      const ws = findWorkspaceById(msg.workspaceId);
      if (!ws) return trace.reject(tr("工作区不存在"));

      if (msg.item.kind === 'tab') {
        const draggedTabId = msg.item.tabId;
        const draggedTab = state.tabs[draggedTabId];
        if (!draggedTab) return trace.reject(tr("源标签不存在"));
        if (msg.target.kind === 'tab' && msg.target.tabId === draggedTabId) {
          return trace.reject(tr("排序目标相同"));
        }
        if (
          msg.target.kind === 'tab' &&
          isDescendant(state.tabs, msg.target.tabId, draggedTabId)
        ) {
          return trace.reject(tr("不能移动到子级"));
        }

        const prevWorkspaceId = draggedTab.workspaceId;
        const subtreeIds = collectSubtreeIds(state.tabs, draggedTab.tabId);
        const isCrossWindow = ws.windowId !== null && draggedTab.windowId !== ws.windowId;
        if (isCrossWindow) {
          if (!(await ensureWindowTracked(ws.windowId!)) || !(await moveTabsToWindow(subtreeIds, ws.windowId!))) {
            return { ok: false, error: tr("浏览器未能移动标签页") };
          }
        }

        releaseUngroupedDividers(state.tabs, draggedTab);
        draggedTab.workspaceId = ws.id;
        draggedTab.parentTabId = null;
        if (draggedTab.active) {
          lastActiveWorkspaceByWindow.set(draggedTab.windowId, ws.id);
        }

        if (prevWorkspaceId !== ws.id || isCrossWindow) {
          if (prevWorkspaceId && prevWorkspaceId !== ws.id) {
            removeTabFromRootOrder(findWorkspaceById(prevWorkspaceId), draggedTab.tabId);
          }
          for (const id of subtreeIds) {
            if (state.tabs[id]) state.tabs[id].workspaceId = ws.id;
          }
          await syncTabsToChromeGroup(ws, subtreeIds);
        }

        const order = getNormalizedRootOrder(state.tabs, ws).filter(
          (e) => !(e.kind === 'tab' && e.tabId === draggedTabId)
        );
        const targetIdx = order.findIndex((e) =>
          msg.target.kind === 'tab'
            ? e.kind === 'tab' && e.tabId === msg.target.tabId
            : e.kind === 'divider' && e.id === msg.target.id
        );
        const insertIdx =
          targetIdx === -1
            ? order.length
            : msg.position === 'before'
              ? targetIdx
              : targetIdx + 1;
        order.splice(insertIdx, 0, { kind: 'tab', tabId: draggedTabId });
        ws.rootOrder = order;
        ws.updatedAt = Date.now();

        await syncWorkspaceChromeTabOrder(ws);
        persistAndBroadcast(true);
        return { ok: true };
      }

      // Reordering a divider within the workspace
      const draggedDividerId = msg.item.id;
      if (!ws.dividers.some((d) => d.id === draggedDividerId)) return trace.reject(tr("分隔线不存在"));
      if (msg.target.kind === 'divider' && msg.target.id === draggedDividerId) {
        return trace.reject(tr("排序目标相同"));
      }

      const order = getNormalizedRootOrder(state.tabs, ws).filter(
        (e) => !(e.kind === 'divider' && e.id === draggedDividerId)
      );
      const targetIdx = order.findIndex((e) =>
        msg.target.kind === 'tab'
          ? e.kind === 'tab' && e.tabId === msg.target.tabId
          : e.kind === 'divider' && e.id === msg.target.id
      );
      const insertIdx =
        targetIdx === -1
          ? order.length
          : msg.position === 'before'
            ? targetIdx
            : targetIdx + 1;
      order.splice(insertIdx, 0, { kind: 'divider', id: draggedDividerId });
      ws.rootOrder = order;
      ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'QUICK_ORGANIZE_WORKSPACE': {
      const windowId = defaultWindow(msg.workspaceId);
      const ws = windowId === undefined ? findWorkspaceById(msg.workspaceId)
        : trackedWindowIds.has(windowId) ? defaultWorkspace(state, windowId) : undefined;
      if (!ws) return trace.reject(tr("工作区不存在"));

      const mode = msg.mode ?? 'smart';
      const tabs = windowId === undefined ? getWorkspaceTabs(ws.id) :
        Object.values(state.tabs).filter(t => t.windowId === windowId && t.workspaceId === null);
      const result = organizeWorkspaceRoots(
        windowId === undefined ? ws : { ...ws, ...ungroupedLayout(tabs) },
        tabs,
        state.settings,
        mode,
        Date.now(),
        () => uid('div'),
      );

      if (!result.changed) {
        return {
          ok: true,
          groupCount: result.groupCount,
          changed: false,
          reason: result.reason ?? 'unchanged',
        };
      }

      if (windowId !== undefined) {
        saveUngroupedLayout(tabs, result);
        revealDefaultTree(state, windowId);
      } else {
        ws.dividers = result.dividers;
        ws.rootOrder = result.rootOrder;
        await syncWorkspaceChromeTabOrder(ws);
      }
      ws.activeTab = 'tree';
      ws.collapsed = false;
      ws.updatedAt = Date.now();

      persistAndBroadcast(true);
      return { ok: true, groupCount: result.groupCount, changed: true };
    }

    case 'PREVIEW_WORKSPACE_CLEANUP':
    case 'EXECUTE_WORKSPACE_CLEANUP': {
      if (msg.type === 'EXECUTE_WORKSPACE_CLEANUP' && msg.aiActions) trace.phase = '核对预览';
      const ws = findWorkspaceById(msg.workspaceId);
      if (msg.workspaceId !== null && !ws) return { ok: false, error: tr("未找到工作区") };
      const windowId = msg.workspaceId === null ? msg.windowId : ws?.windowId;
      if (msg.workspaceId === null && !Number.isInteger(windowId)) {
        return { ok: false, error: tr("未找到目标窗口，请重新预览") };
      }

      // Check both the sidebar model and Chrome in case a move or navigation is still in flight.
      const live = new Map((await chrome.tabs.query({})).map(tab => [tab.id, tab]));
      const scopedTabs = Object.values(state.tabs).flatMap(node => {
        if (node.workspaceId !== msg.workspaceId || node.windowId !== windowId) return [];
        const tab = live.get(node.tabId);
        if (!tab || tab.windowId !== windowId || (tab.groupId ?? TAB_GROUP_NONE) !== (ws?.chromeGroupId ?? TAB_GROUP_NONE)) return [];
        return [tabFromChrome(tab, node, msg.workspaceId)];
      });
      if (msg.type === 'PREVIEW_WORKSPACE_CLEANUP') {
        return { ok: true, plan: planWorkspaceCleanup(msg.workspaceId, scopedTabs, state.settings) };
      }
      const validIds = [...new Set(msg.tabIds)];
      if (!validIds.length) return { ok: true, closedCount: 0 };
      const { aiActions, expectedUrls } = msg;
      if (aiActions) {
        trace.detail = '所选 ' + validIds.length;
        const { plan, safe } = cleanupPool(state, scopedTabs, msg.workspaceId);
        const candidates = new Set(safe.map(tab => tab.tabId));
        const protectedTabs = new Map(plan.protectedTabs?.map(t => [t.tabId, t.reasons[0]]));
        // Only log fixed phrases, never page titles, URLs or model-provided text.
        const blockedReason = (id: number, tab: chrome.tabs.Tab | undefined, page: string) => {
          if (!expectedUrls?.[id]) return tr("{0}的预览中缺少页面网址", page);
          if (aiActions[id] !== 'close') return tr("{0}的处理方式无效", page);
          if (!tab) return tr("浏览器找不到{0}", page);
          if (tab.pinned) return tr("{0}已在浏览器中固定", page);
          if (tab.windowId !== windowId) return tr("{0}已移到其他窗口", page);
          if ((tab.groupId ?? TAB_GROUP_NONE) !== (ws?.chromeGroupId ?? TAB_GROUP_NONE)) return tr("{0}的分组已变化", page);
          if (tab.pendingUrl) return tr("{0}正在跳转", page);
          if (tab.url !== expectedUrls[id]) return tr("{0}的网址已变化", page);
          if (tab.active) return tr("你正在浏览{0}", page);
          if (tab.audible) return tr("{0}正在播放声音", page);
          if (candidates.has(id)) return;
          if (state.tabs[id]?.workspaceId !== msg.workspaceId || state.tabs[id]?.windowId !== windowId) {
            return tr("{0}已不在原工作区或窗口中", page);
          }
          switch (protectedTabs.get(id)) {
            case 'tagged': return tr("{0}已有标记，受清扫保护", page);
            case 'parent': return tr("{0}下还有子标签页", page);
            default: return tr("{0}已被排除在 AI 清扫范围外", page);
          }
        };
        for (const [index, id] of validIds.entries()) {
          const page = validIds.length > 1 ? tr("所选的第 {0} 个标签页", index + 1) : tr("所选标签页");
          const reason = blockedReason(id, live.get(id), page);
          if (reason) {
            return { ...trace.reject(reason), closedCount: 0, error: tr("{0}。本次未关闭任何标签页，请重新预览。", reason) };
          }
        }
      } else {
        const plan = planWorkspaceCleanup(msg.workspaceId, scopedTabs, state.settings);
        const candidates = new Map(plan.candidates.map(tab => [tab.tabId, tab.url]));
        if (validIds.some(id => !candidates.has(id) || (expectedUrls && candidates.get(id) !== expectedUrls[id]))) {
          return { ok: false, closedCount: 0, error: tr("标签页状态已变化，请重新预览后再清理") };
        }
      }
      if (aiActions) trace.step('关闭标签', '尝试关闭 ' + validIds.length + ' 页');
      const closedIds = await closeBrowserTabs(validIds);
      if (aiActions) {
        trace.detail = '所选 ' + validIds.length + ' · 剩余 ' + (validIds.length - closedIds.length);
      }

      for (const id of closedIds) {
        const removed = state.tabs[id];
        if (!removed) continue;
        const beforeClose = clone(state);
        removeTabFromTree(state.tabs, id, ws, true);
        await rememberClosedLayout(beforeClose, id);
      }
      if (aiActions) trace.step('关闭标签', '实际关闭 ' + closedIds.length + '/' + validIds.length);
      if (ws) ws.updatedAt = Date.now();
      persistAndBroadcast(true);
      if (closedIds.length !== validIds.length) {
        if (aiActions) {
          const remaining = validIds.length - closedIds.length;
          return { ...trace.reject(tr("浏览器未能关闭全部标签页")), closedCount: closedIds.length,
            error: tr("浏览器已关闭 {0} 个标签页，还有 {1} 个未关闭。请重新预览剩余页面。", closedIds.length, remaining) };
        }
        return { ok: false, closedCount: closedIds.length, error: tr("部分标签页未关闭，请重新预览") };
      }
      return { ok: true, closedCount: closedIds.length };
    }

    case 'CANCEL_COMBINED':
      cancelCombined(msg.requestId);
      return { ok: true };
    case 'PREVIEW_COMBINED':
      try { return await previewCombined(state, msg, trace); }
      catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return { ok: true, cancelled: true };
        const reason = failureCode(error);
        return { ...trace.reject(reason), error: error instanceof StalePreviewError
          ? error.message : tr("未能生成预览，请检查工作区和本地存储后重新分析。") };
      }
    case 'APPLY_COMBINED':
      return applyCombined(state, msg, inner => executeMessage(inner, trace),
        (scope, sections, moving, windowId) => applyRebuild(msg.workspaceId, windowId, scope, sections, moving, trace));
    case 'CLEAR_AI_CONTEXT':
      await clearCombinedPlans();
      await clearContext();
      return { ok: true };

    case 'PREVIEW_AI_CLEANUP':
    case 'PREVIEW_AI_ORGANIZE_WORKSPACE':
      try { return await withPreviewRequest(msg.requestId, signal => previewAi(state, msg, trace, signal)); }
      catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return { ok: true, cancelled: true };
        const reason = error instanceof AiRequestTimeout ? '请求超时'
          : error instanceof AiHttpError ? aiHttpFailure(error.status) : failureCode(error);
        if (reason === 'AI 响应格式无效' || reason === 'AI 响应为空') trace.phase = '解析响应';
        if (msg.type === 'PREVIEW_AI_CLEANUP') {
          if (reason === '网络请求失败') {
            return { ...trace.reject(reason), error: tr("无法连接 AI，请检查网络连接后重新预览。") };
          }
          if (error instanceof AiHttpError && error.status === 403) {
            return { ...trace.reject(reason), error: tr("AI 拒绝了请求（403），请检查 API Key 的访问权限。") };
          }
          if (error instanceof AiHttpError && error.status >= 500) {
            return { ...trace.reject(reason), error: tr("AI 服务暂时不可用（{0}），请稍后重新预览。", error.status) };
          }
        }
        return { ...trace.reject(reason), error: error instanceof Error ? error.message : tr("AI 分析失败") };
      }

    case 'APPLY_AI_UNGROUPED':
    case 'APPLY_AI_ORGANIZE_WORKSPACE': {
      const loose = msg.type === 'APPLY_AI_UNGROUPED';
      if (msg.moveToWorkspaces === true) return applyCrossWorkspacePlan(msg, trace);
      trace.phase = '核对预览';
      const ws = loose ? undefined : findWorkspaceById(msg.workspaceId);
      if (!loose && !ws) return trace.reject(tr("工作区不存在"));
      const stale = (detail: string) => {
        trace.detail = detail;
        return { ok: false, error: tr("页面或工作区已变化，请重新预览") };
      };
      const live = loose || msg.signature !== undefined
        ? new Map((await chrome.tabs.query({})).map(t => [t.id, t])) : undefined;
      const tabs = loose
        ? Object.values(state.tabs).filter(t => t.workspaceId === null && t.windowId === msg.windowId)
        : getWorkspaceTabs(msg.workspaceId);
      const layout = ws ?? ungroupedLayout(tabs);
      if (live) {
        if (ws && findWorkspaceById(ws.id) !== ws) return stale('工作区已替换');
        if (layoutSignature(tabs, layout, []) !== msg.signature) return stale('页面或布局变化');
        if (tabs.some(t => {
          const tab = live.get(t.tabId);
          return !t.virtual && (!tab || tab.pendingUrl || tab.url !== t.url || tab.windowId !== t.windowId ||
            tab.groupId !== (ws?.chromeGroupId ?? TAB_GROUP_NONE));
        })) return stale('浏览器页面、窗口或分组变化');
      }
      const roots = aiRoots(state, tabs, layout).filter(root =>
        ![root.node, ...root.descendants].some(t => live?.get(t.tabId)?.pinned));
      const sections = parseSections(msg, roots.map(r => r.node.tabId), [], false, true);
      if (!sections.length || sections.length !== msg.sections.length ||
          sections.some((s,i) => s.tabIds.length !== msg.sections[i].tabIds.length)) return stale('分组或可整理根页变化');
      const targetWindowId = msg.type === 'APPLY_AI_UNGROUPED' ? msg.windowId : ws?.windowId ?? tabs[0]?.windowId;
      trace.detail = '根页 ' + sections.reduce((n, s) => n + s.tabIds.length, 0) +
        ' · 新父子关系 ' + sections.reduce((n, s) => n + Object.keys(s.parents ?? {}).length, 0) +
        ' · 虚拟收纳 ' + sections.filter(s => s.wrapVirtual).length;
      trace.step('浏览器分组', trace.detail + ' · 分组 ' + sections.length);
      const createdFolders: TabNode[] = [];
      applyWorkspacePlan(layout, tabs, sections, () => uid('aidiv'), (title, directRootIds) => {
        const folder = createFoldedVirtualFolder(ws ? ws.id : null, targetWindowId ?? 0, title, directRootIds);
        createdFolders.push(folder);
        return folder;
      });
      if (ws) {
        ws.activeTab = 'tree';
        ws.collapsed = false;
        ws.updatedAt = Date.now();
        await syncWorkspaceChromeTabOrder(ws, trace);
      } else {
        saveUngroupedLayout([...tabs, ...createdFolders], layout);
        if (targetWindowId != null) revealDefaultTree(state, targetWindowId);
      }
      persistAndBroadcast(true);
      return { ok: true, groupCount: sections.length, changed: true };
    }

    case 'TEST_DEEPSEEK_CONNECTION': {
      return await testDeepSeekConnection(msg.apiKey);
    }

    case 'TEST_AI_CONNECTION': {
      return await testAiConnection({
        aiProvider: msg.provider ?? aiProviderFor(state.settings),
        aiBaseUrl: msg.baseUrl !== undefined ? msg.baseUrl : state.settings.aiBaseUrl,
        aiModel: msg.model !== undefined ? msg.model : state.settings.aiModel,
        apiKey: msg.apiKey !== undefined ? msg.apiKey : state.settings.deepseekApiKey,
      });
    }

    case 'GET_AI_USAGE': {
      return { ok: true, usage: await getAiUsage() };
    }

    case 'RESET_AI_USAGE': {
      return { ok: true, usage: await resetAiUsage() };
    }

    case 'AI_SEMANTIC_SEARCH': {
      if (!state.settings.aiSemanticSearch) {
        return { ok: false, error: tr("请先在「设置 → AI 管理」中开启 AI 语义搜索与模糊记忆找回") };
      }
      try {
        const snapshots = msg.includeSnapshots === false ? [] : await snapshotStore.recent(6);
        const cachedContexts = await readCachedContexts(Object.values(state.tabs), state.settings);
        return await runAiSemanticSearch(state, msg.query, snapshots, {
          includeSnapshots: msg.includeSnapshots !== false,
          consent: msg.consent,
          cachedContexts,
        });
      } catch (error) {
        const reason = error instanceof AiHttpError ? aiHttpFailure(error.status) : failureCode(error);
        return { ...trace.reject(reason), error: error instanceof Error ? error.message : tr("AI 语义搜索失败") };
      }
    }

    case 'OPEN_SNAPSHOT_URL': {
      if (!isTrackableUrl(msg.url)) return trace.reject(tr("无效网址"));
      const winId = msg.windowId ?? (await getDefaultTargetWindowId());
      const created = await chrome.tabs.create({ url: msg.url, active: true, ...(winId != null ? { windowId: winId } : {}) });
      if (created.windowId != null) {
        await chrome.windows.update(created.windowId, { focused: true }).catch(() => {});
      }
      return { ok: true, tabId: created.id };
    }

    case 'LOCATE_ACTIVE_TAB': {
      const queryInfo: chrome.tabs.QueryInfo =
        msg.windowId !== undefined
          ? { active: true, windowId: msg.windowId }
          : { active: true, lastFocusedWindow: true };
      const [activeTab] = await chrome.tabs.query(queryInfo);
      if (!activeTab?.id) return trace.reject(tr("未找到活动标签"));
      if (msg.returnedTabId !== undefined && activeTab.id !== msg.returnedTabId) {
        return trace.reject(tr("已切换到其他标签页"));
      }
      const node = state.tabs[activeTab.id];
      if (!node) return trace.reject(tr("活动标签未同步"));
      const treeRevealed = revealTabInTree(state, node.tabId);
      if (node.workspaceId) {
        const ws = findWorkspaceById(node.workspaceId);
        if (ws && ws.collapsed) {
          ws.collapsed = false;
          ws.activeTab = 'tree';
          persistAndBroadcast();
        } else if (ws && ws.activeTab !== 'tree') {
          ws.activeTab = 'tree';
          persistAndBroadcast();
        } else if (treeRevealed) {
          persistAndBroadcast();
        }
      } else {
        revealDefaultTree(state, node.windowId);
        persistAndBroadcast();
      }
      const title = activeTab.title?.trim() || node.title?.trim();
      const toast = msg.returnedTabId === undefined ? undefined
        : title ? tr("已回到「{0}」", title) : tr("已回到声音所在的标签页");
      // On open, only the requesting panel should position itself, once.
      if (!msg.panelOpen) broadcast({
        type: 'LOCATE_TAB_EFFECT',
        tabId: node.tabId,
        workspaceId: node.workspaceId,
        windowId: node.windowId,
        toast,
      });
      return { ok: true, tabId: node.tabId, workspaceId: node.workspaceId, windowId: node.windowId, toast };
    }

    case 'UPDATE_SETTINGS': {
      // A switch click in an older options tab must not restore an old key or feature choices.
      if (msg.aiMaster === 'only') {
        applySettings({ ...state.settings, aiEnabled: msg.settings.aiEnabled !== false });
        persistAndBroadcast(true);
        return { ok: true };
      }
      const wasAnalyticsEnabled = state.settings.analyticsEnabled !== false;
      if (state.settings.aiReading !== msg.settings.aiReading || state.settings.aiExcludedSites !== msg.settings.aiExcludedSites ||
          state.settings.aiReadPageHeading !== msg.settings.aiReadPageHeading) {
        await clearCombinedPlans();
        await clearContext();
      }
      // An editor opened before opt-out must not re-enable analytics on an unrelated save.
      applySettings({
        ...msg.settings,
        ...(msg.preserveAnalytics && { analyticsEnabled: state.settings.analyticsEnabled }),
        ...(msg.aiMaster === 'preserve' && { aiEnabled: state.settings.aiEnabled }),
      });
      if (wasAnalyticsEnabled && state.settings.analyticsEnabled === false) {
        void analytics.clearQueue().catch(() => {});
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    case 'EXPORT_STATE':
      return { ok: true, data: state };

    case 'IMPORT_STATE': {
      const incoming = msg.payload as Partial<AppState>;
      // Verify originals before introducing any references from the imported metadata.
      await commitImageBlobs([...collectStashedImages(incoming).values()]);
      if (Array.isArray(incoming.recentTagEmojis)) {
        state.recentTagEmojis = incoming.recentTagEmojis
          .filter(isValidTagEmojiId)
          .slice(0, MAX_RECENT_TAG_EMOJIS);
      }
      if (incoming.settings || incoming.domainTagging) {
        const merged = {
          ...state.settings,
          ...incoming.settings,
          aiEnabled: state.settings.aiEnabled,
          ...localAiConnection(state.settings),
          analyticsEnabled: state.settings.analyticsEnabled,
        };
        if (Array.isArray(incoming.settings?.tagRules)) {
          merged.tagRuleCatalogVersion = incoming.settings.tagRuleCatalogVersion;
          merged.tagRuleFormat = incoming.settings.tagRuleFormat;
          merged.smartGroupRules = incoming.settings.smartGroupRules!;
        }
        applySettings(mergeDomainRules(migrateSettings(merged), incoming.domainTagging));
      }
      if (Array.isArray(incoming.workspaces)) {
        // Merge workspaces' todos & metadata without breaking active Chrome groups
        const defaultWinId = (await getDefaultTargetWindowId()) ?? null;
        const existingIds = new Set(state.workspaces.map((w) => w.id));
        for (const ws of incoming.workspaces) {
          if (ws?.id && !existingIds.has(ws.id)) {
            existingIds.add(ws.id);
            const recoveryIds = new Set(ws.recoveryTabs?.map(tab => tab.tabId));
            state.workspaces.push({
              ...migrateWorkspace(ws),
              windowId: defaultWinId,
              chromeGroupId: null,
              todos: ws.todos ?? [],
              dividers: ws.dividers ?? [],
              rootOrder: (ws.rootOrder ?? []).filter(row => row.kind === 'divider' ||
                (row.kind === 'tab' && recoveryIds.has(row.tabId))),
            });
          }
        }
      }
      if (Array.isArray(incoming.widgets)) {
        const existingWidgetIds = new Set(state.widgets.map((w) => w.id));
        for (const rawWidget of incoming.widgets) {
          const sanitized = sanitizeWidget(rawWidget, { resetRunning: true });
          if (sanitized && !existingWidgetIds.has(sanitized.id)) {
            state.widgets.push(sanitized);
            existingWidgetIds.add(sanitized.id);
          }
        }
      }
      if (Array.isArray(incoming.panelOrder)) {
        state.panelOrder = normalizePanelOrder(
          [...incoming.panelOrder, ...state.panelOrder],
          state.workspaces,
          state.widgets
        );
        syncWorkspaceArrayOrderFromPanelOrder();
      }
      persistAndBroadcast(true);
      return { ok: true };
    }

    default:
      return trace.reject(tr("不支持的请求"));
  }
}

function handleMessage(msg: RuntimeMessage, source: LogSource = '后台'): Promise<unknown> {
  // Manual virtual naming owns the mutation queue while awaiting its response.
  // Interrupt it before the switch update takes its place in that queue.
  if (msg.type === 'UPDATE_SETTINGS' && msg.aiMaster !== 'preserve' && msg.settings.aiEnabled === false) {
    cancelAiRequests();
  }
  const restoreKey = msg.type === 'RESTORE_SNAPSHOT'
    ? JSON.stringify([msg.type, msg.snapshotId, [...new Set(msg.workspaceIds)].sort(), msg.windowId,
      Boolean(msg.includeUngrouped), Boolean(msg.includeExtras), Boolean(msg.includeWidgets), Boolean(msg.restoreSettings), msg.requestId])
    : undefined;
  const queued = restoreKey === undefined ? undefined : inFlightRestores.get(restoreKey);
  if (queued) {
    logEvent('复用进行中的恢复请求', '', false, { source });
    return queued;
  }

  const trace = traceAction(msg, () => state, source);
  const analyticsSource = source === '侧栏' ? 'sidepanel' : source === '设置页' ? 'options' : 'background';
  const context: AnalyticsContext = {};
  let initialized = false;
  const recordOutcome = (response: unknown) => {
    if (!initialized || analyticsSource === 'background' || state.settings.analyticsEnabled === false) return;
    try {
      const event = analyticsForMessage(msg, response as AnalyticsOutcome, trace.phase, context);
      if (event) void analytics.track(event.event, event.props, analyticsSource).catch(() => {});
      // Passive syncs, scheduled work and auto-naming are not user activity.
      if ((event || msg.type === 'ACTIVATE_TAB' || msg.type === 'UPDATE_SETTINGS' || msg.type === 'TOGGLE_TAB_COLLAPSE')
          && !(msg.type === 'AI_NAME_VIRTUAL_TAB' && msg.auto)) {
        void analytics.trackDailyActive(state).catch(() => {});
      }
    } catch { /* Telemetry must never change an operation's response. */ }
  };
  const execute = async () => {
    trace.dequeue();
    await ensureInitialized();
    trace.initialized();
    initialized = true;
    if (state.settings.aiEnabled === false && (
      msg.type === 'AI_NAME_VIRTUAL_TAB' || msg.type === 'AI_SEMANTIC_SEARCH' ||
      msg.type === 'PREVIEW_AI_ORGANIZE_WORKSPACE' || msg.type === 'PREVIEW_AI_CLEANUP' ||
      msg.type === 'APPLY_AI_UNGROUPED' || msg.type === 'APPLY_AI_ORGANIZE_WORKSPACE' ||
      (msg.type === 'EXECUTE_WORKSPACE_CLEANUP' && msg.aiActions) ||
      msg.type === 'TEST_AI_CONNECTION' || msg.type === 'TEST_DEEPSEEK_CONNECTION'
    )) return { ok: false, error: aiDisabledMessage() };
    if (msg.type === 'MOVE_TAB') {
      context.crossWorkspace = state.tabs[msg.tabId]?.workspaceId !== msg.targetWorkspaceId;
      context.virtualParent = msg.targetParentTabId !== null && !!state.tabs[msg.targetParentTabId]?.virtual;
    }
    if (msg.type === 'RESTORE_SNAPSHOT') context.resumed = !!(msg.requestId && state.snapshotRestores?.[msg.requestId]);
    if (msg.type === 'UPDATE_SETTINGS') context.previousSettings = state.settings;
    if (msg.type === 'TEST_AI_CONNECTION') context.provider = aiProviderFor(state.settings);
    if (msg.type === 'IMPORT_STATE' && !isStateBackup(msg.payload)) {
      return { ok: false, error: tr("无效的备份文件") };
    }
    if (msg.type === 'PREVIEW_AI_ORGANIZE_WORKSPACE' || msg.type === 'PREVIEW_AI_CLEANUP' ||
        msg.type === 'PREVIEW_COMBINED' || msg.type === 'CANCEL_COMBINED') {
      return executeMessage(msg, trace);
    }
    // Keep the selected source in memory even if the safety snapshot prunes old history.
    if (msg.type === 'RESTORE_SNAPSHOT') trace.phase = '读取快照';
    const restoreSource = msg.type === 'RESTORE_SNAPSHOT' ? await snapshotStore.get(msg.snapshotId) : undefined;
    const protectedActions: Partial<Record<RuntimeMessage['type'], string>> = {
      CREATE_VIRTUAL_TAB: tr("创建虚拟标签页前"),
      REPLACE_WITH_VIRTUAL_TAB: tr("替换为虚拟标签页前"), REPLACE_WITH_NEW_TAB: tr("替换为新标签页前"),
      CLOSE_TAB: tr("关闭标签前"), CLOSE_TABS: tr("一起删除标签页前"), DELETE_WORKSPACE: tr("解散工作区前"),
      APPLY_AI_UNGROUPED: tr("AI 整理未分组前"), QUICK_ORGANIZE_WORKSPACE: tr("整理工作区前"), APPLY_AI_ORGANIZE_WORKSPACE: tr("AI 整理前"),
      APPLY_COMBINED: tr("清扫并整理前"), EXECUTE_WORKSPACE_CLEANUP: tr("清理标签前"),
      MOVE_TAB: tr("移动标签前"), MOVE_WORKSPACE_TO_WINDOW: tr("移动工作区前"), REORDER_WORKSPACE_ITEM: tr("调整标签顺序前"),
      MOVE_TAB_TO_NEW_WINDOW: tr("移至新窗口前"),
      DELETE_DIVIDER: tr("删除分隔线前"), DELETE_TODO: tr("删除待办前"),
      DELETE_STASH_IMAGE: tr("删除图片前"), DELETE_WIDGET: tr("删除小组件前"), QUICK_LINK_DELETE: tr("删除收藏前"),
      REPAIR_GROUPS: tr("原位修复分组前"), IMPORT_STATE: tr("导入备份前"), RESTORE_SNAPSHOT: tr("恢复快照前"),
      UNDO: tr("撤回前"), REDO: tr("重做前"),
    };
    const organizingOnly = msg.type === 'APPLY_COMBINED' && (await combinedTicket(msg.planId))?.plan.rebuild?.mode === 'organize';
    const snapshotLabel = organizingOnly ? tr("AI 整理前") : protectedActions[msg.type];
    if (snapshotLabel && (msg.type === 'APPLY_COMBINED' || msg.type === 'REPAIR_GROUPS' || !msg.skipSafetySnapshot)) {
      trace.phase = '安全快照';
      try { await snapshotStore.capture(state, 'before-change', snapshotLabel); state.snapshotError = undefined; }
      catch (error) {
        state.snapshotError = error instanceof Error ? error.message : String(error);
        publishState();
        if (msg.type === 'APPLY_COMBINED') return { ok: false, error: tr("安全快照保存失败，未执行清扫或整理。请检查存储空间后重试。") };
        return { ok: false, snapshotBlocked: true, error: tr("{0}；本次操作尚未执行。可重试、导出完整备份，或明确选择本次仍然继续。", state.snapshotError) };
      }
    }
    trace.phase = '执行';
    const label = organizingOnly && msg.type === 'APPLY_COMBINED'
      ? HISTORY_LABELS[msg.workspaceId === null ? 'APPLY_AI_UNGROUPED' : 'APPLY_AI_ORGANIZE_WORKSPACE']
      : HISTORY_LABELS[msg.type];
    const before = label ? clone(state) : null;
    const willClose = msg.type === 'CLOSE_TAB' || msg.type === 'CLOSE_TABS' || msg.type === 'REPLACE_WITH_VIRTUAL_TAB' ||
      msg.type === 'EXECUTE_WORKSPACE_CLEANUP' || msg.type === 'APPLY_COMBINED' || (msg.type === 'DELETE_WORKSPACE' && msg.closeTabs);
    const closedBefore = willClose ? await recentlyClosedTabs() : [];
    historyBusy = Boolean(label || msg.type === 'UNDO' || msg.type === 'REDO');
    if (historyBusy) publishState();
    const createsFirstTab = (msg.type === 'CREATE_WORKSPACE' && msg.withNewTab) ||
      (msg.type === 'CREATE_WORKSPACE_TAB' && !!msg.collect?.create);
    const createsSingleTab = ['CREATE_WORKSPACE_TAB', 'CREATE_CHILD_TAB', 'CREATE_SIBLING_TAB', 'DUPLICATE_TAB',
      'REPLACE_WITH_NEW_TAB'].includes(msg.type);
    const createsTabs = createsFirstTab || createsSingleTab || ['RECOVER_WORKSPACE_TABS', 'RECOVER_UNGROUPED_TABS', 'RESTORE_SNAPSHOT', 'OPEN_QUICK_LINK'].includes(msg.type);
    if (createsTabs) tabCreationDepth++;
    let result: unknown;
    try {
      result = await executeMessage(msg, trace, restoreSource);
    } finally {
      if (createsTabs) {
        tabCreationDepth--;
        await flushDeferredCreatedTabs();
      }
      if (before && label) {
        let entry = createHistoryEntry(before, state, label);
        if (entry) sanitizeCloseHistory(entry);
        // A rejected selection can still trigger expansion bookkeeping during publishState.
        if (msg.type === 'CLOSE_TABS' && !entry?.tabs.some(change =>
          change.before && !change.after && msg.tabIds.includes(Number(change.id)))) entry = null;
        // Creation history also owns a card folded by the expansion limit.
        const autoCollapsed = (change: HistoryEntry['workspaces'][number]) =>
          change.before?.collapsed === false && change.after?.collapsed === true &&
          Object.keys(change.after).length === 1;
        if (entry && createsFirstTab) {
          const created = result as { tabId?: number; workspace?: Workspace } | undefined;
          entry.tabs = entry.tabs.filter(change => Number(change.id) === created?.tabId);
          entry.workspaces = entry.workspaces.filter(change => change.id === created?.workspace?.id || autoCollapsed(change));
          if (!entry.workspaces.length) entry = null;
        } else if (entry && createsSingleTab) {
          const createdId = (result as { tabId?: number } | undefined)?.tabId;
          const owner = createdId === undefined ? undefined : state.tabs[createdId]?.workspaceId;
          // Creation can overlap native events from unrelated tabs. Undo must
          // retain only the created tab, its workspace tree and the auto-collapse.
          entry.tabs = entry.tabs.filter(change => Number(change.id) === createdId ||
            (msg.type === 'REPLACE_WITH_NEW_TAB' && createdId !== undefined && Number(change.id) === msg.tabId) ||
            (before.tabs[Number(change.id)] && before.tabs[Number(change.id)].workspaceId === owner &&
              state.tabs[Number(change.id)]?.workspaceId === owner));
          entry.workspaces = entry.workspaces.filter(change => change.id === owner || autoCollapsed(change));
          delete entry.workspaceOrder;
          delete entry.panelOrder;
          if (!entry.tabs.length && !entry.workspaces.length) entry = null;
        }
        if (entry && (msg.type === 'APPLY_COMBINED' || (msg.type === 'MOVE_TAB' && msg.quickMove)) && result) {
          entry.actionId = crypto.randomUUID();
          Object.assign(result, { actionId: entry.actionId });
        }
        if (entry && willClose) await captureClosedSessions(entry, closedBefore);
        recordHistory(history, entry);
        await saveHistory(trace.id);
      } else if (msg.type === 'IMPORT_STATE' && (result as { ok?: boolean })?.ok) {
        history = { undo: [], redo: [] };
        await saveHistory();
      }
      historyBusy = false;
      if (label || msg.type === 'UNDO' || msg.type === 'REDO' || msg.type === 'IMPORT_STATE') publishState(true);
      if (typeof indexedDB !== 'undefined' && (label || msg.type === 'IMPORT_STATE' ||
          msg.type === 'UNDO' || msg.type === 'REDO' || msg.type === 'CREATE_SNAPSHOT' || msg.type === 'DELETE_SNAPSHOT' || msg.type === 'IMPORT_SNAPSHOT_BACKUP')) {
        // Snapshots and undo history retain their originals until those records expire.
        // Upload leases protect image files staged by another side-panel instance.
        try {
          await writeState('清理前保存', trace.id);
          const savedSnapshots = await chrome.storage.local.get(SNAPSHOT_STORAGE_KEY);
          await pruneImageBlobs(state, history, savedSnapshots[SNAPSHOT_STORAGE_KEY]);
        } catch (error) { console.warn('TwigDesk: image storage cleanup deferred', error); }
      }
    }
    // A success response for a mutation means its latest state is durable.
    // Reads must not silently retry/clear a failed save just by opening a panel.
    if ((result as { ok?: boolean })?.ok && !['GET_STATE', 'EXPORT_STATE', 'LIST_SNAPSHOTS', 'GET_SNAPSHOT', 'EXPORT_SNAPSHOT_BACKUP', 'CHECK_SNAPSHOT_IMAGES',
        'IMPORT_SNAPSHOT_BACKUP', 'RENAME_SNAPSHOT', 'DELETE_SNAPSHOT', 'CONFIGURE_SNAPSHOTS', 'CREATE_SNAPSHOT'].includes(msg.type)) {
      if (persistTimer) clearTimeout(persistTimer);
      persistTimer = null;
      trace.phase = '保存';
      try { await persistState(trace.id, msg.type === 'RETRY_SAVE' ? '手动重试' : '请求提交'); }
      catch (error) {
        if (msg.type === 'APPLY_COMBINED') return { ...result as object, ok: false, error: tr("本地保存失败，请重试保存或导出备份。") };
        if (msg.type === 'EXECUTE_WORKSPACE_CLEANUP' && msg.aiActions) {
          const { closedCount } = result as { closedCount: number };
          return { ...trace.reject(tr("清扫后保存失败")), closedCount,
            error: tr("已关闭 {0} 个标签页，但工作区在本地保存失败。请重试保存或导出备份。", closedCount) };
        }
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }
    return result;
  };
  const run = async () => {
    try {
      const response = await execute();
      if ((response as { ok?: boolean })?.ok) {
        const quest = earnedQuest(msg, state.settings.deepseekApiKey);
        // A progress write must never turn a successful action into a failed one.
        if (quest) {
          await completeQuest(quest)
            .then((completed) => {
              if (completed) {
                void analytics.track('quest_completed', { quest_id: quest }, analyticsSource).catch(() => {});
              }
            })
            .catch(() => console.warn('未能保存新手任务进度'));
        }
      }
      recordOutcome(response);
      trace.finish(response);
      return response;
    } catch (error) {
      recordOutcome({ ok: false });
      trace.finish({ ok: false, error });
      throw error;
    }
  };
  // Remote previews and read-only AI queries have no layout side effects. Never stall tabs or undo while the model responds.
  if (
    msg.type === 'PREVIEW_AI_ORGANIZE_WORKSPACE' ||
    msg.type === 'PREVIEW_AI_CLEANUP' || msg.type === 'PREVIEW_COMBINED' || msg.type === 'CANCEL_COMBINED' ||
    msg.type === 'AI_SEMANTIC_SEARCH' ||
    msg.type === 'GET_AI_USAGE' ||
    msg.type === 'TEST_AI_CONNECTION' || msg.type === 'TEST_DEEPSEEK_CONNECTION'
  ) return run();
  const result = messageQueue.then(run, run);
  messageQueue = result.catch(() => {});
  if (restoreKey !== undefined) {
    inFlightRestores.set(restoreKey, result);
    const clear = () => { inFlightRestores.delete(restoreKey); };
    void result.then(clear, clear);
  }
  return result;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const page = sender.url?.split(/[?#]/)[0];
  const source = page?.endsWith('/sidepanel.html') ? '侧栏' : page?.endsWith('/options.html') ? '设置页' : '扩展页';
  if (message?.type === 'WORKSPACE_BALL') {
    const tab = sender.tab;
    if (!tab?.id || tab.incognito || sender.frameId !== 0 || !/^https?:/.test(sender.url ?? '')) return false;
    const id = tab.id;
    void ensureInitialized().then(() => handleBall(message, id, tab.windowId, state, handleMessage))
      .then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (message?.type === TITLE_REFRESH) return false;
  if (message?.type === 'TRACK_ANALYTICS') {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    if (source === '扩展页') return false;
    const analyticsSource = source === '侧栏' ? 'sidepanel' : 'options';
    void ensureInitialized()
      .then(() => analytics.track(message.event, message.props, analyticsSource))
      .then(async recorded => {
        if (recorded && !['sidepanel_opened', 'options_opened', 'options_section_viewed', 'quest_completed'].includes(message.event)) {
          await analytics.trackDailyActive(state);
        }
        sendResponse({ ok: recorded });
      })
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message?.type === TITLE_CHANNEL) {
    if (!sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    const kind = message.action?.kind;
    const action = typeof kind === 'string' && ['view', 'priority', 'settings', 'decline', 'pause', 'resume',
      'cancel', 'batch', 'clear', 'clean', 'edit', 'generate', 'original', 'snapshot', 'recover', 'forgetPoints'].includes(kind)
      ? kind : '未知';
    const quiet = action === 'view' || action === 'priority';
    const trace = nextTrace(), start = Date.now();
    if (!quiet) logEvent('AI 标题操作', action, false, { source, trace, phase: '收到' });
    ensureInitialized().then(() => titleService.command(message.action, trace))
      .then(view => {
        if (!quiet) logEvent('AI 标题操作', action + ' · 记录 ' + view?.cached + ' · 快照 ' + view?.points.length,
          false, { source, trace, phase: '完成', durationMs: Date.now() - start });
        if (['generate', 'batch', 'edit', 'settings', 'snapshot', 'recover', 'resume', 'pause', 'cancel'].includes(action)) {
          const analyticsSource = source === '侧栏' ? 'sidepanel' : source === '设置页' ? 'options' : 'background';
          void analytics.trackDailyActive(state).catch(() => {});
          void analytics.track('ai_title_action', { action }, analyticsSource).catch(() => {});
        }
        sendResponse({ ok: true, view });
      })
      .catch(error => {
        const reason = failureCode(error);
        if (!quiet) void analytics.track('operation_failed', { operation: 'title', stage: 'execution' },
          source === '侧栏' ? 'sidepanel' : 'options').catch(() => {});
        logEvent('AI 标题操作', action, true, { source, trace, reason, phase: '执行', durationMs: Date.now() - start });
        sendResponse({ ok: false, error: error instanceof AiDisabledError ? error.message : tr("标题操作未完成，请检查密钥、页面状态和本地存储后重试") });
      });
    return true;
  }
  if (message?.type === 'CONTENT_DOM_RULES_CHANGED' && sender.tab?.id) {
    ensureInitialized()
      .then(async () => {
        const tabId = sender.tab!.id!;
        // A delayed mutation notification from the previous SPA route must not
        // update the current tab's tag (or change the URL tracked by background).
        if (state.tabs[tabId]?.url !== message.url) return;
        await runDomTagging(tabId);
      })
      .catch(() => {});
    return false;
  }

  if (message?.type === 'CONTENT_FULLSCREEN_CHANGED' && sender.tab?.id) {
    if (message.fullscreen) {
      ensureInitialized()
        .then(() => closeSidePanelForFullscreen(sender.tab!.id!, sender.tab!.windowId))
        .catch(() => {});
    }
    return false;
  }

  if (message?.type === 'CONTENT_ROUTE_CHANGED' && sender.tab?.id) {
    ensureInitialized()
      .then(async () => {
        const tabId = sender.tab!.id!;
        const node = state.tabs[tabId];
        if (node && typeof message.url === 'string' && message.url && node.url !== message.url) {
          duplicatedInheritedTags.delete(tabId);
          node.url = message.url;
          if (!node.manualTag) {
            node.autoTag = isTrackableUrl(node.url)
              ? evaluateTagRules(node.url, node.title, state.settings.tagRules)
              : null;
          }
          persistAndBroadcast();
        }
        await runDomTagging(tabId);
      })
      .catch(() => {});
    return false;
  }

  if (message?.type === 'AI_PAGE_ACTIVITY') {
    if (sender.tab?.id && sender.frameId === 0 && sender.url === message.url && !sender.tab.incognito) {
      const id = sender.tab.id;
      void ensureInitialized().then(() => {
        const tab = state.tabs[id];
        if (tab?.url === message.url) trackActivity(tab, state.settings,
          Math.min(60, Math.max(0, Number(message.seconds) || 0)), message.visit === true);
      });
    }
    return false;
  }
  if (['PREVIEW_COMBINED','CANCEL_COMBINED','APPLY_COMBINED','REPAIR_GROUPS','PREVIEW_AI_CLEANUP','PREVIEW_AI_ORGANIZE_WORKSPACE','APPLY_AI_UNGROUPED',
      'APPLY_AI_ORGANIZE_WORKSPACE','EXECUTE_WORKSPACE_CLEANUP','CLEAR_AI_CONTEXT',
      'AI_NAME_VIRTUAL_TAB','AI_SEMANTIC_SEARCH','TEST_AI_CONNECTION','GET_AI_USAGE','RESET_AI_USAGE','OPEN_SNAPSHOT_URL']
      .includes(message?.type) && !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
  handleMessage(message as RuntimeMessage, source)
    .then((res) => sendResponse(res))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true;
});
