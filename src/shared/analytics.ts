import { FEEDBACK_GATEWAY, postWithFallback } from './feedbackTransport';
import { isEventUuid, allowedProperty, knownEvent, STORE_EXTENSION_ID, isStoreVersion } from '../../feedback-worker/analyticsSchema.mjs';
import { aiProviderFor, recommendedAiProvider } from './aiProvider';
import { resolveAiConfig } from './aiClient';
import { isMockRuntimeActive } from './runtime';
import type { AppState, RuntimeMessage, Settings } from './types';

export const ANALYTICS_ENDPOINT = FEEDBACK_GATEWAY + '/analytics';
export const ANALYTICS_META_KEY = 'twigdesk_analytics_meta_v1';
export const ANALYTICS_QUEUE_KEY = 'twigdesk_analytics_queue_v1';
export const ANALYTICS_ALARM_NAME = 'twigdesk-analytics-flush';
export const ANALYTICS_FLUSH_INTERVAL_MINUTES = 10;

const MAX_QUEUE_SIZE = 100;
const MAX_BATCH_SIZE = 50;
const AUTO_FLUSH_THRESHOLD = 15;
const MAX_EVENT_AGE_MS = 7 * 86400000;
const MAX_PROPS = 24;
const BASE_RETRY_MS = 30_000;
const MAX_RETRY_MS = 60 * 60_000;

const INSTALL_ID_PATTERN = /^[a-f0-9]{32}$/;
export type AnalyticsSource = 'background' | 'sidepanel' | 'options';
export type AnalyticsPropValue = string | number | boolean;
export type AnalyticsProps = Record<string, AnalyticsPropValue | undefined>;

export interface QueuedAnalyticsEvent {
  id: string;
  event: string;
  timestamp: string;
  properties: Record<string, AnalyticsPropValue>;
}

export interface AnalyticsMeta {
  installId: string;
  lastActiveDay?: string;
  nextRetryAt?: number;
  consecutiveFailures?: number;
}

export interface AnalyticsStorageAdapter {
  get: (keys: string | string[]) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
  remove: (keys: string | string[]) => Promise<void>;
}

export interface AnalyticsControllerDeps {
  storage?: AnalyticsStorageAdapter;
  fetchFn?: typeof fetch;
  now?: () => number;
  isEnabled: () => boolean;
  endpoint?: string;
  getVersion?: () => string;
  storeInstall?: Promise<boolean>;
  getUserAgent?: () => string;
  getLocale?: () => string;
  debounceMs?: number;
}

export interface FlushResult {
  sent: number;
  skipped?: 'disabled' | 'backoff' | 'empty';
  status?: number;
}

export function bucketCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count <= 3) return '1-3';
  if (count <= 10) return '4-10';
  if (count <= 30) return '11-30';
  if (count <= 80) return '31-80';
  return '81+';
}

export function localDayKey(now = Date.now()): string {
  const date = new Date(now);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function matchesStoreInstall(info: Pick<chrome.management.ExtensionInfo, 'id' | 'installType' | 'updateUrl' | 'version'>): boolean {
  return info.id === STORE_EXTENSION_ID && info.installType === 'normal'
    && info.updateUrl === 'https://clients2.google.com/service/update2/crx'
    && isStoreVersion(info.version);
}

// Installation metadata is stable for the lifetime of an extension context.
let storeCheck: Promise<boolean> | undefined;
export function isOfficialStoreInstall(): Promise<boolean> {
  return storeCheck ??= (async () => {
    try {
      return matchesStoreInstall(await chrome.management.getSelf());
    } catch {
      return false;
    }
  })();
}

function detectEnvironmentProps(
  source: AnalyticsSource,
  options?: {
    version?: string;
    userAgent?: string;
    locale?: string;
  },
): Record<string, AnalyticsPropValue> {
  const ua = options?.userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const os = /Mac OS|Macintosh/i.test(ua)
    ? 'macOS'
    : /Windows/i.test(ua)
      ? 'Windows'
      : /CrOS/i.test(ua)
        ? 'ChromeOS'
        : /Linux/i.test(ua)
          ? 'Linux'
          : 'Other';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua)
      ? 'Chrome'
      : 'Chromium';
  const rawLocale = options?.locale ?? (typeof navigator !== 'undefined' ? navigator.language : '');
  const locale = rawLocale ? rawLocale.slice(0, 16) : 'unknown';
  const manifest = typeof chrome !== 'undefined' && chrome.runtime?.getManifest
    ? chrome.runtime.getManifest()
    : undefined;
  const version = options?.version ?? manifest?.version ?? 'dev';

  return {
    app_version: version,
    channel: 'store',
    os,
    browser,
    locale,
    source,
  };
}

