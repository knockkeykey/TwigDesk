import { tr } from './i18n';
import { ungroupedLayout } from './ungroupedDividers';
import type { AppState, Settings, TabNode } from './types';
import { createDefaultSettings, migrateSettings } from './storage';
import { isStateBackup } from './stateBackup';
import { sanitizeWidget } from './widgets';

export const SNAPSHOT_STORAGE_KEY = 'tabspace_snapshots_v1';
export const SNAPSHOT_STATUS_KEY = 'tabspace_snapshot_status_v1';
export const SNAPSHOT_ALARM = 'tabspace_snapshot';
export const SNAPSHOT_LIMIT = 50;
const MAX_AGE = 14 * 86400000;
const MAX_BYTES = 3 * 1024 * 1024;
const LIVE_RESERVE = 1024 * 1024;
export type SnapshotReason = 'manual' | 'scheduled' | 'startup' | 'before-change' | 'imported';
export type SnapshotData = Pick<AppState,
  'workspaces' | 'tabs' | 'ungroupedRecoveryTabs' | 'widgets' | 'archives' | 'panelOrder' | 'domainTagging' | 'recentTagEmojis'> &
  { settings?: Omit<Settings, 'deepseekApiKey'> };
export interface Snapshot {
  id: string; createdAt: number; reason: SnapshotReason; label: string; data: SnapshotData;
  importedAt?: number;
  importKey?: string;
}
export type SnapshotSummary = Omit<Snapshot, 'data'> & {
  workspaceCount: number; tabCount: number; todoCount: number; dividerCount: number;
};
interface SnapshotStoreData { version: 1; intervalMinutes: number; snapshots: Snapshot[]; invalidSnapshots?: unknown[] }
export interface SnapshotList {
  snapshots: SnapshotSummary[]; intervalMinutes: number; error: string | null;
  corruptCount: number; usedBytes: number; budgetBytes: number; notice?: string;
}

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const bytes = (value: unknown) => JSON.stringify(value).length * 3;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const record = (value: unknown): value is Record<string, any> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
export const snapshotInterval = (value: unknown) => [0, 5, 15, 30, 60].includes(Number(value)) ? Number(value) : 15;

