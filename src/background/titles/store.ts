import { tr } from '../../shared/i18n';
import { pointLabels, type TitleBackup, type TitlePoint, titleConfig, type TitleRecord, type TitleView, type TitleConfig } from '../../shared/tabTitles';

export type Job = { key: string; mode: 'auto' | 'batch' | 'single' | 'distinguish'; avoid?: string; countedDay?: string };
export type Meta = {
  config: TitleConfig; decided: boolean; queue: Job[]; ignored: string[];
  usage: TitleView['usage']; progress: TitleView['progress']; error: string;
};
export const emptyProgress = () => ({ total: 0, done: 0, failed: 0, paused: false });
export function today() { return new Date().toLocaleDateString('en-CA'); }
export const newUsage = () => ({ day: today(), generated: 0, hits: 0, tokens: 0, charged: 0 });
export const fresh = (): Meta => ({ config: titleConfig(), decided: true, queue: [], ignored: [],
  usage: newUsage(), progress: emptyProgress(), error: '' });

function validMeta(raw: Meta) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
  if (!raw || typeof raw !== 'object') return false;
  const p = raw.progress, u = raw.usage;
  return raw.config && typeof raw.config === 'object' && typeof raw.decided === 'boolean' &&
    p && typeof p.paused === 'boolean' && count(p.total) && count(p.done) && count(p.failed) &&
    u && typeof u.day === 'string' && [u.generated, u.hits, u.tokens, u.charged].every(count) &&
    typeof raw.error === 'string' && Array.isArray(raw.ignored) && Array.isArray(raw.queue) &&
    raw.queue.length === p.total - p.done && raw.queue.every(job => job && /^[a-f0-9]{64}$/.test(job.key) &&
      ['auto', 'batch', 'single', 'distinguish'].includes(job.mode) &&
      (job.avoid === undefined || typeof job.avoid === 'string'));
}

export function validRecord(value: TitleRecord): TitleRecord | undefined {
  if (!value || typeof value.key !== 'string' || !/^[a-f0-9]{64}$/.test(value.key)) return;
  const text = (v?: string) => typeof v === 'string' && v.length <= 150 && !/[\x00-\x1f]/.test(v) ? v : undefined;
  const custom = text(value.custom), ai = text(value.ai);
  if (!custom && !ai && value.original !== true) return;
  return { key: value.key, ai, custom, original: value.original === true, variant: text(value.variant),
    lastUsed: Number.isFinite(value.lastUsed) ? Math.min(Date.now(), value.lastUsed) : 0 };
}

export function prune(records: Map<string, TitleRecord>, live: Set<string>, clear: 'expired' | 'idle' | 'all') {
  const idle = [...records.values()].filter(r => !live.has(r.key) || clear === 'all').sort((a, b) => b.lastUsed - a.lastUsed);
  const changed: string[] = [];
  let kept = 0;
  for (const record of idle) {
    if (!record.ai || (clear === 'expired' && ++kept <= 5000 && Date.now() - record.lastUsed < 90 * 86400000)) continue;
    if (record.custom || record.original) { delete record.ai; delete record.variant; }
    else records.delete(record.key);
    changed.push(record.key);
  }
  return changed;
}

export type SavedPoint = TitlePoint & { data: TitleBackup };
export function validPoint(point: SavedPoint) {
  return point && typeof point.reason === 'string' && typeof point.id === 'string' && Number.isFinite(point.time) &&
    Object.hasOwn(pointLabels, point.reason) && point.data?.version === 1 &&
    Array.isArray(point.data.records) && point.count === point.data.records.length &&
    !!point.data.config && typeof point.data.config === 'object';
}

// Jobs and results commit atomically. This database never writes the workspace storage key.
export class TitleStore {
  private db?: IDBDatabase;
  async read() {
    this.db?.close();
    const db = this.db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('tabspace-ai-titles-v1', 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('records', { keyPath: 'key' });
        open.result.createObjectStore('meta');
      };
      open.onerror = open.onblocked = () => reject(new Error(tr("标题缓存打开失败")));
      open.onsuccess = () => resolve(open.result);
    });
    return new Promise<{ meta: Meta; records: Map<string, TitleRecord>; points: SavedPoint[]; damaged: boolean; skipped: number }>((resolve, reject) => {
      const tx = db.transaction(['meta', 'records']);
      const get = tx.objectStore('meta').get('state');
      const history = tx.objectStore('meta').get('points');
      const all = tx.objectStore('records').getAll();
      tx.onabort = () => reject(tx.error ?? new DOMException('Aborted', 'AbortError'));
      tx.oncomplete = () => {
        const raw = get.result;
        const damaged = raw !== undefined && !validMeta(raw);
        const meta: Meta = raw && !damaged ? { ...raw, config: titleConfig(raw.config) } : fresh();
        if (damaged) meta.config.enabled = false;
        const records = new Map<string, TitleRecord>();
        for (const row of all.result) {
          const item = validRecord(row);
          if (item) records.set(item.key, item);
        }
        const points = Array.isArray(history.result) ? history.result.filter(validPoint).slice(0, 5) : [];
        const skipped = all.result.length - records.size +
          (Array.isArray(history.result) ? history.result.length - points.length : Number(history.result !== undefined));
        resolve({ meta, records, points, damaged, skipped });
      };
    });
  }

  async write(meta: Meta, records: Map<string, TitleRecord>, dirty: Set<string>, points?: SavedPoint[]) {
    const tx = this.db!.transaction(['meta', 'records'], 'readwrite');
    try {
      const table = tx.objectStore('records');
      for (const key of dirty) {
        const row = records.get(key);
        if (row) table.put(row);
        else table.delete(key);
      }
      tx.objectStore('meta').put(meta, 'state');
      if (points) tx.objectStore('meta').put(points, 'points');
    } catch (error) {
      // Synchronous put errors do not automatically abort already queued writes.
      tx.abort();
      throw error;
    }
    return new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new DOMException('Aborted', 'AbortError'));
    });
  }
}
