import { migrateAiProvider, recommendedAiProvider } from './aiProvider';
import { tr } from './i18n';
import { DEFAULT_EXPANDED_WORKSPACES, workspaceLimit } from './workspaceExpansion';
import { DEFAULT_EXPANDED_TREES, treeLimit } from './treeExpansion';
import { normalizeMotionCurves } from './motionCurves';
import { ANIMATION_SPEED, animationSpeed } from './animationSpeed';
import { toolbarOrder, DEFAULT_SEARCH_WIDTH, DEFAULT_TOOLBAR } from './toolbar';
import {
  evaluateTagRules,
  TAG_RULE_CATALOG_VERSION,
  DEFAULT_SMART_GROUP_RULES,
  DEFAULT_TAG_RULES,
  deriveSmartGroupRulesFromTagRules,
  LEGACY_ONES_ISSUE_URL_PATTERN,
  ONES_ISSUE_TYPE_DOM_SELECTOR,
  ONES_ISSUE_URL_PATTERN,
} from './tagEngine';
import type { AppState, PanelWidget, Settings, TagRule, Workspace } from './types';
import { workspaceTodoView } from './workspaceTodos';
import { normalizePanelOrder, sanitizeWidget } from './widgets';
import { mergeDomainRules, sanitizeDomainTagging } from './domainTagging';
import { isValidTagEmojiId, MAX_RECENT_TAG_EMOJIS } from './tagEmojis';
import {
  clampPercent,
  DEFAULT_ORIGIN_RAIL_OPACITY,
  DEFAULT_VISIT_TRAIL_OPACITY,
} from './treeColors';

// Only retire known built-ins. Custom rules and previously enabled presets stay in place.
const RETIRED_TAG_RULE_IDS = new Set([
  'rule-ones-subtask', 'rule-github-pr', 'rule-gitlab-mr', 'rule-code-issue', 'rule-code-release',
  'rule-code-ci', 'rule-figjam', 'rule-tech-docs', 'rule-tech-community', 'rule-deployment',
  'rule-cloud-services', 'rule-design-tools', 'rule-design-inspiration', 'rule-image-assets',
  'rule-creator-studio', 'rule-office-sheets', 'rule-office-slides', 'rule-office-calendar',
  'rule-office-document', 'rule-ai-chat', 'rule-ai-creation', 'rule-model-resources',
  'rule-online-docs', 'rule-project-management', 'rule-video', 'rule-music-podcasts',
  'rule-social-community', 'rule-qa-encyclopedia', 'rule-news', 'rule-search',
  'rule-shopping', 'rule-email', 'rule-learning', 'rule-jobs', 'rule-travel-maps',
]);

function migrateTagRules(rules: TagRule[]): TagRule[] {
  return rules.map((rule) => {
    if (
      rule.id === 'rule-ones-bug' ||
      rule.id === 'rule-ones-subtask' ||
      rule.id === 'rule-ones-req'
    ) {
      const nextUrlPattern =
        rule.urlPattern === LEGACY_ONES_ISSUE_URL_PATTERN
          ? ONES_ISSUE_URL_PATTERN
          : rule.urlPattern;
      const nextDomSelector =
        !rule.domSelector || !rule.domSelector.trim()
          ? ONES_ISSUE_TYPE_DOM_SELECTOR
          : rule.domSelector;
      if (nextUrlPattern !== rule.urlPattern || nextDomSelector !== rule.domSelector) {
        return { ...rule, urlPattern: nextUrlPattern, domSelector: nextDomSelector };
      }
    }
    return { ...rule };
  });
}

export const STORAGE_KEY = 'tabspace_state_v1';