export function sanitizeAnalyticsEvent(
  event: string,
  props: AnalyticsProps = {},
  now = Date.now(),
  id: string = crypto.randomUUID(),
): QueuedAnalyticsEvent | null {
  if (!knownEvent(event)) return null;
  const cleanProps: Record<string, AnalyticsPropValue> = {};
  for (const [key, value] of Object.entries(props)) {
    if (value !== undefined && allowedProperty(event, key, value)) cleanProps[key] = value;
    if (Object.keys(cleanProps).length >= MAX_PROPS) break;
  }
  return {
    id,
    event,
    timestamp: new Date(now).toISOString(),
    properties: cleanProps,
  };
}

function generateInstallId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replaceAll('-', '');
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function defaultStorageAdapter(): AnalyticsStorageAdapter | null {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return null;
  return {
    get: keys => chrome.storage.local.get(keys),
    set: items => chrome.storage.local.set(items),
    remove: keys => chrome.storage.local.remove(keys),
  };
}

function pruneQueue(raw: unknown, now: number): QueuedAnalyticsEvent[] {
  if (!Array.isArray(raw)) return [];
  const cutoff = now - MAX_EVENT_AGE_MS;
  const kept: QueuedAnalyticsEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Partial<QueuedAnalyticsEvent>;
    if (typeof candidate.event !== 'string' || !knownEvent(candidate.event)) continue;
    const ts = typeof candidate.timestamp === 'string' ? Date.parse(candidate.timestamp) : NaN;
    if (!Number.isFinite(ts) || ts < cutoff) continue;
    if (!candidate.properties || typeof candidate.properties !== 'object' || Array.isArray(candidate.properties)) continue;
    if (candidate.properties.channel !== 'store' || !isStoreVersion(candidate.properties.app_version)) continue;
    const entry = sanitizeAnalyticsEvent(candidate.event, candidate.properties, ts, isEventUuid(candidate.id) ? candidate.id : undefined);
    if (entry) kept.push(entry);
  }
  return kept.length > MAX_QUEUE_SIZE ? kept.slice(-MAX_QUEUE_SIZE) : kept;
}

