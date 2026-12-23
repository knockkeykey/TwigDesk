import { tr } from './i18n';
import type { TitleBackup } from './tabTitles';
import { createInitialState } from './storage';
import { isStateBackup } from './stateBackup';
import { parseSnapshot, redactBackup, backupData, type Snapshot, type SnapshotData } from './snapshots';

export interface FullSnapshotBackup {
  format: 'tabspace-full-backup';
  version: 1;
  exportedAt: number;
  current: SnapshotData;
  history: unknown;
  aiTitles?: TitleBackup;
  stashedImageData?: Record<string, string>;
  missingImages?: string[];
}
export function isFullSnapshotBackup(value: unknown): value is FullSnapshotBackup {
  const v = value as FullSnapshotBackup;
  return Boolean(v && v.format === 'tabspace-full-backup' && v.version === 1 &&
    Number.isFinite(v.exportedAt) && v.current && typeof v.current === 'object' && 'history' in v);
}

async function identity(value: unknown): Promise<string> {
  const canonical = (v: any): any => Array.isArray(v) ? v.map(canonical) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().filter(key => v[key] !== undefined).map(key => [key, canonical(v[key])])) : v;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(canonical(value))));
  return [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
}

// Run before remapping image IDs so repeated imports retain a stable identity.
export async function normalizeSnapshotBackup(payload: unknown): Promise<{
  snapshots: Snapshot[]; invalid: unknown[]; aiTitles?: TitleBackup; stashedImageData?: Record<string, string>;
}> {
  const safe = redactBackup(payload);
  if (safe && typeof safe === 'object' && 'format' in safe && !isFullSnapshotBackup(safe)) throw new Error(tr("不支持的备份格式或版本"));
  const snapshots: Snapshot[] = [], invalid: unknown[] = [];
  const add = async (entry: unknown) => {
    const parsed = parseSnapshot(entry);
    if (parsed) snapshots.push({ ...parsed, importKey: parsed.importKey ?? parsed.id });
    else invalid.push(entry);
  };
  if (isFullSnapshotBackup(safe)) {
    const current = { id: 'import_current', createdAt: safe.exportedAt, reason: 'imported', label: tr("备份中的当前数据"), data: safe.current };
    const parsed = parseSnapshot(current);
    if (!parsed) throw new Error(tr("备份中的当前数据无效，未导入"));
    const key = await identity(parsed.data);
    snapshots.push({ ...parsed, id: `ss_import_${key}`, importKey: key });
    const history = safe.history as any;
    if (history?.version === 1 && Array.isArray(history.snapshots)) {
      for (const entry of history.snapshots) await add(entry);
      if (Array.isArray(history.invalidSnapshots)) invalid.push(...history.invalidSnapshots);
    } else if (history !== undefined) invalid.push(history);
  } else {
    if (!isStateBackup(safe)) throw new Error(tr("无效或不支持的备份文件"));
    const base = createInitialState();
    const state = { ...base, ...safe, settings: { ...base.settings, ...(safe.settings ?? {}) } };
    const data = backupData(state), key = await identity(data);
    await add({ id: `ss_import_${key}`, importKey: key, createdAt: Date.now(), reason: 'imported', label: tr("旧版备份中的数据"), data });
    if (!snapshots.length) throw new Error(tr("旧版备份结构无效"));
  }
  return { snapshots, invalid, ...(isFullSnapshotBackup(safe) && safe.aiTitles ? { aiTitles: safe.aiTitles } : {}), stashedImageData: (safe as any).stashedImageData };
}