export function createDefaultSettings(): Settings {
  return {
    theme: 'system',
    toolbarOrder: [...DEFAULT_TOOLBAR],
    toolbarSearchWidth: DEFAULT_SEARCH_WIDTH,
    toolbarSearchHidden: false,
    toolbarSearchIndex: 0,
    ungroupedAppearance: {},
    recentVisitRipples: true,
    originRailEnabled: true,
    originRailOpacity: DEFAULT_ORIGIN_RAIL_OPACITY,
    visitTrailOpacity: DEFAULT_VISIT_TRAIL_OPACITY,
    iconHoverEnabled: true,
    motionCurves: {},
    treeExpandSpeed: ANIMATION_SPEED.defaultValue,
    treeCollapseSpeed: ANIMATION_SPEED.defaultValue,
    tabRemovalSpeed: ANIMATION_SPEED.defaultValue,
    newWorkspaceTabFirst: true,
    newChildFirst: true,
    autoLocateOnBackgroundChild: true,
    newSiblingAfterCurrent: true,
    newBlankTabFollowWorkspace: true,
    closeTabReturnToPrevious: true,
    dragTabToNewWindow: true,
    panelAutoMultiColumn: true,
    tabHoverDetails: true,
    limitExpandedWorkspaces: true,
    maxExpandedWorkspaces: DEFAULT_EXPANDED_WORKSPACES,
    limitExpandedTrees: true,
    maxExpandedTrees: DEFAULT_EXPANDED_TREES,
    autoHideSidePanelOnFullscreen: true,
    analyticsEnabled: true,
    smartGroupEnabled: false,
    smartGroupThreshold: 2,
    dedupEnabled: false,
    dedupNormalizeUrl: true,
    cleanupNormalizeUrl: true,
    todoReminderEnabled: true,
    todoReminderLeadMinutes: 15,
    cleanupStaleDays: 7,
    aiEnabled: true,
    aiProvider: recommendedAiProvider(),
    aiProviderAuto: true,
    aiBaseUrl: '',
    aiModel: '',
    deepseekApiKey: '',
    cleanupUseAi: true,
    aiReading: 'deep',
    aiExcludedSites: '',
    organizeUseAi: true,
    organizeMoveToWorkspaces: false,
    aiReadPageHeading: true,
    aiAutoNameVirtualTab: true,
    aiOrganizeVirtualFolder: true,
    aiSemanticSearch: true,
    tagRuleFormat: 2,
    tagRuleCatalogVersion: TAG_RULE_CATALOG_VERSION,
    tagRules: DEFAULT_TAG_RULES.map((rule) => ({ ...rule, matchMode: 'legacy' })),
    smartGroupRules: DEFAULT_SMART_GROUP_RULES,
  };
}

export function createInitialState(): AppState {
  return {
    version: 1,
    workspaces: [],
    widgets: [],
    panelOrder: [],
    tabs: {},
    windows: [],
    settings: createDefaultSettings(),
    recentTagEmojis: [],
  };
}

function isDefaultBilibiliRule(rule: TagRule): boolean {
  return (
    rule.id === 'rule-bilibili' &&
    rule.name === '哔哩哔哩' &&
    rule.urlPattern === 'bilibili\\.com' &&
    !rule.titlePattern?.trim() &&
    !rule.domSelector?.trim() &&
    !rule.domTextPattern?.trim()
  );
}