// Use the settings allowlist for both old imports and new captures. Credentials never enter snapshots.
export function snapshotSettings(settings: Partial<Settings>): Omit<Settings, 'deepseekApiKey'> {
  const defaults = createDefaultSettings();
  const allowed = Object.fromEntries(Object.keys(defaults).filter(key => key !== 'deepseekApiKey')
    .filter(key => key in settings).map(key => [key, settings[key as keyof Settings]]));
  const { deepseekApiKey, ...safe } = migrateSettings(allowed);
  return safe;
}
export function redactBackup(value: unknown): any {
  if (Array.isArray(value)) return value.map(redactBackup);
  if (!record(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) =>
    !/^(deepseekApiKey|apiKey|password|accessToken|refreshToken|authorization)$/i.test(key))
    .map(([key, child]) => [key, redactBackup(child)]));
}
function savedTab(tab: TabNode): TabNode {
  const { lastAccessed, active, audible, muted, mutedByExtension, discarded, status, ...saved } = tab;
  return { ...saved, active: false, audible: false, muted: false, mutedByExtension: false, discarded: false, status: 'complete' };
}
export function snapshotData(state: AppState): SnapshotData {
  const data: SnapshotData = clone({ workspaces: state.workspaces.map(ws => ({ ...ws, recoveryTabs: ws.recoveryTabs?.map(savedTab) })),
    tabs: Object.fromEntries(Object.entries(state.tabs).map(([id, tab]) => [id, savedTab(tab)])),
    ungroupedRecoveryTabs: state.ungroupedRecoveryTabs?.map(savedTab),
    widgets: state.widgets, panelOrder: state.panelOrder,
    domainTagging: state.domainTagging, recentTagEmojis: state.recentTagEmojis,
    settings: snapshotSettings(state.settings),
  });
  // Materialize customized default cards as independent, selectable restore copies.
  for (const ws of state.defaultWorkspaces ?? []) {
    const tabs = Object.values(data.tabs).filter(t => t.workspaceId === null && t.windowId === ws.windowId);
    const pending = data.ungroupedRecoveryTabs?.filter(t => t.windowId === ws.windowId) ?? [];
    const layout = ungroupedLayout([...tabs, ...pending]);
    for (const tab of [...tabs, ...pending]) {
      tab.workspaceId = ws.id;
      delete tab.ungroupedDividers;
    }
    data.ungroupedRecoveryTabs = data.ungroupedRecoveryTabs?.filter(t => t.windowId !== ws.windowId);
    data.workspaces.push(clone({ ...ws, ...(layout.rootOrder.length ? layout : {}),
      collapsed: !state.expandedWorkspaceIds?.includes(ws.id), recoveryTabs: pending }));
    const index = data.panelOrder.findIndex(item => item.kind === 'ungrouped');
    data.panelOrder.splice(index < 0 ? data.panelOrder.length : index, 0, { kind: 'workspace', id: ws.id });
  }
  return data;
}
// Preserve legacy records in full backups without copying them into every new snapshot.
export function backupData(state: AppState): SnapshotData {
  const data = snapshotData(state);
  if (state.archives?.length) data.archives = clone(state.archives);
  return data;
}
export function snapshotTabs(data: SnapshotData, workspaceId: string | null): TabNode[] {
  const pending = (workspaceId === null ? data.ungroupedRecoveryTabs
    : data.workspaces.find(ws => ws.id === workspaceId)?.recoveryTabs) ?? [];
  return [...new Map([...pending, ...Object.values(data.tabs).filter(t => t.workspaceId === workspaceId)]
    .map(tab => [tab.tabId, tab])).values()];
}
export function snapshotSummary(snapshot: Snapshot): SnapshotSummary {
  const { data, ...summary } = snapshot;
  return { ...summary, workspaceCount: data.workspaces.length,
    tabCount: snapshotTabs(data, null).filter(t => !t.virtual).length + data.workspaces.reduce((n, ws) => n + snapshotTabs(data, ws.id).filter(t => !t.virtual).length, 0),
    todoCount: data.workspaces.reduce((n, ws) => n + ws.todos.length, 0),
    dividerCount: data.workspaces.reduce((n, ws) => n + ws.dividers.length, 0) +
      snapshotTabs(data, null).reduce((n, t) => n + (t.ungroupedDividers?.before.length ?? 0) + (t.ungroupedDividers?.after.length ?? 0), 0) };
}