export function createAnalyticsController(deps: AnalyticsControllerDeps) {
  const storeInstall = deps.storeInstall ?? isOfficialStoreInstall();
  const endpoint = deps.endpoint ?? ANALYTICS_ENDPOINT;
  const nowFn = deps.now ?? (() => Date.now());
  const debounceMs = deps.debounceMs ?? 15_000;
  let lock: Promise<unknown> = Promise.resolve();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<FlushResult> | undefined;
  let generation = 0;
  let cachedActiveDay: string | undefined;

  const getStorage = () => deps.storage ?? defaultStorageAdapter();
  const getFetch = () => deps.fetchFn ?? (typeof fetch === 'function' ? fetch : undefined);

  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = lock.then(task, task);
    lock = next.catch(() => {});
    return next;
  }

  async function readMeta(storage: AnalyticsStorageAdapter): Promise<AnalyticsMeta> {
    const data = await storage.get(ANALYTICS_META_KEY);
    const saved = data[ANALYTICS_META_KEY] as Partial<AnalyticsMeta> | undefined;
    if (saved && typeof saved.installId === 'string' && INSTALL_ID_PATTERN.test(saved.installId)) {
      return {
        installId: saved.installId,
        lastActiveDay: typeof saved.lastActiveDay === 'string' ? saved.lastActiveDay : undefined,
        nextRetryAt: typeof saved.nextRetryAt === 'number' && Number.isFinite(saved.nextRetryAt) ? saved.nextRetryAt : undefined,
        consecutiveFailures: typeof saved.consecutiveFailures === 'number' && saved.consecutiveFailures > 0 ? saved.consecutiveFailures : 0,
      };
    }
    const fresh: AnalyticsMeta = { installId: generateInstallId() };
    await storage.set({ [ANALYTICS_META_KEY]: fresh });
    return fresh;
  }

  function scheduleDebouncedFlush() {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush().catch(() => {});
    }, debounceMs);
  }

  function cancelDebouncedFlush() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  }

  async function track(
    event: string,
    props: AnalyticsProps = {},
    source: AnalyticsSource = 'background',
    options?: { immediate?: boolean },
  ): Promise<boolean> {
    if (!await storeInstall || !deps.isEnabled()) return false;
    const storage = getStorage();
    if (!storage) return false;

    const now = nowFn();
    const envProps = detectEnvironmentProps(source, {
      version: deps.getVersion?.(),
      userAgent: deps.getUserAgent?.(),
      locale: deps.getLocale?.(),
    });
    const entry = sanitizeAnalyticsEvent(event, { ...props, ...envProps }, now);
    if (!entry) return false;

    let shouldFlushNow = false;
    let shouldDebounce = false;

    const recorded = await serialize(async () => {
      if (!deps.isEnabled()) return false;
      await readMeta(storage);
      const saved = await storage.get(ANALYTICS_QUEUE_KEY);
      const queue = pruneQueue(saved[ANALYTICS_QUEUE_KEY], now);
      queue.push(entry);
      const trimmed = queue.length > MAX_QUEUE_SIZE ? queue.slice(-MAX_QUEUE_SIZE) : queue;
      await storage.set({ [ANALYTICS_QUEUE_KEY]: trimmed });
      if (trimmed.length >= AUTO_FLUSH_THRESHOLD) {
        shouldFlushNow = true;
      } else if (options?.immediate) {
        shouldDebounce = true;
      }
      return true;
    });

    if (shouldFlushNow) {
      cancelDebouncedFlush();
      void flush().catch(() => {});
    } else if (shouldDebounce) {
      scheduleDebouncedFlush();
    }
    return recorded;
  }

  async function trackDailyActive(state: AppState): Promise<boolean> {
    if (!await storeInstall || !deps.isEnabled()) return false;
    const storage = getStorage();
    if (!storage) return false;

    const now = nowFn();
    const today = localDayKey(now);
    if (cachedActiveDay === today) return false;
    let recorded = false;

    await serialize(async () => {
      if (!deps.isEnabled()) return;
      const meta = await readMeta(storage);
      if (meta.lastActiveDay === today) {
        cachedActiveDay = today;
        return;
      }

      const envProps = detectEnvironmentProps('background', {
        version: deps.getVersion?.(),
        userAgent: deps.getUserAgent?.(),
        locale: deps.getLocale?.(),
      });
      const entry = sanitizeAnalyticsEvent(
        'daily_active',
        {
          ...envProps,
          workspace_bucket: bucketCount(state.workspaces.length),
          tab_bucket: bucketCount(Object.keys(state.tabs).length),
          widget_bucket: bucketCount(state.widgets.length),
          theme: state.settings.theme,
          dedup_enabled: Boolean(state.settings.dedupEnabled),
          smart_group_enabled: Boolean(state.settings.smartGroupEnabled),
          ai_configured: resolveAiConfig(state.settings).configured,
          ai_provider: aiProviderFor(state.settings),
        },
        now,
      );
      if (!entry) return;

      const saved = await storage.get(ANALYTICS_QUEUE_KEY);
      const queue = pruneQueue(saved[ANALYTICS_QUEUE_KEY], now);
      queue.push(entry);
      const trimmed = queue.length > MAX_QUEUE_SIZE ? queue.slice(-MAX_QUEUE_SIZE) : queue;
      await storage.set({
        [ANALYTICS_META_KEY]: { ...meta, lastActiveDay: today },
        [ANALYTICS_QUEUE_KEY]: trimmed,
      });
      cachedActiveDay = today;
      recorded = true;
    });

    if (recorded) scheduleDebouncedFlush();
    return recorded;
  }

  async function clearQueue(): Promise<void> {
    generation++;
    cancelDebouncedFlush();
    const storage = getStorage();
    if (!storage) return;
    await serialize(async () => {
      await storage.remove(ANALYTICS_QUEUE_KEY);
    });
  }

  function flush(force = false): Promise<FlushResult> {
    // Alarms and concurrent producers can all hit the threshold during one POST.
    return inFlight ??= drain(force, generation).finally(() => { inFlight = undefined; });
  }

  async function drain(force: boolean, epoch: number): Promise<FlushResult> {
    cancelDebouncedFlush();
    const storage = getStorage();
    if (!storage) return { sent: 0, skipped: 'empty' };

    if (!await storeInstall || !deps.isEnabled()) {
      await clearQueue();
      return { sent: 0, skipped: 'disabled' };
    }

    const fetchFn = getFetch();
    if (!fetchFn) return { sent: 0, skipped: 'empty' };

    let totalSent = 0;

    while (true) {
      const now = nowFn();
      const prepared = await serialize(async () => {
        if (!deps.isEnabled()) {
          await storage.remove(ANALYTICS_QUEUE_KEY);
          return { skip: 'disabled' as const };
        }
        const meta = await readMeta(storage);
        if (!force && meta.nextRetryAt && now < meta.nextRetryAt) {
          return { skip: 'backoff' as const };
        }
        const saved = await storage.get(ANALYTICS_QUEUE_KEY);
        const queue = pruneQueue(saved[ANALYTICS_QUEUE_KEY], now);
        if (queue.length === 0) {
          if (saved[ANALYTICS_QUEUE_KEY] !== undefined) {
            await storage.remove(ANALYTICS_QUEUE_KEY);
          }
          return { skip: 'empty' as const };
        }
        // Persist generated IDs on queues written by earlier versions.
        if ((saved[ANALYTICS_QUEUE_KEY] as QueuedAnalyticsEvent[]).some(item => !isEventUuid(item?.id))) {
          await storage.set({ [ANALYTICS_QUEUE_KEY]: queue });
        }
        return {
          installId: meta.installId,
          batch: queue.slice(0, MAX_BATCH_SIZE),
        };
      });

      if ('skip' in prepared) {
        return totalSent > 0 ? { sent: totalSent } : { sent: 0, skipped: prepared.skip };
      }

      if (epoch !== generation || !deps.isEnabled()) return { sent: totalSent, skipped: 'disabled' };
      let status = 0;
      let ok = false;
      try {
        const result = await postWithFallback({
          path: '/analytics', endpoint, fetchFn,
          canRetry: () => epoch === generation && deps.isEnabled(),
          body: JSON.stringify({
            distinct_id: prepared.installId,
            batch: prepared.batch.map(({ id, ...event }) => ({ ...event, uuid: id })),
          }),
          readReceipt(value) {
            const receipt = value as { ok?: boolean; accepted?: number } | null;
            return receipt?.ok === true && receipt.accepted === prepared.batch.length ? true : undefined;
          },
        });
        status = result.status;
        ok = result.receipt === true;
      } catch {
        status = 0;
        ok = false;
      }

      if (ok || status === 400 || status === 403 || status === 413 || status === 415) {
        if (ok) totalSent += prepared.batch.length;
        // While the network was pending the queue may have overflowed, expired,
        // or been cleared and repopulated. Only acknowledge this exact batch.
        const ids = new Set(prepared.batch.map(item => item.id));
        const more = await serialize(async () => {
          if (epoch !== generation || !deps.isEnabled()) return false;
          const saved = await storage.get(ANALYTICS_QUEUE_KEY);
          const remaining = pruneQueue(saved[ANALYTICS_QUEUE_KEY], nowFn()).filter(item => !ids.has(item.id));
          const meta = await readMeta(storage);
          await storage.set({
            [ANALYTICS_META_KEY]: { ...meta, nextRetryAt: undefined, consecutiveFailures: 0 },
            [ANALYTICS_QUEUE_KEY]: remaining,
          });
          if (!remaining.length) await storage.remove(ANALYTICS_QUEUE_KEY);
          return remaining.length > 0;
        });
        if (!more || !ok) return { sent: totalSent, status };
        continue;
      }

      // Transient network/rate-limit/server failure: keep events and back off exponentially.
      await serialize(async () => {
        if (epoch !== generation || !deps.isEnabled()) return;
        const meta = await readMeta(storage);
        const failures = (meta.consecutiveFailures ?? 0) + 1;
        const delay = Math.min(MAX_RETRY_MS, BASE_RETRY_MS * Math.pow(2, failures - 1));
        await storage.set({
          [ANALYTICS_META_KEY]: {
            ...meta,
            consecutiveFailures: failures,
            nextRetryAt: nowFn() + delay,
          },
        });
      });
      return { sent: totalSent, status };
    }
  }

  return {
    track,
    trackDailyActive,
    flush,
    clearQueue,
  };
}

