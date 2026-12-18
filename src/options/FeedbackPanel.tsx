import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Copy, Download, ImagePlus, RefreshCw, Send, Trash2, X } from 'lucide-react';
import { diagnostics, type LogRow } from '../shared/diagnostics';
import { categories, encodePhoto, environmentInfo, forget, receipts, remember, requestFeedback, diagnosticExport, diagnosticText, logDetail, logStatus } from './feedback';
import './feedback.css';

function exportRows(rows: LogRow[], enabled: boolean, filtered: boolean) {
  const report = diagnosticExport(rows, enabled, environmentInfo(), filtered);
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'tabspace-diagnostics-' + Date.now() + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function History() {
  const [items, setItems] = useState(receipts);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function refresh() {
    setBusy(true);
    let failures = 0;
    const list = receipts();
    for (const item of list) {
      try {
        const result = await requestFeedback(item.key);
        if (receipts().some(other => other.key === item.key)) remember({ ...item, ...result });
      } catch { failures++; }
    }
    setItems(receipts());
    setMessage(failures ? '部分状态暂时无法更新，已保留上次结果。' : '状态已更新');
    setBusy(false);
  }
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled && items.length) void refresh(); });
    return () => { cancelled = true; };
  }, []);
  return <section className="fb-card">
    <div className="fb-row">
      <h2>我的反馈</h2>
      <button className="btn-secondary" disabled={!items.length || busy} onClick={refresh}>
        <RefreshCw size={14} />{busy ? '更新中…' : '刷新状态'}
      </button>
    </div>
    <p>仅在当前浏览器保存查询凭证。删除本机记录后将无法继续查询，已提交的反馈会保留。</p>
    {items.length === 0 && <div className="fb-empty">这台设备还没有反馈记录</div>}
    {items.map(item => <div className="fb-record" key={item.key}>
      <div><strong>#{item.number}　{item.title}</strong><p>{new Date(item.time).toLocaleString()}</p></div>
      <span className="fb-badge">{item.status}</span>
      <button className="btn-danger-icon" title="删除本机记录" disabled={busy} onClick={() => {
        if (!confirm('删除本机记录后无法再查询这条反馈，确定删除？')) return;
        forget(item.key);
        setItems(receipts());
      }}><Trash2 size={15} /></button>
    </div>)}
    <p role="status">{message}</p>
  </section>;
}