// Validate each record independently so one broken point cannot hide healthy history.
export function parseSnapshot(value: unknown): Snapshot | null {
  try {
    if (!record(value) || typeof value.id !== 'string' || !value.id || !Number.isFinite(value.createdAt) ||
        value.createdAt < 0 || value.createdAt > 8.64e15 || typeof value.label !== 'string' ||
        (value.importedAt !== undefined && (!Number.isFinite(value.importedAt) || value.importedAt < 0 || value.importedAt > 8.64e15)) ||
        (value.importKey !== undefined && typeof value.importKey !== 'string') ||
        !['manual', 'scheduled', 'startup', 'before-change', 'imported'].includes(value.reason)) return null;
    const data = value.data;
    const validTab = (tab: any) => record(tab) &&
      (tab.virtual === undefined || (tab.virtual === true && tab.tabId < 0 && tab.url === '' && typeof tab.title === 'string')) && Number.isInteger(tab.tabId) && typeof tab.url === 'string' &&
      (tab.parentTabId == null || Number.isInteger(tab.parentTabId)) && Number.isFinite(tab.order) &&
      (tab.ungroupedDividers === undefined || (record(tab.ungroupedDividers) &&
        [tab.ungroupedDividers.before, tab.ungroupedDividers.after].every(list => Array.isArray(list) &&
          list.every(d => record(d) && typeof d.id === 'string' && (d.label === undefined || typeof d.label === 'string')))));
    if (!record(data) || !isStateBackup(data) || !Array.isArray(data.workspaces) || !record(data.tabs) ||
        !Object.entries(data.tabs).every(([id, tab]) => validTab(tab) && Number(id) === tab.tabId) ||
        !data.workspaces.every((ws: any) => typeof ws.name === 'string' && typeof ws.color === 'string' &&
          (ws.todos ?? []).every((todo: any) => typeof todo.title === 'string') &&
          (ws.recoveryTabs ?? []).every(validTab)) ||
        (data.ungroupedRecoveryTabs !== undefined && (!Array.isArray(data.ungroupedRecoveryTabs) || !data.ungroupedRecoveryTabs.every(validTab)))) return null;
    if (new Set(data.workspaces.map((ws: any) => ws.id)).size !== data.workspaces.length) return null;
    const workspaceIds = new Set(data.workspaces.map((ws: any) => ws.id));
    if (Object.values(data.tabs).some((tab: any) => tab.workspaceId !== null && !workspaceIds.has(tab.workspaceId))) return null;
    if (data.recentTagEmojis !== undefined && (!Array.isArray(data.recentTagEmojis) ||
        !data.recentTagEmojis.every((id: unknown) => typeof id === 'string'))) return null;
    const imageMetadata = (owner: any) => (owner.stashedImages ?? []).every((image: any) =>
      typeof image.name === 'string' && typeof image.type === 'string' && /^image\/[a-z0-9.+-]+$/i.test(image.type) &&
      Number.isFinite(image.size) && image.size > 0 && Number.isFinite(image.createdAt));
    if (![...data.workspaces, ...(data.archives ?? [])].every(imageMetadata)) return null;
    if (!(data.archives ?? []).every((arc: any) => typeof arc.name === 'string' && typeof arc.color === 'string' &&
        (arc.todos ?? []).every((todo: any) => typeof todo.title === 'string'))) return null;
    if (data.settings) {
      const defaults = createDefaultSettings();
      const settings = data.settings as unknown as Record<string, unknown>;
      if (Object.entries(defaults).some(([key, fallback]) => key !== 'deepseekApiKey' && key in settings &&
          (Array.isArray(fallback) ? !Array.isArray(settings[key]) : typeof settings[key] !== typeof fallback))) return null;
      if (data.settings.theme !== undefined && !['system', 'light', 'dark'].includes(data.settings.theme)) return null;
      if ((data.settings.tagRules ?? []).some((rule: any) => typeof rule.name !== 'string' ||
          typeof rule.enabled !== 'boolean' || typeof rule.urlPattern !== 'string' || typeof rule.tone !== 'string')) return null;
      if ((data.settings.smartGroupRules ?? []).some((rule: any) => typeof rule.name !== 'string' || typeof rule.enabled !== 'boolean')) return null;
    }
    const workspaces = data.workspaces.map((ws: any) => ({ ...ws, todos: ws.todos ?? [], dividers: ws.dividers ?? [], rootOrder: ws.rootOrder ?? [] }));
    for (const ws of workspaces) {
      if (!ws.rootOrder.every((row: any) => row.kind === 'divider' ? typeof row.id === 'string'
        : row.kind === 'tab' && Number.isInteger(row.tabId))) return null;
    }
    const widgets = (data.widgets ?? []).map((widget: any) => sanitizeWidget(widget));
    if (widgets.some((widget: any) => !widget)) return null;
    const tabs = Object.fromEntries(Object.entries(data.tabs).map(([id, tab]: [string, any]) => [id, { ...tab, parentTabId: tab.parentTabId ?? null }]));
    return clone({ ...value, data: { ...data, workspaces, tabs, widgets, panelOrder: data.panelOrder ?? [],
      ...(data.settings ? { settings: snapshotSettings(data.settings) } : {}) } }) as Snapshot;
  } catch { return null; }
}

export class SnapshotStore {
  private queue: Promise<unknown> = Promise.resolve();
  private lastError: string | null = null;
  constructor(private storage: Pick<chrome.storage.LocalStorageArea, 'get' | 'set'> &
    Partial<Pick<chrome.storage.LocalStorageArea, 'getBytesInUse' | 'QUOTA_BYTES'>> = chrome.storage.local) {}