export function migrateSettings(saved: Partial<Settings>): Settings {
  const defaults = createDefaultSettings();
  // The old local-only display switch never authorizes remote title requests.
  const { simplifyTabTitles: _legacy, ...current } = saved as Partial<Settings> & { simplifyTabTitles?: boolean };
  // A schema upgrade must not re-run catalog pruning on the user's installed list.
  const upgrading = Array.isArray(saved.tagRules) && (saved.tagRuleFormat ?? 1) < 2;
  const savedVersion = upgrading ? TAG_RULE_CATALOG_VERSION : saved.tagRuleCatalogVersion ?? 0;
  const tagRules = upgrading
    ? saved.tagRules!.map(rule => ({ ...rule, matchMode: rule.matchMode ?? 'legacy' as const }))
    : Array.isArray(saved.tagRules) ? (savedVersion < 4 ? migrateTagRules(saved.tagRules) : saved.tagRules.map(rule => ({ ...rule }))) : defaults.tagRules;
  const retired = new Set<string>();
  if (savedVersion < 3) {
    for (const rule of tagRules) {
      if (!rule.enabled && RETIRED_TAG_RULE_IDS.has(rule.id)) retired.add(rule.id);
    }
  }
  if (savedVersion < 4) {
    for (const rule of tagRules) {
      if (isDefaultBilibiliRule(rule)) retired.add(rule.id);
    }
  }
  const keptRules = tagRules.filter((rule) => !retired.has(rule.id));
  const smartGroupRules = Array.isArray(saved.smartGroupRules)
    ? saved.smartGroupRules
        .map((group) => ({
          ...group,
          tagRuleIds: group.tagRuleIds.filter((id) => !retired.has(id)),
        }))
        .filter((group) => !(savedVersion < 4 && group.id === 'sg-bilibili' && group.tagRuleIds.length === 0))
    : Array.isArray(saved.tagRules)
      ? deriveSmartGroupRulesFromTagRules(keptRules)
      : defaults.smartGroupRules;

  return {
    ...defaults,
    ...current,
    newWorkspaceTabFirst: saved.newWorkspaceTabFirst !== false,
    newChildFirst: saved.newChildFirst !== false,
    autoLocateOnBackgroundChild: saved.autoLocateOnBackgroundChild !== false,
    newSiblingAfterCurrent: saved.newSiblingAfterCurrent !== false,
    newBlankTabFollowWorkspace: saved.newBlankTabFollowWorkspace !== false,
    closeTabReturnToPrevious: saved.closeTabReturnToPrevious !== false,
    dragTabToNewWindow: saved.dragTabToNewWindow !== false,
    panelAutoMultiColumn: saved.panelAutoMultiColumn !== false,
    tabHoverDetails: saved.tabHoverDetails !== false,
    limitExpandedWorkspaces: saved.limitExpandedWorkspaces !== false,
    limitExpandedTrees: saved.limitExpandedTrees !== false,
    analyticsEnabled: saved.analyticsEnabled !== false,
    maxExpandedWorkspaces: workspaceLimit(saved.maxExpandedWorkspaces),
    maxExpandedTrees: treeLimit(saved.maxExpandedTrees),
    toolbarOrder: toolbarOrder(saved.toolbarOrder),
    toolbarSearchWidth: clampPercent(saved.toolbarSearchWidth, DEFAULT_SEARCH_WIDTH),
    toolbarSearchHidden: saved.toolbarSearchHidden === true,
    toolbarSearchIndex: Number.isSafeInteger(saved.toolbarSearchIndex) && saved.toolbarSearchIndex! >= 0
      ? saved.toolbarSearchIndex : 0,
    originRailOpacity: clampPercent(saved.originRailOpacity, defaults.originRailOpacity!),
    visitTrailOpacity: clampPercent(saved.visitTrailOpacity, defaults.visitTrailOpacity!),
    iconHoverEnabled: saved.iconHoverEnabled !== false,
    motionCurves: normalizeMotionCurves(saved.motionCurves),
    treeExpandSpeed: animationSpeed(saved.treeExpandSpeed),
    treeCollapseSpeed: animationSpeed(saved.treeCollapseSpeed),
    tabRemovalSpeed: animationSpeed(saved.tabRemovalSpeed),
    cleanupNormalizeUrl:
      typeof saved.cleanupNormalizeUrl === 'boolean'
        ? saved.cleanupNormalizeUrl
        : typeof saved.dedupNormalizeUrl === 'boolean'
          ? saved.dedupNormalizeUrl
          : defaults.cleanupNormalizeUrl,
    cleanupStaleDays:
      typeof saved.cleanupStaleDays === 'number' && saved.cleanupStaleDays >= 1
        ? Math.min(90, Math.round(saved.cleanupStaleDays))
        : defaults.cleanupStaleDays,
    aiEnabled: saved.aiEnabled !== false,
    ...migrateAiProvider(saved),
    aiBaseUrl: typeof saved.aiBaseUrl === 'string' ? saved.aiBaseUrl.trim() : '',
    aiModel: typeof saved.aiModel === 'string' ? saved.aiModel.trim() : '',
    deepseekApiKey: typeof saved.deepseekApiKey === 'string' ? saved.deepseekApiKey : '',
    cleanupUseAi:
      typeof saved.cleanupUseAi === 'boolean'
        ? saved.cleanupUseAi
        : defaults.cleanupUseAi,
    aiReading: saved.aiReading === 'standard' ? 'standard' : 'deep',
    aiExcludedSites: typeof saved.aiExcludedSites === 'string' ? saved.aiExcludedSites : '',
    organizeUseAi:
      typeof saved.organizeUseAi === 'boolean'
        ? saved.organizeUseAi
        : defaults.organizeUseAi,
    organizeMoveToWorkspaces:
      typeof saved.organizeMoveToWorkspaces === 'boolean'
        ? saved.organizeMoveToWorkspaces
        : defaults.organizeMoveToWorkspaces,
    aiReadPageHeading:
      typeof saved.aiReadPageHeading === 'boolean'
        ? saved.aiReadPageHeading
        : defaults.aiReadPageHeading,
    aiAutoNameVirtualTab:
      typeof saved.aiAutoNameVirtualTab === 'boolean'
        ? saved.aiAutoNameVirtualTab
        : defaults.aiAutoNameVirtualTab,
    aiOrganizeVirtualFolder:
      typeof saved.aiOrganizeVirtualFolder === 'boolean'
        ? saved.aiOrganizeVirtualFolder
        : defaults.aiOrganizeVirtualFolder,
    aiSemanticSearch:
      typeof saved.aiSemanticSearch === 'boolean'
        ? saved.aiSemanticSearch
        : defaults.aiSemanticSearch,
    tagRuleFormat: Math.max(saved.tagRuleFormat ?? 1, 2),
    tagRuleCatalogVersion: Math.max(saved.tagRuleCatalogVersion ?? 0, TAG_RULE_CATALOG_VERSION),
    tagRules: keptRules,
    smartGroupRules,
  };
}