function LogViewer({ clearPreview }: { clearPreview: () => void }) {
  const [rows, setRows] = useState<LogRow[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(100);
  const [notice, setNotice] = useState('');
  async function copyContext(row?: LogRow) {
    try {
      const data = await diagnostics('read');
      setRows(data.rows);
      setEnabled(data.enabled);
      const index = row ? data.rows.findIndex(item => (item.firstTime ?? item.time) === (row.firstTime ?? row.time) && item.run === row.run &&
        item.trace === row.trace && item.action === row.action && item.phase === row.phase && item.detail === row.detail) : 0;
      if (index < 0 || !data.rows.length) { setNotice('记录已过期或已清空，请重新选择。'); return; }
      await navigator.clipboard.writeText(diagnosticText(data.rows, data.enabled, environmentInfo(), row ? index : undefined));
      setNotice('已复制脱敏摘要，可连同操作步骤和实际现象一起发给开发者。');
    } catch { setNotice('未能复制，请刷新后重试或导出日志。'); }
  }
  const [error, setError] = useState('');
  async function load(command: 'enable' | 'disable' | 'clear' | 'read' = 'read') {
    try {
      setNotice('');
      if (command !== 'read') await diagnostics(command);
      const data = await diagnostics('read');
      setRows(data.rows);
      setEnabled(data.enabled);
      setError('');
    } catch { setError('无法访问本地日志，请检查浏览器存储空间。'); }
  }
  useEffect(() => { void load(); }, []);
  const search = query.trim().toLowerCase();
  const results = rows.filter(row => (!onlyErrors || row.failed || row.warning) &&
    (!search || (row.action + ' ' + logDetail(row)).toLowerCase().includes(search)));
  return <section className="fb-card">
    <div className="fb-row">
      <h2>本地诊断日志</h2>
      <label><input type="checkbox" checked={enabled} onChange={() => load(enabled ? 'disable' : 'enable')} /> 记录日志</label>
    </div>
    <p>最多保留 7 天、10,000 条和 5 MB。临时编号仅在同一批次内有效。复制和导出均不会自动提交。</p>
    <div className="fb-row">
      <button className="btn-secondary" disabled={!results.length} onClick={() => copyContext(onlyErrors || search ? results[0] : undefined)}>
        <Copy size={14} />{onlyErrors || search ? '复制首条匹配记录的上下文' : '复制排查摘要'}
      </button>
      <small>{onlyErrors || search ? '包含附近的正常记录，最多 80 条' : '包含运行环境和最多 80 条日志，优先保留异常前后记录'}</small>
    </div>
    {notice && <p role="status">{notice}</p>}
    <div className="fb-row">
      <input className="fb-input" type="search" placeholder="搜索操作、原因或编号" aria-label="搜索日志" value={query} onChange={e => setQuery(e.target.value)} />
      {['AI 标题', 'AI 整理', 'AI 清扫'].map(name =>
        <button key={name} className="btn-secondary" aria-pressed={query === name}
          onClick={() => setQuery(query === name ? '' : name)}>{name}</button>)}
      <label><input type="checkbox" checked={onlyErrors} onChange={e => setOnlyErrors(e.target.checked)} /> 仅异常</label>
      <button className="btn-secondary" onClick={() => load()}><RefreshCw size={14} />刷新</button>
      <button className="btn-secondary" disabled={!results.length} onClick={() => exportRows(results, enabled, !!search || onlyErrors)}><Download size={14} />导出 {results.length} 条</button>
      <button className="fb-link" disabled={!rows.length} onClick={() => {
        if (confirm('清空本机所有诊断日志？此操作无法撤销。')) { clearPreview(); void load('clear'); }
      }}>清空</button>
    </div>
    {error && <div role="alert">{error}</div>}
    <div className="fb-log">
      {results.slice(0, limit).map((row, i) => <div key={i} className="fb-log-row" data-error={row.failed}>
        <time>{new Date(row.time).toLocaleString('zh-CN', { hour12: false })}</time>
        <strong>{logStatus(row)} · {row.action}</strong><span>{logDetail(row)}</span>
      </div>)}
      {!results.length && <div className="fb-empty">{rows.length ? '没有匹配的日志' : '暂无日志'}</div>}
      {results.length > limit && <button className="fb-link" onClick={() => setLimit(limit + 100)}>显示更多</button>}
    </div>
  </section>;
}

export function FeedbackPanel({ canReadLogs }: { canReadLogs: boolean }) {
  const [tab, setTab] = useState('提交反馈');
  const [kind, setKind] = useState(categories[0]);
  const [text, setText] = useState('');
  const [contact, setContact] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [includeLogs, setIncludeLogs] = useState(true);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const logs = includeLogs ? snapshot ?? '' : '';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copied, setCopied] = useState(false);
  const key = useRef('');
  const lastBody = useRef('');
  const environment = environmentInfo();

  async function addImages(files: File[]) {
    if (busy || !files.length) return;
    if (files.length + images.length > 3) { setError('最多添加 3 张截图'); return; }
    setBusy('正在处理截图…');
    setError('');
    try {
      const next = [];
      for (const file of files) next.push(await encodePhoto(file));
      setImages([...images, ...next]);
    } catch { setError('无法处理截图，请使用单张不超过 10 MB 的 PNG、JPEG 或 WebP 图片。'); }
    finally { setBusy(''); }
  }

  function attachLogs(checked: boolean) {
    setIncludeLogs(checked);
    setSnapshot(null);
    setCopied(false);
    setError('');
  }

  const loadingLogs = tab === '提交反馈' && !success && includeLogs && snapshot === null;
  useEffect(() => {
    if (!canReadLogs || !loadingLogs) return;
    let cancelled = false;
    diagnostics('read').then(data => {
      if (!cancelled) setSnapshot(diagnosticText(data.rows, data.enabled, environment));
    }).catch(() => {
      if (cancelled) return;
      setIncludeLogs(false);
      setError('本地日志暂时无法读取，可以直接提交。');
    });
    return () => { cancelled = true; };
  }, [canReadLogs, loadingLogs, environment]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!text.trim() || busy || loadingLogs) return;
    setBusy('正在提交…');
    setError('');
    const report = { kind, text: text.trim(), contact: contact.trim(), environment, images, logs };
    const body = JSON.stringify(report);
    if (body !== lastBody.current) {
      key.current = crypto.randomUUID().replaceAll('-', '');
      lastBody.current = body;
    }
    try {
      const result = await requestFeedback(key.current, report);
      let message = '已收到你的反馈，编号 #' + result.number;
      try {
        remember({ ...result, key: key.current, title: '[' + kind + '] ' + text.trim().slice(0, 72), time: Date.now() });
      } catch { message += '。本机未能保存查询凭证，请记下编号。'; }
      setSuccess(message);
      setImages([]); setText(''); setContact(''); attachLogs(true); key.current = ''; lastBody.current = '';
    } catch (reason) {
      const detail = reason instanceof Error && reason.constructor === Error ? reason.message : '请检查网络后重试';
      setError('尚未确认提交结果，' + detail + '。已保留当前内容。');
    } finally { setBusy(''); }
  }

  return <div className="fb-panel">
    <div className="fb-nav" aria-label="反馈与诊断">
      {['提交反馈', '我的反馈', '诊断日志'].map(name => <button key={name} type="button" disabled={!!busy}
        aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}
    </div>
    {tab === '我的反馈' ? <History /> : tab === '诊断日志' ? <LogViewer clearPreview={() => attachLogs(false)} /> :
      success ? <section className="fb-card fb-success" role="status">
        <CheckCircle2 size={36} /><h2>{success}</h2>
        <button className="btn-primary" onClick={() => setTab('我的反馈')}>查看进度</button>
        <button className="fb-link" onClick={() => setSuccess('')}>再写一条</button>
      </section> :
      <form className="fb-card" onSubmit={submit} data-dragging={draggingFiles}
        onDragOver={e => {
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = busy ? 'none' : 'copy';
          setDraggingFiles(!busy);
        }}
        onDragLeave={e => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDraggingFiles(false);
        }}
        onDrop={e => {
          setDraggingFiles(false);
          if (!e.dataTransfer.types.includes('Files')) return;
          e.preventDefault();
          void addImages(Array.from(e.dataTransfer.files));
        }}>
        <fieldset disabled={!!busy}>
          <div className="fb-row"><h2>反馈与建议</h2><small>{environment}</small></div>
          <div className="fb-types">{categories.map(name => <button key={name} type="button" aria-pressed={kind === name}
            onClick={() => setKind(name)}>{name}</button>)}</div>
          <label className="fb-field">{kind === categories[0] ? '问题描述' : '详细描述'}
            <textarea className="fb-input" value={text} required maxLength={3000} rows={5}
              onChange={e => { setText(e.target.value); setCopied(false); }}
              placeholder={kind === categories[0] ? '大约几点发生？你做了什么？实际结果和预期有什么不同？' : '说说你的想法和使用场景…'} />
          </label>
          <div className="fb-row">
            <label className="btn-secondary fb-upload"><ImagePlus size={15} />添加截图 · {images.length}/3
              <input type="file" multiple accept="image/png,image/jpeg,image/webp" disabled={images.length === 3}
                onChange={e => { void addImages(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
            </label>
            <small className="fb-drop-hint">{images.length === 3 ? '已达上限' : draggingFiles ? '松开添加截图' : '或将截图拖入表单'}</small>
            <small>{text.length} / 3000</small>
          </div>
          {images.length > 0 && <div className="fb-images">{images.map((image, i) => <div key={i}>
            <img src={image} draggable={false} alt={'截图 ' + (i + 1)} />
            <button type="button" aria-label={'移除截图 ' + (i + 1)} onClick={() => setImages(images.filter((_, n) => i !== n))}><X size={15} /></button>
          </div>)}</div>}
          <label className="fb-field">联系方式（选填）
            <input className="fb-input" maxLength={120} value={contact} onChange={e => setContact(e.target.value)} placeholder="如需回复，可留下邮箱或其他联系方式" />
          </label>
          <div className="fb-row">
            <label><input type="checkbox" checked={includeLogs} onChange={e => attachLogs(e.target.checked)} /> 附带脱敏日志，优先包含异常前后记录，最多 80 条（选填）</label>
            <button type="button" className="fb-link" onClick={() => setTab('诊断日志')}>查看本地日志</button>
          </div>
          {logs && <details open><summary>即将提交的日志摘要</summary><pre>{logs}</pre></details>}
          {error && <div role="alert">{error}</div>}
          <div className="fb-row fb-submit">
            {error && <button type="button" className="fb-link" onClick={async () => {
              try { await navigator.clipboard.writeText([kind, text, environment, logs].join('\n')); setCopied(true); }
              catch { setError('复制失败，请手动复制描述。'); }
            }}><Copy size={14} />{copied ? '已复制' : '复制反馈内容'}</button>}
            <button className="btn-primary" type="submit" disabled={!text.trim() || !!busy || loadingLogs}><Send size={15} />{busy || (loadingLogs ? '正在读取日志…' : '提交反馈')}</button>
          </div>
        </fieldset>
      </form>}
  </div>;
}