  private async read(): Promise<SnapshotStoreData> {
    const raw = (await this.storage.get(SNAPSHOT_STORAGE_KEY))[SNAPSHOT_STORAGE_KEY];
    if (raw !== undefined && (raw?.version !== 1 || !Array.isArray(raw.snapshots))) {
      throw new Error(tr("快照记录无法读取，已保留原记录，请导出完整备份"));
    }
    const snapshots: Snapshot[] = [], invalidSnapshots: unknown[] = [...(Array.isArray(raw?.invalidSnapshots) ? raw.invalidSnapshots : [])];
    const ids = new Set<string>();
    for (const entry of raw?.snapshots ?? []) {
      const parsed = parseSnapshot(entry);
      if (parsed && !ids.has(parsed.id)) { snapshots.push(parsed); ids.add(parsed.id); }
      else invalidSnapshots.push(entry);
    }
    return { version: 1, intervalMinutes: raw ? snapshotInterval(raw.intervalMinutes) : 15, snapshots,
      ...(invalidSnapshots.length ? { invalidSnapshots } : {}) };
  }
  private serialized<T>(action: () => Promise<T>): Promise<T> {
    const result = this.queue.then(action, action); this.queue = result.catch(() => {}); return result;
  }
  private async budget(): Promise<number> {
    if (!this.storage.getBytesInUse) return MAX_BYTES;
    const total = await this.storage.getBytesInUse(null), previous = await this.storage.getBytesInUse(SNAPSHOT_STORAGE_KEY);
    return Math.max(0, Math.min(MAX_BYTES, (this.storage.QUOTA_BYTES ?? 10 * 1024 * 1024) - (total - previous) - LIVE_RESERVE));
  }
  private async status(error: string | null, notice = ''): Promise<void> {
    this.lastError = error;
    try { await this.storage.set({ [SNAPSHOT_STATUS_KEY]: { error, notice, updatedAt: Date.now() } }); }
    catch { /* If the device refuses all writes, retain the in-memory error too. */ }
  }
  async list(): Promise<SnapshotList> {
    await this.queue;
    const status = (await this.storage.get(SNAPSHOT_STATUS_KEY))[SNAPSHOT_STATUS_KEY];
    const budgetBytes = await this.budget();
    try {
      const store = await this.read();
      return { snapshots: store.snapshots.map(snapshotSummary), intervalMinutes: store.intervalMinutes,
        error: this.lastError ?? status?.error ?? null, notice: status?.notice,
        corruptCount: store.invalidSnapshots?.length ?? 0, usedBytes: bytes(store), budgetBytes };
    } catch (error) {
      return { snapshots: [], intervalMinutes: 15, error: message(error), corruptCount: 1,
        usedBytes: 0, budgetBytes };
    }
  }
  async exportRaw(): Promise<unknown> {
    await this.queue;
    return redactBackup((await this.storage.get(SNAPSHOT_STORAGE_KEY))[SNAPSHOT_STORAGE_KEY] ??
      { version: 1, intervalMinutes: 15, snapshots: [] });
  }
  async get(id: string): Promise<Snapshot> {
    await this.queue;
    const snapshot = (await this.read()).snapshots.find(s => s.id === id);
    if (!snapshot) throw new Error(tr("快照不存在、已损坏或已过期，请刷新列表"));
    return clone(snapshot);
  }
  async recent(limit = 6): Promise<Snapshot[]> {
    await this.queue;
    try {
      const store = await this.read();
      return store.snapshots.slice(0, limit).map(clone);
    } catch {
      return [];
    }
  }
  async configure(intervalMinutes: number): Promise<void> {
    return this.serialized(async () => {
      const store = await this.read();
      await this.storage.set({ [SNAPSHOT_STORAGE_KEY]: { ...store, intervalMinutes: snapshotInterval(intervalMinutes) } });
    });
  }
  async rename(id: string, label: string): Promise<void> {
    return this.serialized(async () => {
      const store = await this.read(), entry = store.snapshots.find(s => s.id === id);
      if (!entry) throw new Error(tr("快照不存在"));
      const name = label.trim(); if (!name || name.length > 80) throw new Error(tr("名称需要 1–80 个字"));
      entry.label = name;
      await this.storage.set({ [SNAPSHOT_STORAGE_KEY]: store });
    });
  }
  async delete(id: string): Promise<void> {
    return this.serialized(async () => {
      const store = await this.read();
      store.snapshots = store.snapshots.filter(s => s.id !== id);
      await this.storage.set({ [SNAPSHOT_STORAGE_KEY]: store });
    });
  }
  // Import is all-or-nothing. Never evict existing or imported records to make an import fit.
  async merge(imported: Snapshot[], invalid: unknown[] = [], now = Date.now()): Promise<number> {
    return this.serialized(async () => {
      const store = await this.read(), keys = new Set(store.snapshots.map(s => s.importKey ?? s.id));
      let added = 0;
      const additions: Snapshot[] = [];
      for (const entry of imported) {
        const parsed = parseSnapshot(entry); if (!parsed) throw new Error(tr("导入快照结构无效"));
        const key = parsed.importKey ?? parsed.id;
        if (keys.has(key)) continue;
        let id = parsed.id;
        while ([...store.snapshots, ...additions].some(s => s.id === id)) id = `ss_import_${now}_${Math.random().toString(36).slice(2)}`;
        additions.push({ ...parsed, id, importedAt: now }); keys.add(key); added++;
      }
      store.snapshots = [...additions, ...store.snapshots];
      if (invalid.length) {
        const existing = new Set((store.invalidSnapshots ?? []).map(item => JSON.stringify(item)));
        store.invalidSnapshots = [...(store.invalidSnapshots ?? []), ...invalid.filter(item => {
          const key = JSON.stringify(item); if (existing.has(key)) return false; existing.add(key); return true;
        })];
      }
      if (store.snapshots.length > SNAPSHOT_LIMIT || bytes(store) > await this.budget()) {
        throw new Error(tr("导入空间不足或超过 50 份上限；未导入任何记录，请先导出备份并删除不需要的快照"));
      }
      await this.storage.set({ [SNAPSHOT_STORAGE_KEY]: store });
      await this.status(null, invalid.length ? tr("损坏记录已隔离保留，可再次导出排查") : tr("快照已合并，原拍摄时间保留，保留期限从本次导入起计算"));
      return added;
    });
  }
  capture(state: AppState, reason: SnapshotReason, label: string, now = Date.now()): Promise<SnapshotSummary | null> {
    const data = snapshotData(state);
    return this.serialized(async () => {
      try {
        const store = await this.read();
        const nonempty = data.workspaces.length || Object.keys(data.tabs).length || data.ungroupedRecoveryTabs?.length || data.widgets.length ||
          Object.keys(data.domainTagging?.hosts ?? {}).length || data.recentTagEmojis?.length ||
          JSON.stringify(data.settings) !== JSON.stringify(snapshotSettings(createDefaultSettings()));
        if (!nonempty && reason !== 'manual') return null;
        if (reason !== 'manual' && store.snapshots[0] &&
            (reason !== 'before-change' || store.snapshots[0].reason === 'before-change') &&
            new Date(store.snapshots[0].createdAt).toDateString() === new Date(now).toDateString() &&
            JSON.stringify(store.snapshots[0].data) === JSON.stringify(data)) {
          await this.status(null); return snapshotSummary(store.snapshots[0]);
        }
        const snapshot: Snapshot = { id: `ss_${now.toString(36)}_${Math.random().toString(36).slice(2, 9)}`, createdAt: now, reason, label, data };
        const candidates = [snapshot, ...store.snapshots.filter(s => now - (s.importedAt ?? s.createdAt) <= MAX_AGE)];
        const daily = new Set<string>(), dailyIds = new Set<string>();
        for (const item of [...candidates].reverse()) {
          const day = new Date(item.importedAt ?? item.createdAt).toLocaleDateString();
          if (!daily.has(day)) { daily.add(day); dailyIds.add(item.id); }
        }
        const retained = candidates.filter((s, i) => i < 24 || dailyIds.has(s.id) || ['manual', 'before-change', 'imported'].includes(s.reason) || s.importedAt);
        const budget = await this.budget();
        // Frequent worker restarts must not evict the last pre-operation layout.
        const safety = retained.find(item => item.reason === 'before-change');
        const next = { ...store, snapshots: retained };
        while ((retained.length > SNAPSHOT_LIMIT || bytes(next) > budget) && retained.length > 1) {
          let drop = -1;
          for (let i = retained.length - 1; i > 0; i--) {
            if (retained[i] === safety) continue;
            if (drop < 0) drop = i;
            if (!dailyIds.has(retained[i].id)) { drop = i; break; }
          }
          if (drop < 0) break;
          retained.splice(drop, 1);
        }
        if (bytes(next) > budget) throw new Error(tr("快照空间不足；旧快照已保留，请导出完整备份后释放空间"));
        await this.storage.set({ [SNAPSHOT_STORAGE_KEY]: next });
        const removed = store.snapshots.length + 1 - retained.length;
        await this.status(null, removed ? tr("按数量、期限或空间限制清理了 {0} 份旧快照，当前保留 {1} 份", removed, retained.length) : '');
        return snapshotSummary(snapshot);
      } catch (error) {
        const text = tr("快照保存失败：{0}", message(error)); await this.status(text); throw new Error(text);
      }
    });
  }
}