export function migrateWorkspace({ archiveRestore, ...workspace }: Workspace & { archiveRestore?: unknown }): Workspace {
  return { ...workspace, ...workspaceTodoView(workspace) };
}

// Remove the retired extension-only position lock from data written by older versions.
function removeRetiredPositionLock(tab: unknown): void {
  if (!tab || typeof tab !== 'object' || Array.isArray(tab)) return;
  delete (tab as { positionPinned?: unknown }).positionPinned;
}

function removeRetiredPositionLocks(tabs: unknown): void {
  if (!Array.isArray(tabs)) return;
  for (const tab of tabs) removeRetiredPositionLock(tab);
}

export async function backupTagRules(settings: Partial<Settings>, reason: 'migration' | 'reset') {
  const { tagRules, smartGroupRules, tagRuleFormat, tagRuleCatalogVersion } = settings;
  await chrome.storage.local.set({ ['tabspace_tags_before_' + reason]: {
    createdAt: Date.now(), tagRules, smartGroupRules, tagRuleFormat, tagRuleCatalogVersion,
  } });
}

async function loadSettings(saved: Partial<Settings>) {
  if (!Array.isArray(saved.tagRules) || (saved.tagRuleFormat ?? 1) >= 2) return migrateSettings(saved);
  // Do not touch the original state until the backup succeeds. The normal ordered
  // state writer commits the complete new format with its version in one record.
  try {
    await backupTagRules(saved, 'migration');
    return migrateSettings(saved);
  } catch {
    return { ...createDefaultSettings(), ...saved, tagRuleFormat: 1 };
  }
}

// Commit the old labels and the upgraded state together. A failed write can retry both.
const domainBackups = new WeakMap<AppState, object>();

