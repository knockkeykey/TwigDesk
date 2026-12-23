import { postWithFallback } from '../shared/feedbackTransport';
import { tr } from '../shared/i18n';
import type { LogRow } from '../shared/diagnostics';

const prefix = 'tabspace-feedback-v1:';
export const categories = ['问题反馈', '功能需求', '改进建议', '其他'];
export interface Report {
  kind: string;
  text: string;
  contact: string;
  images: string[];
  logs: string;
  environment: string;
}
export interface Receipt {
  number: number;
  status: string;
  key: string;
  title: string;
  time: number;
}

export function environmentInfo() {
  const browser = /(?:Edg|Chrome|Firefox)\/[\d.]+/g;
  const platform = /Windows|Mac OS|Linux|Android|CrOS/.exec(navigator.userAgent)?.[0] || '其他';
  const name = navigator.userAgent.match(browser)?.at(-1)?.replace('Edg/', 'Edge/') ?? 'Chromium';
  const version = typeof chrome !== 'undefined' && chrome.runtime?.getManifest
    ? chrome.runtime.getManifest().version
    : 'dev';
  return 'TwigDesk ' + version + ' · ' + name + ' · ' + platform;
}

export function logDetail(row: LogRow) {
  const reference = row.trace == null ? row.run : row.run + '#' + row.trace;
  return [row.source && tr(row.source), reference, row.phase && tr(row.phase), row.reason && tr(row.reason),
    row.firstTime != null ? '共 ' + row.count + ' 次，首次 ' + new Date(row.firstTime).toISOString() +
      '，末次 ' + new Date(row.time).toISOString() : '',
    row.durationMs == null ? '' : row.durationMs + 'ms',
    row.queueMs ? '含排队 ' + row.queueMs + 'ms' : '', row.detail].filter(Boolean).join(' · ');
}

export function logStatus(row: LogRow) {
  return row.failed ? tr("失败") : row.warning ? tr("注意") : row.phase === '收到' ? tr("请求") : tr("正常");
}

// IndexedDB returns newest first. Share a chronological timeline, including
// successful operations around a selected fault even in the errors-only view.
export function contextRows(rows: LogRow[], index?: number) {
  if (index != null || rows.length <= 80) {
    const start = Math.max(0, Math.min((index ?? 0) - 15, rows.length - 80));
    return rows.slice(start, start + 80);
  }
  // Leave room for recent user actions, even when the last incident was noisy.
  const selected = new Set<number>();
  const keep = (i: number) => { if (i >= 0 && i < rows.length && selected.size < 60) selected.add(i); };
  const failures = rows.findIndex(r => r.failed);
  const warning = rows.findIndex(r => r.warning);
  const sync = rows.findIndex(r => r.warning && r.action === '同步并恢复布局');
  const ai = rows.findIndex(r => r.failed && /^AI (标题|整理|清扫)/.test(r.action));
  const save = rows.findIndex(r => r.failed && r.action === '保存工作区');
  for (const i of new Set([failures, warning, sync, save, ai])) {
    if (i < 0) continue;
    const focus = rows[i];
    for (let j = i - 3; j <= i + 3; j++) keep(j);
    if (focus.trace != null && focus.run) {
      keep(rows.findIndex(r => r.run === focus.run && r.trace === focus.trace && r.phase === '收到'));
      keep(rows.findIndex(r => r.run === focus.run && r.trace === focus.trace && r.durationMs != null));
    }
    if (i === ai && focus.trace != null && focus.run) {
      rows.forEach((r, j) => { if (r.run === focus.run && r.trace === focus.trace) keep(j); });
    }
    if (i === save) {
      keep(rows.findIndex((r,j) => j < i && (r.action === '保存已恢复' || (r.action === '保存工作区' && !r.failed))));
    }
    if (i === sync) {
      keep(rows.findIndex((r,j) => j < i && r.action === '同步并恢复布局' && !r.warning));
      for (const action of ['后台启动','浏览器启动','分组匹配','启动恢复等待','启动恢复检查']) {
        let count = 0;
        for (let j = 0; j < rows.length && count < 4; j++) {
          if (rows[j].run === focus.run && rows[j].action === action) { keep(j); count++; }
        }
      }
    }
  }
  for (let i = 0; selected.size < 80; i++) selected.add(i);
  return [...selected].sort((a,b) => a - b).map(i => rows[i]);
}

export function summary(rows: LogRow[]) {
  return rows.slice(0, 80).reverse().map(row =>
    [new Date(row.time).toISOString(), row.version && 'v' + row.version, logStatus(row), row.action, logDetail(row)]
      .filter(Boolean).join(' ').slice(0, 290)
  ).join('\n');
}