// Compare only selected settings after a successful write. Never log the patch,
// text fields or slider movements (the editor also saves on each keystroke).
export function changedPreferences(before: Settings, after: Settings): AnalyticsProps {
  const fields = {
    organizeUseAi: 'organize_ai', organizeMoveToWorkspaces: 'organize_move_workspaces', cleanupUseAi: 'cleanup_ai', aiSemanticSearch: 'semantic_search',
    aiAutoNameVirtualTab: 'virtual_name', aiOrganizeVirtualFolder: 'virtual_folder',
    dedupEnabled: 'dedup', smartGroupEnabled: 'smart_group', panelAutoMultiColumn: 'columns',
    recentVisitRipples: 'visit_trail', originRailEnabled: 'origin_rail', limitExpandedWorkspaces: 'limit_expanded',
    theme: 'theme',
  } as const;
  const props: AnalyticsProps = {};
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    if (before[key] !== after[key] && after[key] !== undefined) props[fields[key]] = after[key];
  }
  if (before.toolbarSearchHidden !== after.toolbarSearchHidden || before.toolbarSearchIndex !== after.toolbarSearchIndex ||
      before.toolbarOrder?.join() !== after.toolbarOrder?.join()) props.toolbar_changed = true;
  if (before.tagRules.length !== after.tagRules.length) {
    props.tag_rules = after.tagRules.length > before.tagRules.length ? 'added' : 'removed';
  } else if (JSON.stringify(before.tagRules) !== JSON.stringify(after.tagRules)) props.tag_rules = 'edited';
  return props;
}

