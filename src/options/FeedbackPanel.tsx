import { language, tr } from '../shared/i18n';
import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bug,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  FileText,
  ImagePlus,
  Inbox,
  Lightbulb,
  Mail,
  MessageCircle,
  MessageSquarePlus,
  Monitor,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { trackUiEvent } from '../shared/analytics';
import { EmptyIllustration } from '../shared/EmptyIllustration';
import { diagnostics, type LogRow } from '../shared/diagnostics';
import { CategoryHero, SettingRowLead } from './SettingsParts';
import {
  categories,
  diagnosticExport,
  diagnosticText,
  encodePhoto,
  environmentInfo,
  forget,
  logDetail,
  logStatus,
  receipts,
  remember,
  requestFeedback,
} from './feedback';
import './feedback.css';

export type FeedbackTab = '提交反馈' | '我的反馈' | '诊断日志';

const categoryMeta: Record<string, typeof Bug> = {
  问题反馈: Bug,
  功能需求: Lightbulb,
  改进建议: Sparkles,
  其他: MessageCircle,
};

function exportRows(rows: LogRow[], enabled: boolean, filtered: boolean) {
  const report = diagnosticExport(rows, enabled, environmentInfo(), filtered);
  const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'twigdesk-diagnostics-' + Date.now() + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function summarizeLogHeader(logs: string) {
  const statsLine = logs.split('\n')[1] ?? '';
  const match = statsLine.match(/(\d+)\s*条\s*·\s*失败\s*(\d+)\s*·\s*注意\s*(\d+)/);
  if (!match) return '';
  const [, total, failures, warnings] = match;
  const parts = [tr("{0} 条", total)];
  if (Number(failures) > 0) parts.push(tr("失败 {0}", failures));
  if (Number(warnings) > 0) parts.push(tr("注意 {0}", warnings));
  return parts.join(' · ');
}

function History({
  onGoSubmit,
  onCountChange,
}: {
  onGoSubmit: () => void;
  onCountChange: (count: number) => void;
}) {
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
        if (receipts().some((other) => other.key === item.key)) remember({ ...item, ...result });
      } catch {
        failures++;
      }
    }
    const updated = receipts();
    setItems(updated);
    onCountChange(updated.length);
    setMessage(failures ? tr("部分状态暂时无法更新，已保留上次结果。") : tr("状态已更新"));
    setBusy(false);
  }

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled && items.length) void refresh();
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="opt-cat-panel view-panel-enter">
      <CategoryHero
        art="history"
        tint="teal"
        title={tr("我的反馈进度")}
        description={tr("查询凭证只存在当前浏览器。删掉本机记录后就没法再查进度，但已经提交的反馈不受影响。")}
      />
      <section className="opt-section">
        <h2 className="opt-section-title-lg">
          <Inbox size={16} aria-hidden="true" />
          {tr("提交记录")} </h2>
        <div className="fb-card opt-card">
          <div className="opt-row">
            <SettingRowLead
              icon={<Inbox size={17} />}
              tint="teal"
              title={tr("本机反馈列表")}
              description={items.length ? tr("当前记录了 {0} 条反馈，可随时刷新最新处理进度。", items.length) : tr("在这台设备上提交反馈后，会在这里保留查询凭证。")}
            />
            <button
              type="button"
              className="btn-secondary"
              disabled={!items.length || busy}
              onClick={refresh}
            >
              <RefreshCw size={14} className={busy ? 'fb-spin' : undefined} aria-hidden="true" />
              {busy ? tr("更新中…") : tr("刷新状态")}
            </button>
          </div>

          <p className="fb-status-strip" role="status">{message}</p>

          {items.length === 0 ? (
            <div className="fb-empty">
              <EmptyIllustration variant="idle" size={104} />
              <p>{tr("这台设备上还没有提交过反馈")}</p>
              <button type="button" className="btn-primary" onClick={onGoSubmit}>
                <MessageSquarePlus size={14} aria-hidden="true" />
                {tr("去提交一条")} </button>
            </div>
          ) : (
            <div className="fb-record-list">
              {items.map((item) => (
                <div className="fb-record" key={item.key}>
                  <div className="fb-record-main">
                    <div className="fb-record-head">
                      <span className="fb-issue-num">#{item.number}</span>
                      <strong>{item.title}</strong>
                    </div>
                    <time>{new Date(item.time).toLocaleString(language, { hour12: false })}</time>
                  </div>
                  <div className="fb-record-actions">
                    <span className="fb-badge" data-status={item.status}>{tr(item.status)}</span>
                    <button
                      type="button"
                      className="btn-danger-icon"
                      title={tr("删除本机记录")}
                      aria-label={tr("删除反馈 #{0}", item.number)}
                      disabled={busy}
                      onClick={() => {
                        if (!confirm(tr("删除本机记录后无法再查询这条反馈，确定删除？"))) return;
                        forget(item.key);
                        const next = receipts();
                        setItems(next);
                        onCountChange(next.length);
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function LogViewer({ clearPreview }: { clearPreview: () => void }) {
  const [rows, setRows] = useState<LogRow[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [onlyErrors, setOnlyErrors] = useState(false);
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(100);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function copyContext(row?: LogRow) {
    try {
      const data = await diagnostics('read');
      setRows(data.rows);
      setEnabled(data.enabled);
      const index = row
        ? data.rows.findIndex(
            (item) =>
              (item.firstTime ?? item.time) === (row.firstTime ?? row.time) &&
              item.run === row.run &&
              item.trace === row.trace &&
              item.action === row.action &&
              item.phase === row.phase &&
              item.detail === row.detail,
          )
        : 0;
      if (index < 0 || !data.rows.length) {
        setNotice(tr("记录已过期或已清空，请重新选择。"));
        return;
      }
      await navigator.clipboard.writeText(
        diagnosticText(data.rows, data.enabled, environmentInfo(), row ? index : undefined),
      );
      setNotice(tr("已复制脱敏摘要，可连同操作步骤和实际现象一起发给开发者。"));
    } catch {
      setNotice(tr("未能复制，请刷新后重试或导出日志。"));
    }
  }

  async function load(command: 'enable' | 'disable' | 'clear' | 'read' = 'read') {
    try {
      setNotice('');
      if (command !== 'read') await diagnostics(command);
      const data = await diagnostics('read');
      setRows(data.rows);
      setEnabled(data.enabled);
      setError('');
    } catch {
      setError(tr("无法访问本地日志，请检查浏览器存储空间。"));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const search = query.trim().toLowerCase();
  const failedCount = rows.filter((row) => row.failed).length;
  const warningCount = rows.filter((row) => row.warning && !row.failed).length;
  const results = rows.filter(
    (row) =>
      (!onlyErrors || row.failed || row.warning) &&
      (!search || (row.action + ' ' + tr(row.action) + ' ' + logDetail(row)).toLowerCase().includes(search)),
  );
  const hasFilter = Boolean(search || onlyErrors);

  return (
    <div className="opt-cat-panel view-panel-enter">
      <CategoryHero
        art="diagnostics"
        tint="indigo"
        title={tr("本地诊断日志")}
        description={tr("最多保留 7 天（10,000 条 / 5 MB），只在本地保存；复制和导出都不会自动发给任何人。")}
      />
      <section className="opt-section">
        <h2 className="opt-section-title-lg">
          <FileText size={16} aria-hidden="true" />
          {tr("日志管理与排查")} </h2>
        <div className="fb-card opt-card">
          <div className="opt-row">
            <SettingRowLead
              icon={<FileText size={17} />}
              tint="indigo"
              title={tr("记录本地诊断日志")}
              description={tr("开启后会记录不含网址、标题和密钥的脱敏操作轨迹，便于定位异常。")}
              titleId="fb-diag-record-label"
            />
            <input
              type="checkbox"
              role="switch"
              className="fb-switch"
              aria-labelledby="fb-diag-record-label"
              checked={enabled}
              onChange={() => load(enabled ? 'disable' : 'enable')}
            />
          </div>

          <div className="title-stats fb-log-stats">
            <div>
              <span>{tr("本地记录")}</span>
              <strong>{tr("{0} 条", rows.length)}</strong>
            </div>
            <div className={failedCount > 0 ? 'is-danger' : undefined}>
              <span>{tr("失败")}</span>
              <strong>{tr("{0} 条", failedCount)}</strong>
            </div>
            <div className={warningCount > 0 ? 'is-warning' : undefined}>
              <span>{tr("注意")}</span>
              <strong>{tr("{0} 条", warningCount)}</strong>
            </div>
          </div>

          <div className="opt-row opt-row-stack-mobile fb-row fb-diag-row">
            <SettingRowLead
              icon={<Copy size={17} />}
              tint="blue"
              title={tr("排查摘要与导出")}
              description={
                hasFilter
                  ? tr("复制首条匹配记录附近的正常上下文，最多 80 条。")
                  : tr("包含运行环境和最多 80 条日志，优先保留异常前后记录。")
              }
            />
            <div className="fb-diag-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={!results.length}
                onClick={() => copyContext(hasFilter ? results[0] : undefined)}
              >
                <Copy size={14} aria-hidden="true" />
                {hasFilter ? tr("复制首条匹配记录的上下文") : tr("复制排查摘要")}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={!results.length}
                onClick={() => exportRows(results, enabled, hasFilter)}
              >
                <Download size={14} aria-hidden="true" />
                {tr("导出")} {results.length} {tr("条")} </button>
              <button type="button" className="btn-secondary" onClick={() => load()}>
                <RefreshCw size={14} aria-hidden="true" />
                {tr("刷新")} </button>
              <button
                type="button"
                className="fb-link fb-clear-link"
                disabled={!rows.length}
                onClick={() => {
                  if (confirm(tr("清空本机所有诊断日志？此操作无法撤销。"))) {
                    clearPreview();
                    void load('clear');
                  }
                }}
              >
                <Trash2 size={13} aria-hidden="true" />
                {tr("清空")} </button>
            </div>
          </div>

          {notice && (
            <p className="fb-notice-bar" role="status">
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>{notice}</span>
            </p>
          )}
          {error && (
            <div className="fb-alert-row" role="alert">
              <AlertCircle size={15} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <div className="opt-toolbar fb-log-filters">
            <div className="fb-search-wrap">
              <Search size={14} className="rule-search-icon" aria-hidden="true" />
              <input
                className="fb-input fb-search-input"
                type="search"
                placeholder={tr("搜索操作、原因或编号")}
                aria-label={tr("搜索日志")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <button
                  type="button"
                  className="rule-search-clear"
                  aria-label={tr("清空搜索")}
                  onClick={() => setQuery('')}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="fb-filter-chips">
              {['AI 标题', 'AI 整理', 'AI 清扫'].map((name) => (
                <button
                  key={name}
                  type="button"
                  className={`sg-tag-chip fb-filter-chip ${query === name ? 'is-active' : ''}`}
                  aria-pressed={query === name}
                  onClick={() => setQuery(query === name ? '' : name)}
                >
                  {tr(name)}
                </button>
              ))}
              <label className={`fb-error-toggle ${onlyErrors ? 'is-active' : ''}`}>
                <input
                  type="checkbox"
                  checked={onlyErrors}
                  onChange={(e) => setOnlyErrors(e.target.checked)}
                />
                <span>{tr("仅异常")}</span>
              </label>
            </div>
          </div>

          <div className="fb-log">
            {results.slice(0, limit).map((row, i) => (
              <div
                key={i}
                className="fb-log-row"
                data-error={row.failed}
                data-warning={row.warning && !row.failed}
              >
                <time>{new Date(row.time).toLocaleString(language, { hour12: false })}</time>
                <strong className="fb-log-action">
                  <span className="fb-log-dot" aria-hidden="true" />
                  {logStatus(row)} · {tr(row.action)}
                </strong>
                <span className="fb-log-detail">{logDetail(row)}</span>
                <button
                  type="button"
                  className="btn-ghost-sm fb-log-copy"
                  title={tr("复制此条上下文")}
                  aria-label={tr("复制此条上下文")}
                  onClick={() => void copyContext(row)}
                >
                  <Copy size={13} />
                </button>
              </div>
            ))}
            {!results.length && (
              <div className="fb-empty">
                <EmptyIllustration variant={rows.length ? 'noResult' : 'noContent'} size={96} />
                <p>{rows.length ? tr("没有找到匹配的日志") : tr("暂时还没有日志记录")}</p>
                {rows.length > 0 && hasFilter && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setQuery('');
                      setOnlyErrors(false);
                    }}
                  >
                    {tr("清除筛选条件")} </button>
                )}
              </div>
            )}
            {results.length > limit && (
              <div className="fb-log-more">
                <button type="button" className="btn-secondary" onClick={() => setLimit(limit + 100)}>{tr("显示更多（还有 {0} 条）", results.length - limit)}</button>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

export function FeedbackPanel({
  canReadLogs,
  tab,
  receiptCount = 0,
  onTabChange,
  onBusyChange,
  onReceiptCountChange,
}: {
  canReadLogs: boolean;
  tab: FeedbackTab;
  receiptCount?: number;
  onTabChange: (next: FeedbackTab) => void;
  onBusyChange?: (busy: boolean) => void;
  onReceiptCountChange?: (count: number) => void;
}) {
  const [kind, setKind] = useState(categories[0]);
  const [text, setText] = useState('');
  const [contact, setContact] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [previewImage, setPreviewImage] = useState<{ src: string; index: number } | null>(null);
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [includeLogs, setIncludeLogs] = useState(true);
  const [snapshot, setSnapshot] = useState<string | null>(null);
  const logs = includeLogs ? snapshot ?? '' : '';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copied, setCopied] = useState(false);
  const [envCopied, setEnvCopied] = useState(false);
  const key = useRef('');
  const lastBody = useRef('');
  const previewDialog = useRef<HTMLDialogElement>(null);
  const environment = environmentInfo();

  useEffect(() => {
    onBusyChange?.(Boolean(busy));
  }, [busy, onBusyChange]);

  useEffect(() => {
    onReceiptCountChange?.(receipts().length);
  }, [onReceiptCountChange]);

  useEffect(() => {
    if (previewImage) previewDialog.current?.showModal();
    return () => previewDialog.current?.close();
  }, [previewImage]);

  const addImagesRef = useRef<(files: File[]) => Promise<void>>(async () => {});

  async function addImages(files: File[]) {
    if (busy || !files.length) return;
    if (files.length + images.length > 3) {
      setError(tr("最多添加 3 张截图"));
      return;
    }
    setBusy(tr("正在处理截图…"));
    setError('');
    try {
      const next = [];
      for (const file of files) next.push(await encodePhoto(file));
      setImages([...images, ...next]);
    } catch {
      setError(tr("无法处理截图，请使用单张不超过 10 MB 的 PNG、JPEG 或 WebP 图片。"));
    } finally {
      setBusy('');
    }
  }
  addImagesRef.current = addImages;

  const canPasteImages = tab === '提交反馈' && !success && !previewImage;
  useEffect(() => {
    if (!canPasteImages) return;
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items?.length) return;
      const files = Array.from(items)
        .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
        .map((item) => item.getAsFile())
        .filter((file): file is File => Boolean(file));
      if (!files.length) return;
      event.preventDefault();
      void addImagesRef.current(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [canPasteImages]);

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
    diagnostics('read')
      .then((data) => {
        if (!cancelled) setSnapshot(diagnosticText(data.rows, data.enabled, environment));
      })
      .catch(() => {
        if (cancelled) return;
        setIncludeLogs(false);
        setError(tr("本地日志暂时无法读取，可以直接提交。"));
      });
    return () => {
      cancelled = true;
    };
  }, [canReadLogs, loadingLogs, environment]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!text.trim() || busy || loadingLogs) return;
    setBusy(tr("正在提交…"));
    setError('');
    const report = { kind, text: text.trim(), contact: contact.trim(), environment, images, logs };
    const body = JSON.stringify(report);
    if (body !== lastBody.current) {
      key.current = crypto.randomUUID().replaceAll('-', '');
      lastBody.current = body;
    }
    try {
      const result = await requestFeedback(key.current, report);
      const feedbackKindMap: Record<string, string> = {
        问题反馈: 'bug',
        功能需求: 'enhancement',
        改进建议: 'suggestion',
        其他: 'question',
      };
      trackUiEvent(
        'feedback_submitted',
        {
          kind: feedbackKindMap[kind] ?? 'question',
          has_images: images.length > 0,
          has_logs: Boolean(logs),
        },
        'options',
      );
      let message = tr("已收到你的反馈，编号 #") + result.number;
      try {
        remember({
          ...result,
          key: key.current,
          title: '[' + kind + '] ' + text.trim().slice(0, 72),
          time: Date.now(),
        });
        onReceiptCountChange?.(receipts().length);
      } catch {
        message += tr("。本机未能保存查询凭证，请记下编号。");
      }
      setSuccess(message);
      setImages([]);
      setText('');
      setContact('');
      attachLogs(true);
      key.current = '';
      lastBody.current = '';
    } catch (reason) {
      const detail = reason instanceof Error && reason.constructor === Error ? reason.message : tr("请检查网络后重试");
      setError(tr("尚未确认提交结果，") + detail + tr("。已保留当前内容。"));
    } finally {
      setBusy('');
    }
  }

  const logMeta = logs ? summarizeLogHeader(logs) : '';

  return (
    <div className="fb-panel opt-content">
      {tab !== '诊断日志' && (
        <div className="opt-subtabs fb-subtabs" role="tablist" aria-label={tr("意见反馈视图切换")}>
          <button
            type="button"
            role="tab"
            id="fb-subtab-submit"
            aria-selected={tab === '提交反馈'}
            disabled={Boolean(busy)}
            className={`opt-subtab ${tab === '提交反馈' ? 'active' : ''}`}
            onClick={() => onTabChange('提交反馈')}
          >
            <MessageSquarePlus size={14} aria-hidden="true" />
            <span>{tr("提交反馈")}</span>
          </button>
          <button
            type="button"
            role="tab"
            id="fb-subtab-history"
            aria-selected={tab === '我的反馈'}
            disabled={Boolean(busy)}
            className={`opt-subtab ${tab === '我的反馈' ? 'active' : ''}`}
            onClick={() => onTabChange('我的反馈')}
          >
            <Inbox size={14} aria-hidden="true" />
            <span>{tr("我的反馈进度")}</span>
            {receiptCount > 0 && <span className="opt-subtab-badge">{receiptCount}</span>}
          </button>
        </div>
      )}
      {tab === '我的反馈' ? (
        <History
          onGoSubmit={() => onTabChange('提交反馈')}
          onCountChange={(count) => onReceiptCountChange?.(count)}
        />
      ) : tab === '诊断日志' ? (
        <LogViewer clearPreview={() => attachLogs(false)} />
      ) : (
        <div className="opt-cat-panel view-panel-enter">
            <CategoryHero
              art="feedback"
              tint="blue"
              title={tr("提交反馈")}
              description={tr("遇到异常、有功能想法或改进建议都可以直接发给我们，必要时可附带截图和脱敏日志。")}
            >
              <button
                type="button"
                className="fb-env-pill"
                title={tr("点击复制运行环境信息")}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(environment);
                    setEnvCopied(true);
                    setTimeout(() => setEnvCopied(false), 1800);
                  } catch {
                    /* Clipboard may be unavailable in restricted contexts. */
                  }
                }}
              >
                <Monitor size={12} aria-hidden="true" />
                <span>{environment}</span>
                {envCopied ? <Check size={12} className="fb-env-copied" aria-hidden="true" /> : <Copy size={11} className="fb-env-copy-icon" aria-hidden="true" />}
              </button>
            </CategoryHero>

            {success ? (
              <section className="fb-card opt-card fb-success" role="status">
                <EmptyIllustration variant="success" size={116} />
                <h2>{success}</h2>
                <p>{tr("查询凭证已保存在当前浏览器，可随时查看最新处理状态。")}</p>
                <div className="fb-success-actions">
                  <button type="button" className="btn-primary" onClick={() => onTabChange('我的反馈')}>
                    {tr("查看进度")} </button>
                  <button type="button" className="btn-secondary" onClick={() => setSuccess('')}>
                    {tr("再写一条")} </button>
                </div>
              </section>
            ) : (
              <section className="opt-section">
                <h2 className="opt-section-title-lg">
                  <MessageSquarePlus size={16} aria-hidden="true" />
                  {tr("填写反馈")} </h2>
                <form
                  className="fb-card opt-card"
                  onSubmit={submit}
                  data-dragging={draggingFiles}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes('Files')) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = busy ? 'none' : 'copy';
                    setDraggingFiles(!busy);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDraggingFiles(false);
                  }}
                  onDrop={(e) => {
                    setDraggingFiles(false);
                    if (!e.dataTransfer.types.includes('Files')) return;
                    e.preventDefault();
                    void addImages(Array.from(e.dataTransfer.files));
                  }}
                >
                  <fieldset disabled={!!busy}>
                    <div className="opt-row fb-row-block">
                      <div className="fb-block-head">
                        <span className="opt-row-title">{tr("反馈类型")}</span>
                      </div>
                      <div className="fb-types" role="group" aria-label={tr("反馈类型")}>
                        {categories.map((name) => {
                          const TypeIcon = categoryMeta[name] ?? MessageCircle;
                          return (
                            <button
                              key={name}
                              type="button"
                              aria-pressed={kind === name}
                              onClick={() => setKind(name)}
                            >
                              <TypeIcon size={14} aria-hidden="true" />
                              <span>{tr(name)}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="opt-row fb-row-block">
                      <label className="fb-field">
                        <span className="fb-field-head">
                          <span className="opt-row-title">
                            {kind === categories[0] ? tr("问题描述") : tr("详细描述")}
                          </span>
                          <small className={`fb-char-count ${text.length >= 2700 ? 'is-near-limit' : ''}`}>
                            {text.length} / 3000
                          </small>
                        </span>
                        <textarea
                          className="fb-input"
                          value={text}
                          required
                          maxLength={3000}
                          rows={5}
                          onKeyDown={(e) => {
                            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                              e.preventDefault();
                              e.currentTarget.form?.requestSubmit();
                            }
                          }}
                          onChange={(e) => {
                            setText(e.target.value);
                            setCopied(false);
                          }}
                          placeholder={
                            kind === categories[0]
                              ? tr("大约几点发生？你做了什么？实际结果和预期有什么不同？")
                              : tr("说说你的想法和使用场景…")
                          }
                        />
                      </label>

                      <div className="fb-attachments">
                        <label
                          className={`fb-upload ${images.length === 3 ? 'is-disabled' : ''} ${images.length > 0 ? 'is-compact' : ''}`}
                        >
                          <span className="fb-upload-icon opt-tint-blue" aria-hidden="true">
                            <ImagePlus size={18} />
                          </span>
                          <span className="fb-upload-copy">
                            <span className="fb-upload-title">
                              <span>
                                {images.length === 3
                                  ? tr("已达 3 张截图上限")
                                  : draggingFiles
                                    ? tr("松开即可添加截图")
                                    : tr("点击选择截图，或将截图拖入此处")}
                              </span>
                              <span className="fb-upload-count">{images.length} / 3</span>
                            </span>
                            <small className="fb-drop-hint">
                              {images.length === 3
                                ? tr("移除下方已有截图后可继续添加")
                                : tr("也可在本页或输入框内按 Command+V（Mac）/ Ctrl+V（Windows）粘贴截图，支持 PNG、JPEG、WebP")}
                            </small>
                          </span>
                          <input
                            type="file"
                            multiple
                            accept="image/png,image/jpeg,image/webp"
                            disabled={images.length === 3}
                            onChange={(e) => {
                              void addImages(Array.from(e.target.files ?? []));
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>

                      {images.length > 0 && (
                        <div className="fb-images">
                          {images.map((image, i) => (
                            <div className="fb-image-tile" key={i}>
                              <button
                                type="button"
                                className="fb-image-preview-btn"
                                title={tr("查看大图")}
                                aria-label={tr("查看大图 截图 {0}", i + 1)}
                                onClick={() => setPreviewImage({ src: image, index: i })}
                              >
                                <img src={image} draggable={false} alt={tr("截图 ") + (i + 1)} />
                                <span className="fb-image-zoom" aria-hidden="true">
                                  <ZoomIn size={14} />
                                </span>
                              </button>
                              <button
                                type="button"
                                className="fb-image-remove"
                                aria-label={tr("移除截图 ") + (i + 1)}
                                onClick={() => setImages(images.filter((_, n) => i !== n))}
                              >
                                <X size={13} />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="opt-row opt-row-stack-mobile">
                      <SettingRowLead
                        icon={<Mail size={17} />}
                        tint="teal"
                        title={tr("联系方式（选填）")}
                        description={tr("如需回复，可留下邮箱或其他联系方式。")}
                        titleId="fb-contact-label"
                      />
                      <input
                        className="fb-input fb-contact-input"
                        aria-labelledby="fb-contact-label"
                        maxLength={120}
                        value={contact}
                        onChange={(e) => setContact(e.target.value)}
                        placeholder={tr("邮箱或其他联系方式")}
                      />
                    </div>

                    <div className="opt-row fb-log-row-toggle">
                      <SettingRowLead
                        icon={<ShieldCheck size={17} />}
                        tint="indigo"
                        title={tr("附带脱敏日志（选填）")}
                        description={tr("优先包含异常前后记录，最多 80 条；不含网址、标题或密钥。")}
                        titleId="fb-attach-logs-label"
                        descId="fb-attach-logs-desc"
                      />
                      <div className="opt-inline-control">
                        <button
                          type="button"
                          className="btn-link-subtle fb-link"
                          onClick={() => onTabChange('诊断日志')}
                        >
                          {tr("查看本地日志")} </button>
                        <input
                          type="checkbox"
                          role="switch"
                          className="fb-switch"
                          aria-labelledby="fb-attach-logs-label"
                          aria-describedby="fb-attach-logs-desc"
                          checked={includeLogs}
                          onChange={(e) => attachLogs(e.target.checked)}
                        />
                      </div>
                    </div>

                    {logs && (
                      <details className="opt-info-disclosure fb-log-disclosure">
                        <summary>
                          <ChevronDown size={14} className="opt-info-chevron" aria-hidden="true" />
                          <span>{tr("即将提交的日志摘要")}</span>
                          {logMeta && <span className="fb-summary-pill">{logMeta}</span>}
                        </summary>
                        <div className="fb-pre-wrap">
                          <pre>{logs}</pre>
                        </div>
                      </details>
                    )}

                    {error && (
                      <div className="fb-alert-row" role="alert">
                        <AlertCircle size={15} aria-hidden="true" />
                        <span>{error}</span>
                      </div>
                    )}

                    <div className="opt-toolbar fb-row fb-submit">
                      {error ? (
                        <button
                          type="button"
                          className="fb-link"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText([kind, text, environment, logs].join('\n'));
                              setCopied(true);
                            } catch {
                              setError(tr("复制失败，请手动复制描述。"));
                            }
                          }}
                        >
                          <Copy size={14} aria-hidden="true" />
                          {copied ? tr("已复制") : tr("复制反馈内容")}
                        </button>
                      ) : (
                        <span className="fb-shortcut-hint">
                          {tr("在输入框按")} <kbd>Command</kbd>+<kbd>Enter</kbd> / <kbd>Ctrl</kbd>+<kbd>Enter</kbd> {tr("快速提交")} </span>
                      )}
                      <button
                        className="btn-primary"
                        type="submit"
                        disabled={!text.trim() || !!busy || loadingLogs}
                      >
                        <Send size={14} aria-hidden="true" />
                        {busy || (loadingLogs ? tr("正在读取日志…") : tr("提交反馈"))}
                      </button>
                    </div>
                  </fieldset>
                </form>
              </section>
            )}
          </div>
      )}

      {previewImage && (
        <dialog
          ref={previewDialog}
          className="snapshot-dialog fb-lightbox"
          aria-label={tr("截图 {0} 预览", previewImage.index + 1)}
          onClick={(e) => {
            if (e.target === previewDialog.current) setPreviewImage(null);
          }}
          onCancel={() => setPreviewImage(null)}
        >
          <header className="snapshot-dialog-head">
            <h2>{tr("截图 {0}", previewImage.index + 1)}</h2>
            <button
              type="button"
              className="btn-ghost-sm"
              aria-label={tr("关闭预览")}
              onClick={() => setPreviewImage(null)}
            >
              <X size={16} />
            </button>
          </header>
          <div className="fb-lightbox-body">
            <img src={previewImage.src} alt={tr("截图 {0}", previewImage.index + 1)} />
          </div>
        </dialog>
      )}
    </div>
  );
}