function triage(row: LogRow) {
  if (row.phase === '通信') return '页面未收到正常回复，请对照后台是否收到同一操作。';
  if (row.phase === '安全快照') return '本次操作在快照阶段被拦截，请查看之后是否重试或选择跳过。';
  if (row.phase === '模型请求') return '请查看接口状态和重试记录。标题任务暂停后，检查设置再继续。';
  if (row.phase === '解析响应') return '请核对模型返回的格式和有效结果数量。';
  if (row.action === 'AI 清扫执行' && row.failed) return '请核对实际关闭的标签页数量，重新预览剩余页面。';
  if (row.phase === '核对预览') return '请检查预览后页面、分组或固定状态是否发生变化。';
  if (row.phase === '保存' && row.action.startsWith('AI 标题')) return '请先检查标题缓存和存储空间，再重试保存。';
  if (row.phase === '保存') return '请核对写入阶段、关窗记录和后续保存结果。重启后保存成功不能证明上次修改已写入。';
  if (row.action === '同步并恢复布局' || row.action === '分组匹配') return '请核对候选工作区、网址匹配数量和后续启动恢复记录。';
  if (row.reason === '存储空间不足') return '请核对写入目标和重试结果，避免清空原始数据。';
  return undefined;
}

export function overview(rows: LogRow[]) {
  const failures = rows.filter(row => row.failed);
  const warnings = rows.filter(row => row.warning);
  const last = failures[0] ?? warnings[0];
  const finished = new Set(rows.filter(row => row.trace && row.durationMs != null)
    .map(row => row.run + '#' + row.trace));
  const unmatched = rows.filter(row => row.phase === '收到' && !finished.has(row.run + '#' + row.trace));
  return {
    entries: rows.length, failures: failures.length, warnings: warnings.length,
    hint: last && triage(last),
    requestsWithoutResult: unmatched.length,
    slow: rows.filter(row => (row.durationMs ?? 0) >= 1500).length,
    latestFailureOrWarning: last && [new Date(last.time).toISOString(), last.action, last.phase, last.reason,
      last.trace && last.run + '#' + last.trace].filter(Boolean).join(' · '),
  };
}

export function diagnosticText(rows: LogRow[], enabled: boolean, environment: string, index?: number) {
  if (!rows.length) return '';
  const selected = contextRows(rows, index);
  const stats = overview(selected);
  const focus = index == null ? undefined : rows[index];
  return [
    '诊断 v2 · ' + environment + (enabled ? '' : ' · 当前已停用记录'),
    (focus ? '选中记录附近' : '近期及异常上下文') + ' ' + stats.entries + ' 条 · 失败 ' + stats.failures +
      ' · 注意 ' + stats.warnings + ' · 耗时 ≥1.5s ' + stats.slow,
    focus ? ['选中记录', new Date(focus.time).toISOString(), focus.action, focus.phase, focus.reason,
      focus.trace && focus.run + '#' + focus.trace].filter(Boolean).join(' · ')
      : stats.latestFailureOrWarning && (stats.failures ? '最近失败 ' : '最近提醒 ') + stats.latestFailureOrWarning,
    focus ? triage(focus) : stats.hint,
    stats.requestsWithoutResult ? '片段中有 ' + stats.requestsWithoutResult + ' 个请求未见结果，可能仍在执行或记录不完整。' : '',
    '时间为 UTC，按记录顺序摘录。同批次内 # 为请求，S 为保存，G 为浏览器组，T 为标签，W 为工作区，N 为窗口，D 为分隔线。',
    summary(selected),
  ].filter(Boolean).join('\n');
}

export function diagnosticExport(rows: LogRow[], enabled: boolean, environment: string, filtered: boolean) {
  return {
    format: 'tabspace-diagnostics', version: 2, exportedAt: new Date().toISOString(), environment,
    enabled, filtered, overview: overview(rows), rows: [...rows].reverse(),
  };
}

export function receipts(): Receipt[] {
  return Object.keys(localStorage).filter(k => k.startsWith(prefix)).flatMap(k => {
    try {
      const item = JSON.parse(localStorage.getItem(k)!);
      return item && k === prefix + item.key && Number.isInteger(item.number) ? [item] : [];
    } catch { return []; }
  }).sort((a, b) => b.time - a.time);
}

export function forget(key: string) { localStorage.removeItem(prefix + key); }
export function remember(item: Receipt) { localStorage.setItem(prefix + item.key, JSON.stringify(item)); }

export async function requestFeedback(key: string, report?: Report) {
  const { status, receipt } = await postWithFallback({
    path: report ? '/submit' : '/status',
    key,
    body: report ? JSON.stringify(report) : undefined,
    readReceipt(value) {
      const result = value as Partial<Receipt> | null;
      if (!result || typeof result.number !== 'number' || !Number.isSafeInteger(result.number) ||
          result.number < 1 || !result.status || !['已收到', '处理中', '已解决', '已关闭'].includes(result.status)) return;
      return { number: result.number, status: result.status };
    },
  });
  if (status === 429) throw new Error(tr("请等一分钟再试"));
  if (status === 413) throw new Error(tr("附件过大，请减少截图后重试"));
  if (status < 200 || status >= 300) throw new Error(tr("服务暂时不可用，请稍后重试"));
  if (!receipt) throw new Error(tr("无法确认处理结果"));
  return receipt;
}

export async function encodePhoto(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024)
    throw new Error(tr("请选择不超过 10 MB 的 PNG、JPEG 或 WebP 图片"));
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    let scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
    for (let i = 0; i < 5; i++, scale *= .75) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const image = canvas.toDataURL('image/jpeg', .86);
      if (image.startsWith('data:image/jpeg;') && image.length <= 1100000) return image;
    }
    throw new Error(tr("图片过大，请先裁剪截图"));
  } finally { bitmap.close(); }
}