export type AnalyticsOutcome = {
  ok?: boolean; needsConsent?: unknown; needsApiKey?: boolean; snapshotBlocked?: boolean; stale?: boolean;
  changed?: boolean; partial?: boolean; repaired?: number; restored?: number; skipped?: number; closedCount?: number;
  added?: number; created?: number; groupCount?: number; workspaceIds?: string[]; missingImages?: unknown[];
  titlesUnavailable?: boolean; suggestions?: unknown[]; sections?: unknown[]; matches?: unknown[];
  plan?: { candidates?: unknown[] }; localOnly?: boolean;
};

const failures: Partial<Record<RuntimeMessage['type'], string>> = {
  CREATE_WORKSPACE: 'create_workspace', CREATE_WORKSPACE_WITH_TAB: 'create_workspace', DELETE_WORKSPACE: 'delete_workspace',
  MOVE_TAB: 'move_tab', QUICK_ORGANIZE_WORKSPACE: 'organize_apply',
  PREVIEW_AI_ORGANIZE_WORKSPACE: 'organize_preview', APPLY_AI_UNGROUPED: 'organize_apply', APPLY_AI_ORGANIZE_WORKSPACE: 'organize_apply',
  PREVIEW_AI_CLEANUP: 'cleanup_preview', PREVIEW_WORKSPACE_CLEANUP: 'cleanup_preview', EXECUTE_WORKSPACE_CLEANUP: 'cleanup_apply',
  TEST_AI_CONNECTION: 'connection', TEST_DEEPSEEK_CONNECTION: 'connection', AI_SEMANTIC_SEARCH: 'semantic_search',
  AI_NAME_VIRTUAL_TAB: 'virtual_name', CREATE_SNAPSHOT: 'snapshot', RESTORE_SNAPSHOT: 'restore',
  RECOVER_WORKSPACE_TABS: 'recover', RECOVER_UNGROUPED_TABS: 'recover', REPAIR_GROUPS: 'repair',
  IMPORT_STATE: 'import', IMPORT_SNAPSHOT_BACKUP: 'import', UNDO: 'undo', REDO: 'redo', RETRY_SAVE: 'save',
};

