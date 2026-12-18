// Separate from workspace backups. Only fixed event names and structural data
// enter this store. No runtime message payloads, exception text or URLs.
export type LogSource = '后台' | '侧栏' | '设置页' | '扩展页' | '定时任务';
type Context = {
  source?: LogSource;
  trace?: number;
  phase?: '收到' | '初始化' | '校验' | '读取快照' | '安全快照' | '执行' | '保存' | '完成' | '通信'
    | '授权' | '等待授权' | '读取页面' | '模型请求' | '解析响应' | '核对预览' | '保存链接' | '关闭标签' | '浏览器分组';
  reason?: string;
  warning?: boolean;
  durationMs?: number;
  queueMs?: number;
};
// Optional fields keep records from older releases readable.
export type LogRow = Context & {
  time: number; action: string; detail: string; failed: boolean;
  run?: string; version?: string;
  firstTime?: number; count?: number;
};
let run: string | undefined;
const age = 7 * 86400000;
const capacity = 10000; // <= 500 UTF-8 bytes per record
let database: Promise<IDBDatabase> | undefined;
const recentSync = new Map<string, IDBValidKey>();

function fits(row: LogRow) {
  return new TextEncoder().encode(JSON.stringify(row)).length <= 500;
}

// Keep individual requests and failures intact. A burst of native tab events
// often produces the same sync warning interleaved with unrelated operations.
function appendEvent(events: IDBObjectStore, row: LogRow) {
  if (row.action === '同步并恢复布局' && !row.warning) recentSync.clear();
  const merge = row.run && row.trace == null && !row.failed &&
    (row.action === '分组匹配' || (row.warning && row.action === '同步并恢复布局'));
  const key = merge ? row.action + ':' + (row.action === '分组匹配' ? row.detail.split(' · ')[0] : '') : '';
  function append(value: LogRow) {
    const add = events.add(value);
    if (key) add.onsuccess = () => {
      if (recentSync.size >= 100) recentSync.clear();
      recentSync.set(key, add.result);
    };
    const count = events.count();
    count.onsuccess = () => {
      if (count.result > capacity) {
        const oldest = events.getAllKeys(null, count.result - capacity);
        oldest.onsuccess = () => { for (const id of oldest.result) events.delete(id); };
      }
    };
  }
  const id = recentSync.get(key);
  if (id === undefined) return append(row);
  // Read inside the same transaction. Clear, expiry or eviction in another
  // extension page must never resurrect a previously deleted event.
  const get = events.get(id);
  get.onsuccess = () => {
    const last: LogRow | undefined = get.result;
    if (last && last.run === row.run && last.detail === row.detail && last.reason === row.reason &&
        last.warning === row.warning && row.time >= last.time && row.time - last.time <= 60_000 &&
        row.time - (last.firstTime ?? last.time) < age) {
      const combined = { ...row, firstTime: last.firstTime ?? last.time, count: (last.count ?? 1) + 1 };
      if (fits(combined)) {
        events.delete(id);
        return append(combined);
      }
    }
    append(row);
  };
}

function open() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tabspace-diagnostics', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('events', { autoIncrement: true }).createIndex('time', 'time');
      request.result.createObjectStore('preferences');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); database = undefined; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch(error => { database = undefined; throw error; });
}

export async function diagnostics(command: 'read' | 'enable' | 'disable' | 'clear' | 'prune' | LogRow) {
  const db = await open();
  return new Promise<{ enabled: boolean; rows: LogRow[] }>((resolve, reject) => {
    const tx = db.transaction(['events', 'preferences'], 'readwrite');
    const events = tx.objectStore('events');
    const prefs = tx.objectStore('preferences');
    const result = { enabled: true, rows: [] as LogRow[] };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error);
    if (command === 'enable' || command === 'disable') prefs.put(command === 'enable', 'enabled');
    if (command === 'clear') events.clear();
    const enabled = prefs.get('enabled');
    enabled.onsuccess = () => {
      result.enabled = enabled.result !== false;
      if (typeof command === 'object' && !result.enabled) return;
      const expired = events.index('time').getAllKeys(IDBKeyRange.upperBound(Date.now() - age));
      expired.onsuccess = () => {
        for (const key of expired.result) events.delete(key);
        if (typeof command === 'object') {
          appendEvent(events, command);
        } else if (command === 'read') {
          const rows = events.getAll();
          rows.onsuccess = () => { result.rows = rows.result.reverse(); };
        }
      };
    };
  });
}

// One random namespace per worker/page lifetime, never a persistent user ID.
export function logEvent(action: string, detail = '', failed = false, context: Context = {}) {
  if (typeof indexedDB === 'undefined') return;
  try {
    run ??= crypto.randomUUID().slice(0, 8);
    const row: LogRow = { time: Date.now(), run, version: chrome.runtime.getManifest().version,
      source: '后台', action, failed, ...context, detail: detail.slice(0, 200) };
    // Preserve the reason and trace even when a long before/after path needs trimming.
    while (!fits(row)) {
      if (!row.detail) return;
      row.detail = row.detail.length <= 10 ? '' : row.detail.slice(0, -10) + '…';
    }
    void diagnostics(row).catch(() => {});
  } catch { /* e.g. extension context invalidated during an update */ }
}