export async function loadAppState(): Promise<AppState> {
  const res = await chrome.storage.local.get(STORAGE_KEY);
  if (res[STORAGE_KEY] === undefined) return createInitialState();
  if (!res[STORAGE_KEY] || typeof res[STORAGE_KEY] !== 'object' || Array.isArray(res[STORAGE_KEY])) {
    throw new Error(tr("无法读取已保存的 TwigDesk 数据，原数据未改动。"));
  }
  const saved = res[STORAGE_KEY] as Partial<AppState>;

  if ((saved.workspaces !== undefined && !Array.isArray(saved.workspaces)) ||
      (saved.tabs !== undefined && (!saved.tabs || typeof saved.tabs !== 'object' || Array.isArray(saved.tabs)))) {
    throw new Error(tr("无法读取已保存的工作区或标签页，原数据未改动。"));
  }

  const workspaces = Array.isArray(saved.workspaces)
    ? saved.workspaces.map((w) => ({
        ...migrateWorkspace(w),
        windowId: typeof w.windowId === 'number' ? w.windowId : null,
        todos: Array.isArray(w.todos) ? w.todos : [],
        dividers: Array.isArray(w.dividers) ? w.dividers : [],
        rootOrder: Array.isArray(w.rootOrder) ? w.rootOrder : [],
      }))
    : [];

  const widgets: PanelWidget[] = Array.isArray(saved.widgets)
    ? saved.widgets
        .map((w) => sanitizeWidget(w))
        .filter((w): w is PanelWidget => Boolean(w))
    : [];

  const panelOrder = normalizePanelOrder(saved.panelOrder, workspaces, widgets);

  const settings = await loadSettings(saved.settings ?? {});
  const upgraded = mergeDomainRules(settings, saved.domainTagging);
  const state: AppState = {
    version: 1,
    workspaces,
    defaultWorkspaces: saved.defaultWorkspaces?.map(ws => ({
      ...migrateWorkspace(ws), chromeGroupId: null, rootOrder: [], dividers: ws.dividers ?? [],
    })),
    expansionWindowIds: Array.isArray(saved.expansionWindowIds) ? saved.expansionWindowIds.filter(Number.isInteger) : [],
    expandedWorkspaceIds: Array.isArray(saved.expandedWorkspaceIds) ? saved.expandedWorkspaceIds : [],
    expandedTreeIds: Array.isArray(saved.expandedTreeIds)
      ? saved.expandedTreeIds.filter(Number.isSafeInteger)
      : [],
    widgets,
    panelOrder,
    tabs: saved.tabs && typeof saved.tabs === 'object' ? saved.tabs : {},
    ungroupedRecoveryTabs: Array.isArray(saved.ungroupedRecoveryTabs) ? saved.ungroupedRecoveryTabs : undefined,
    windows: [],
    ...(Array.isArray(saved.archives) && saved.archives.length ? { archives: saved.archives } : {}),
    snapshotRestores: saved.snapshotRestores && typeof saved.snapshotRestores === 'object' && !Array.isArray(saved.snapshotRestores) ? saved.snapshotRestores : undefined,
    settings: upgraded,
    recentTagEmojis: Array.isArray(saved.recentTagEmojis)
      ? saved.recentTagEmojis.filter(isValidTagEmojiId).slice(0, MAX_RECENT_TAG_EMOJIS)
      : [],
  };
  for (const workspace of state.workspaces) removeRetiredPositionLocks(workspace.recoveryTabs);
  for (const workspace of state.defaultWorkspaces ?? []) removeRetiredPositionLocks(workspace.recoveryTabs);
  for (const tab of Object.values(state.tabs)) removeRetiredPositionLock(tab);
  removeRetiredPositionLocks(state.ungroupedRecoveryTabs);
  if (upgraded !== settings) {
    const legacy = sanitizeDomainTagging(saved.domainTagging);
    domainBackups.set(state, {
      createdAt: Date.now(), domainTagging: legacy,
      tagRules: settings.tagRules, smartGroupRules: settings.smartGroupRules,
    });
    const migrated = upgraded.tagRules.slice(0, Object.keys(legacy.hosts).length);
    for (const tab of Object.values(state.tabs)) {
      if (tab) tab.autoTag = evaluateTagRules(tab.url, tab.title, migrated) ?? tab.autoTag;
    }
  }
  for (const tab of Object.values(state.tabs)) if (tab?.domainTag !== undefined) delete tab.domainTag;
  return state;
}

let pendingSave: Promise<void> = Promise.resolve();
export function saveAppState(state: AppState, onWrite?: () => void): Promise<void> {
  // Capture now, then write in call order. A delayed older browser event must
  // never finish after a newer close/move and put the old layout back on disk.
  const snapshot = JSON.parse(JSON.stringify(state)) as AppState;
  delete snapshot.persistenceError;
  delete snapshot.snapshotError;
  const write = pendingSave.then(() => {
    onWrite?.();
    const backup = domainBackups.get(state);
    if (!backup) return chrome.storage.local.set({ [STORAGE_KEY]: snapshot });
    return chrome.storage.local.set({ [STORAGE_KEY]: snapshot, tabspace_tags_before_domain_merge: backup })
      .then(() => { domainBackups.delete(state); });
  });
  pendingSave = write.catch(() => {});
  return write;
}