export type AnalyticsContext = {
  crossWorkspace?: boolean; virtualParent?: boolean; resumed?: boolean; provider?: string; previousSettings?: Settings;
};

export function analyticsForMessage(
  msg: RuntimeMessage, result: AnalyticsOutcome, phase?: string,
  context: AnalyticsContext = {},
): { event: string; props?: AnalyticsProps } | null {
  if (msg.type === 'CREATE_SNAPSHOT' && msg.scheduled) return null;
  const target = 'workspaceId' in msg && msg.workspaceId === null ? 'ungrouped' : 'workspace';
  const provider = msg.type === 'TEST_AI_CONNECTION' ? msg.provider ?? context.provider ?? recommendedAiProvider() : 'deepseek';
  if (result.needsConsent) {
    const feature = msg.type === 'AI_SEMANTIC_SEARCH' ? 'semanticSearch' : msg.type === 'PREVIEW_AI_CLEANUP' ? 'cleanup' : 'organize';
    return { event: 'ai_consent_required', props: { feature } };
  }
  if (result.needsApiKey) return null; // the UI records the configuration prompt
  if (!result.ok) {
    const operation = failures[msg.type];
    if (!operation) return null;
    const stage = result.snapshotBlocked ? 'snapshot' : phase === '保存' ? 'persistence'
      : result.stale || phase === '校验' || phase === '核对预览' ? 'validation' : 'execution';
    return { event: 'operation_failed', props: {
      operation, stage, partial: Boolean(result.closedCount || result.restored || result.workspaceIds?.length || result.partial),
      closed_bucket: result.closedCount === undefined ? undefined : bucketCount(result.closedCount),
      restored_bucket: result.restored === undefined ? undefined : bucketCount(result.restored),
      target: 'workspaceId' in msg || msg.type === 'APPLY_AI_UNGROUPED' ? (msg.type === 'APPLY_AI_UNGROUPED' ? 'ungrouped' : target) : undefined,
      provider: operation === 'connection' ? provider : undefined,
      use_ai: msg.type === 'EXECUTE_WORKSPACE_CLEANUP' ? Boolean(msg.aiActions)
        : operation.startsWith('organize_') || operation.startsWith('cleanup_') ? msg.type.includes('_AI_') : undefined,
    } };
  }
  switch (msg.type) {
    case 'UPDATE_SETTINGS': {
      if (!context.previousSettings) return null;
      const props = changedPreferences(context.previousSettings, msg.settings);
      return Object.keys(props).length ? { event: 'preferences_changed', props } : null;
    }
    case 'CREATE_WORKSPACE':
      return { event: 'workspace_created', props: { via: 'blank', with_new_tab: Boolean(msg.withNewTab) } };
    case 'CREATE_WORKSPACE_WITH_TAB':
      return { event: 'workspace_created', props: { via: 'from_tab' } };
    case 'DELETE_WORKSPACE':
      return { event: 'workspace_deleted', props: { close_tabs: Boolean(msg.closeTabs) } };
    case 'UPDATE_WORKSPACE': {
      const { name, color, activeTab, todosEnabled } = msg.patch;
      if (name === undefined && color === undefined && activeTab === undefined && todosEnabled === undefined) return null;
      return { event: 'workspace_updated', props: {
        renamed: name !== undefined, recolored: color !== undefined, view: activeTab, todos_enabled: todosEnabled,
      } };
    }
    case 'MOVE_WORKSPACE_TO_WINDOW': return { event: 'workspace_moved_window' };
    case 'REORDER_PANEL_ITEM': return { event: 'panel_reordered', props: { item: msg.item.kind } };
    case 'REORDER_WORKSPACE': return { event: 'panel_reordered', props: { item: 'workspace' } };
    case 'SET_ALL_WORKSPACES_COLLAPSED': return { event: 'all_collapsed_toggled', props: { collapsed: msg.collapsed } };
    case 'QUICK_ORGANIZE_WORKSPACE':
      return { event: 'workspace_organized', props: { mode: msg.mode ?? 'smart', changed: !!result.changed } };
    case 'PREVIEW_WORKSPACE_CLEANUP':
      return { event: 'workspace_cleanup_previewed', props: {
        target, candidate_bucket: bucketCount(result.plan?.candidates?.length ?? 0),
      } };
    case 'EXECUTE_WORKSPACE_CLEANUP':
      return { event: 'workspace_cleanup_executed', props: {
        target, use_ai: Boolean(msg.aiActions), closed_bucket: bucketCount(result.closedCount ?? 0),
      } };
    case 'PREVIEW_AI_ORGANIZE_WORKSPACE':
      return { event: 'ai_organize_previewed', props: {
        target, move_to_workspaces: !!msg.moveToWorkspaces, section_bucket: bucketCount(result.sections?.length ?? 0),
      } };
    case 'APPLY_AI_ORGANIZE_WORKSPACE':
    case 'APPLY_AI_UNGROUPED': {
      const loose = msg.type === 'APPLY_AI_UNGROUPED';
      return { event: 'ai_organize_applied', props: {
        target: loose ? 'ungrouped' : 'workspace', move_to_workspaces: loose && !!msg.moveToWorkspaces,
        section_count: result.groupCount, created_count: result.created ?? 0,
        has_virtual: msg.sections.some(s => s.wrapVirtual), has_tree: msg.sections.some(s => Object.keys(s.parents ?? {}).length > 0),
      } };
    }
    case 'PREVIEW_AI_CLEANUP':
      return { event: 'ai_cleanup_previewed', props: {
        target, candidate_bucket: bucketCount(result.suggestions?.length ?? 0), local_only: !!result.localOnly,
      } };
    case 'AI_SEMANTIC_SEARCH':
      return { event: 'ai_semantic_search_used', props: {
        include_snapshots: msg.includeSnapshots !== false, result_bucket: bucketCount(result.matches?.length ?? 0),
      } };
    case 'AI_NAME_VIRTUAL_TAB':
      if (result.changed === false) return null;
      return {
        event: 'ai_virtual_tab_named',
        props: { auto: Boolean(msg.auto) },
      };
    case 'TEST_AI_CONNECTION':
    case 'TEST_DEEPSEEK_CONNECTION': return { event: 'ai_connection_tested', props: { provider } };
    case 'MOVE_TAB': return { event: 'tab_moved', props: {
      target: msg.targetWorkspaceId === null ? 'ungrouped' : 'workspace', nested: msg.targetParentTabId !== null,
      cross_workspace: context.crossWorkspace, virtual_parent: context.virtualParent,
    } };
    case 'MOVE_TAB_TO_NEW_WINDOW': return { event: 'tab_moved_window' };
    case 'ADD_DIVIDER': return { event: 'divider_created', props: { target } };
    case 'REORDER_WORKSPACE_ITEM': return { event: 'tree_reordered', props: { target, item: msg.item.kind } };
    case 'CREATE_SIBLING_TAB': return { event: 'sibling_tab_created' };
    case 'CREATE_WORKSPACE_TAB': return { event: 'workspace_tab_created', props: { target } };
    case 'CREATE_VIRTUAL_TAB':
      return { event: 'virtual_tab_created', props: { mode: msg.placement.mode === 'wrap' ? 'wrap' : 'create', target } };
    case 'REPLACE_WITH_VIRTUAL_TAB':
      return { event: 'virtual_tab_created', props: { mode: 'replace' } };
    case 'CREATE_CHILD_TAB':
      return { event: 'child_tab_created', props: { entry: msg.virtualEntry ?? 'tab' } };
    case 'SET_TAB_TAG':
      return { event: 'tab_tag_set', props: { cleared: !msg.tag } };
    case 'SET_TAB_EMOJI':
      return { event: 'tab_emoji_set', props: { cleared: !msg.emoji } };
    case 'SET_TREE_COLOR':
      return { event: 'tree_color_set', props: { color: String(msg.color) } };
    case 'ADD_TODO':
      return {
        event: 'todo_added',
        props: { has_due: Boolean(msg.dueAt), is_countdown: Boolean(msg.isCountdown) },
      };
    case 'UPDATE_TODO':
      return msg.patch.completed === true ? { event: 'todo_completed' } : null;
    case 'ADD_STASH_IMAGES':
      return { event: 'image_stashed', props: { count_bucket: bucketCount(msg.images.length) } };
    case 'CREATE_WIDGET':
      return { event: 'widget_created', props: { widget_type: msg.widgetType } };
    case 'QUICK_LINK_ADD':
      return { event: 'quick_link_added', props: { imported: false, count_bucket: bucketCount(1) } };
    case 'QUICK_LINK_IMPORT':
      return { event: 'quick_link_added', props: { imported: true, count_bucket: bucketCount(result.added ?? 0) } };
    case 'OPEN_QUICK_LINK':
      return { event: 'quick_link_opened' };
    case 'SEDENTARY_ACTION':
      return { event: 'sedentary_action', props: { action: msg.action } };
    case 'CREATE_SNAPSHOT': return { event: 'snapshot_created' };
    case 'RESTORE_SNAPSHOT':
      return { event: 'snapshot_restored', props: {
        workspace_bucket: bucketCount(result.workspaceIds?.length ?? 0), include_ungrouped: Boolean(msg.includeUngrouped),
        restored_bucket: bucketCount(result.restored ?? 0), partial: !!result.partial, resumed: !!context.resumed,
      } };
    case 'RECOVER_WORKSPACE_TABS':
    case 'RECOVER_UNGROUPED_TABS':
      return { event: 'tabs_recovered', props: {
        target: msg.type === 'RECOVER_UNGROUPED_TABS' ? 'ungrouped' : 'workspace', restored_bucket: bucketCount(result.restored ?? 0),
      } };
    case 'RETRY_SAVE': return { event: 'save_retried' };
    case 'REPAIR_GROUPS': return { event: 'groups_repaired', props: {
      restored_bucket: bucketCount(result.repaired ?? 0), skipped: !!result.skipped,
    } };
    case 'EXPORT_STATE': return { event: 'backup_exported', props: { full: false } };
    // EXPORT_SNAPSHOT_BACKUP also runs during import cleanup. Track downloads in the UI.
    case 'IMPORT_STATE': return { event: 'backup_imported', props: { full: false } };
    case 'IMPORT_SNAPSHOT_BACKUP': return { event: 'backup_imported', props: {
      full: true, added_bucket: bucketCount(result.added ?? 0), partial: !!(result.titlesUnavailable || result.missingImages?.length),
    } };
    case 'UNDO':
    case 'REDO': return { event: 'history_action', props: { direction: msg.type.toLowerCase(), skipped: !!result.skipped, changed: !!result.changed } };
    case 'RETURN_TO_RECENT_TAB':
      return { event: 'recent_tab_returned' };
    case 'LOCATE_ACTIVE_TAB':
      return { event: 'active_tab_located' };
    case 'SET_TABS_MUTED':
      return { event: 'tabs_mute_toggled', props: { muted: msg.muted } };
    default:
      return null;
  }
}

export async function trackUiEvent(
  event: string,
  props?: AnalyticsProps,
  source?: AnalyticsSource,
): Promise<void> {
  if (isMockRuntimeActive() || !await isOfficialStoreInstall()) return;
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
  const resolvedSource: AnalyticsSource =
    source ?? (globalThis.location?.pathname === '/options.html' ? 'options' : 'sidepanel');
  const sanitized = sanitizeAnalyticsEvent(event, props);
  if (!sanitized) return;
  try {
    void chrome.runtime.sendMessage({
      type: 'TRACK_ANALYTICS',
      event: sanitized.event,
      props: sanitized.properties,
      source: resolvedSource,
    } satisfies RuntimeMessage).catch(() => {});
  } catch {
    // Ignore extension context invalidation during updates.
  }
}