export function aiHttpFailure(status: number) {
  if (!Number.isInteger(status) || status < 100 || status > 599) return 'AI 接口异常';
  const cause = status === 401 ? '密钥无效' : status === 403 ? '访问被拒绝' : status === 402 ? '余额不足'
    : status === 429 ? '请求限流' : status === 408 ? '请求超时' : status >= 500 ? 'AI 服务异常' : 'AI 接口异常';
  return 'HTTP ' + status + ' · ' + cause;
}

export function failureCode(error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  if (/shutting down|browser shutdown|shutdown in progress/i.test(message)) return '浏览器正在退出';
  if (/no current window/i.test(message)) return '当前无可用窗口';
  if (/unexpected error occurred|unknown error occurred/i.test(message)) return '浏览器未提供错误详情';
  if (/circular structure|cyclic object|serialize a BigInt/i.test(message)) return '数据序列化失败';
  if (/IO error|I\/O error|database is not open|failed to write to disk/i.test(message)) return '存储读写错误';
  if (/corruption|database is corrupt/i.test(message)) return '存储数据损坏';
  if (/operation was aborted/i.test(message) || (error instanceof Error && error.name === 'AbortError')) return '操作被中断';
  if (/quota|容量|空间不足/i.test(message) || (error instanceof Error && error.name === 'QuotaExceededError')) return '存储空间不足';
  if (message === 'invalid_url') return '收藏地址无效';
  if (/至少需要 2 个根级标签/.test(message)) return '根级标签不足';
  if (/标签位置已变化/.test(message)) return '标签位置已变化';
  if (/固定标签页/.test(message)) return '固定标签保护';
  if (/extension context invalidated/i.test(message)) return '扩展上下文失效';
  if (/receiving end does not exist|could not establish connection/i.test(message)) return '后台未连接';
  if (/message (port|channel) closed/i.test(message)) return '消息通道关闭';
  if (/cannot be edited|dragging/i.test(message)) return '浏览器标签暂不可编辑';
  if (/permission|权限/i.test(message)) return '权限不足';
  if (/多个浏览器分组/.test(message)) return '分组匹配不唯一';
  if (/仍在恢复页面/.test(message)) return '等待浏览器恢复';
  if (/部分标签页未关闭/.test(message)) return '部分关闭失败';
  if (/未能移动/.test(message)) return '浏览器移动失败';
  if (/分组未完成|无法恢复标签页分组/.test(message)) return '分组未完成';
  if (/部分分组已应用/.test(message)) return '部分分组已应用';
  if (/浏览器未能分组/.test(message)) return '浏览器分组失败';
  if (/设置已变化/.test(message)) return '设置或页面已变化';
  if (/状态已变化|重新预览/.test(message)) return '预览已失效';
  if (/没有可撤回/.test(message)) return '无可用历史';
  if (/无效的备份|导入快照结构无效/.test(message)) return '备份格式无效';
  if (/无法读取已保存/.test(message)) return '读取存档失败';
  if (/快照不存在|快照记录无法读取/.test(message)) return '快照不可用';
  if (/not found|不存在|未找到|no (tab|window|group)|已关闭|暂无可返回/i.test(message)) return '对象不存在';
  if (/超时|timeout|timed out/i.test(message)) return '请求超时';
  if (/failed to fetch|网络请求失败/i.test(message)) return '网络请求失败';
  if (/尚未配置|请先(?:输入|配置) (?:AI|DeepSeek)|^请先配置密钥$/.test(message)) return '未配置密钥';
  if (/API Key 无效/.test(message)) return '密钥无效';
  if (/余额不足/.test(message)) return '余额不足';
  if (/过于频繁|HTTP 429/.test(message)) return '请求限流';
  if (/^(?:AI|DeepSeek) 接口返回|^连接失败（HTTP/.test(message)) return 'AI 接口异常';
  if (/AI 未返回有效分组/.test(message)) return '分组结构无效';
  if (/AI 未返回有效清扫建议/.test(message)) return '清扫建议结构无效';
  if (/AI 返回格式/.test(message)) return 'AI 响应格式无效';
  if (/未返回有效内容/.test(message)) return 'AI 响应为空';
  if (/请先开启 AI 标题精简/.test(message)) return '未启用标题精简或缺少密钥';
  if (/标题备份格式错误|标题快照损坏|标题缓存无效/.test(message)) return '标题数据无效';
  if (/页面已变化或被排除/.test(message)) return '页面变化或被排除';
  if (/请先配置密钥并确认启用/.test(message)) return '未授权或未配置密钥';
  if (/标题缓存无法读取/.test(message)) return '标题缓存读取失败';
  if (/保存失败/.test(message)) return '保存失败';
  if (/快照/.test(message)) return '快照异常';
  if (!(error instanceof Error)) return '操作未完成';
  const frames = [...(error.stack ?? '').matchAll(/chrome-extension:\/\/[a-p]{32}\/(?:assets\/)?[\w.-]+\.js:(\d{1,8}:\d{1,8})/g)];
  const kind = error instanceof TypeError ? 'TypeError' : error instanceof RangeError ? 'RangeError' : 'Error';
  return [kind, ...frames.slice(0, 4).map(match => match[1])].join(' ← ');
}

export function watchErrors(source: LogSource) {
  globalThis.addEventListener?.('error', event => logEvent(source + '异常', '', true, { source, reason: failureCode(event.error) }));
  globalThis.addEventListener?.('unhandledrejection', event => logEvent(source + '未处理拒绝', '', true, { source, reason: failureCode(event.reason) }));
}
