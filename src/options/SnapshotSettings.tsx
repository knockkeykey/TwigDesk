import { language, tr } from '../shared/i18n';
import React, { useEffect, useRef, useState } from 'react';
import { Camera, ChevronDown, Clock, HardDrive, History, RotateCcw, X } from 'lucide-react';
import { TagIllustration } from './TagIllustration';
import { sendMessage } from '../shared/runtime';
import { realTabCount } from '../shared/virtualTabs';
import { snapshotTabs, type Snapshot, type SnapshotList } from '../shared/snapshots';
import { buildWorkspaceRootRows, type TreeTabItem } from '../shared/tree';
import { SettingRowLead } from './SettingsParts';

const time = (value: number) => new Date(value).toLocaleString(language, { hour12: false });
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
interface Result { ok: boolean; error?: string; workspaceIds?: string[]; missingImages?: string[]; partial?: boolean }

export const SnapshotSettings: React.FC<{ beforeRestore?: () => Promise<void>; afterRestore?: () => Promise<void> }> = ({ beforeRestore, afterRestore }) => {
  const [list, setList] = useState<SnapshotList | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [preview, setPreview] = useState<Snapshot | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [ungrouped, setUngrouped] = useState(false);
  const [widgets, setWidgets] = useState(false);
  const [restoreSettings, setRestoreSettings] = useState(false);
  const [missingCount, setMissingCount] = useState(0);
  const requestId = useRef('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [restoredIds, setRestoredIds] = useState<string[] | null>(null);
  const [done, setDone] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);

  const refresh = async () => {
    const result = await sendMessage<SnapshotList & Result>({ type: 'LIST_SNAPSHOTS' });
    if (!result.ok) throw new Error(result.error || tr("无法读取快照"));
    setList(result);
  };
  useEffect(() => {
    const reload = () => { refresh().catch(err => setError(errorText(err))); };
    reload();
    const changed = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && (changes.tabspace_snapshots_v1 || changes.tabspace_snapshot_status_v1)) reload();
    };
    if (typeof chrome !== 'undefined') chrome.storage?.onChanged?.addListener(changed);
    return () => { if (typeof chrome !== 'undefined') chrome.storage?.onChanged?.removeListener(changed); };
  }, []);
  useEffect(() => {
    if (preview) dialog.current?.showModal();
    return () => dialog.current?.close();
  }, [preview]);
  useEffect(() => {
    if (list && window.location.hash === '#snapshots') document.getElementById('snapshots')?.scrollIntoView();
  }, [Boolean(list)]);

  const perform = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (err) { setError(errorText(err)); }
    finally { setBusy(false); }
  };
  const create = () => perform(async () => {
    const result = await sendMessage<Result>({ type: 'CREATE_SNAPSHOT' });
    if (!result.ok) throw new Error(result.error || tr("快照保存失败"));
    await refresh(); setNotice(tr("快照已保存"));
  });
  const showPreview = (snapshotId: string) => perform(async () => {
    const result = await sendMessage<Result & { snapshot: Snapshot }>({ type: 'GET_SNAPSHOT', snapshotId });
    if (!result.ok) throw new Error(result.error || tr("快照读取失败"));
    setSelected(new Set(result.snapshot.data.workspaces.map(ws => ws.id)));
    setUngrouped(snapshotTabs(result.snapshot.data, null).length > 0);
    setWidgets(false); setRestoreSettings(false); setMissingCount(0);
    requestId.current = crypto.randomUUID(); setRestoredIds(null); setDone(false); setPreview(result.snapshot);
  });
  const restore = () => perform(async () => {
    if (!preview) return;
    await beforeRestore?.();
    let skippedImages = missingCount;
    if (restoredIds) {
      for (const workspaceId of restoredIds) {
        const result = await sendMessage<Result>({ type: 'RECOVER_WORKSPACE_TABS', workspaceId });
        if (!result.ok) throw new Error(result.error || tr("部分链接仍未恢复，请稍后继续"));
      }
    } else {
      const check = await sendMessage<Result>({ type: 'CHECK_SNAPSHOT_IMAGES', snapshotId: preview.id,
        workspaceIds: [...selected] });
      if (!check.ok) throw new Error(check.error || tr("无法检查原图"));
      const missing = check.missingImages?.length ?? 0;
      setMissingCount(missing); skippedImages = missing;
      if (missing && !window.confirm(tr("有 {0} 张原图缺失或损坏。仅恢复可用内容？缺失原图不会生成空图片卡片，原快照会保留。", missing))) {
        setError(tr("有 {0} 张原图缺失，恢复尚未开始；可从完整备份补回后重试", missing)); return;
      }
      if (restoreSettings && !window.confirm(tr("恢复全局设置会影响所有工作区的标签规则、主题等设置；当前 API Key 会保留。继续？"))) return;
      const result = await sendMessage<Result>({ type: 'RESTORE_SNAPSHOT', snapshotId: preview.id,
        workspaceIds: [...selected], includeUngrouped: ungrouped, includeWidgets: widgets,
        restoreSettings, allowMissingImages: missing > 0, requestId: requestId.current });
      if (result.workspaceIds) setRestoredIds(result.workspaceIds);
      if (result.workspaceIds && restoreSettings) await afterRestore?.();
      if (!result.ok) throw new Error(result.error || tr("恢复失败"));
    }
    setDone(true); setNotice(tr("{0}已创建恢复副本，可在侧栏查看", skippedImages ? tr("部分恢复完成，跳过 {0} 张缺失原图；", skippedImages) : '')); await refresh();
  });
  useEffect(() => {
    if (!preview || done) return;
    let active = true;
    sendMessage<Result>({ type: 'CHECK_SNAPSHOT_IMAGES', snapshotId: preview.id, workspaceIds: [...selected] })
      .then(result => { if (active && result.ok) setMissingCount(result.missingImages?.length ?? 0); }).catch(() => {});
    return () => { active = false; };
  }, [preview, selected, done]);
  const rename = (id: string, current: string) => {
    const label = window.prompt(tr("快照名称（1–80 个字）"), current);
    if (label === null) return;
    void perform(async () => {
      const result = await sendMessage<Result>({ type: 'RENAME_SNAPSHOT', snapshotId: id, label });
      if (!result.ok) throw new Error(result.error || tr("重命名失败"));
      await refresh(); setNotice(tr("快照已重命名"));
    });
  };
  const remove = (id: string) => {
    if (!window.confirm(tr("删除这份快照？删除后不能从此恢复点找回；当前工作区不受影响。建议先导出完整备份。"))) return;
    void perform(async () => {
      const result = await sendMessage<Result>({ type: 'DELETE_SNAPSHOT', snapshotId: id });
      if (!result.ok) throw new Error(result.error || tr("删除失败"));
      await refresh(); setNotice(tr("快照已删除"));
    });
  };
  const count = preview ? preview.data.workspaces.filter(ws => selected.has(ws.id))
    .reduce((n, ws) => n + realTabCount(snapshotTabs(preview.data, ws.id)), ungrouped ? realTabCount(snapshotTabs(preview.data, null)) : 0) : 0;
  const renderBranch = (item: TreeTabItem, depth = 0): React.ReactNode => (
    <React.Fragment key={item.node.tabId}>
      <div className="snapshot-link" style={{ paddingLeft: 12 + depth * 16 }} title={item.node.url}>
        <span aria-hidden="true">{depth ? '↳' : '·'}</span><span>{item.node.title || item.node.url || tr("新标签页")}</span>
      </div>
      {item.children.map(child => renderBranch(child, depth + 1))}
    </React.Fragment>
  );

  return <section className="opt-section" id="snapshots">
    <div className="opt-section-head">
      <h2 className="opt-section-title-lg"><History size={16} aria-hidden="true" /> {tr("自动快照与恢复")}</h2>
      <button type="button" className="btn-ghost-sm snapshot-history-toggle"
        aria-expanded={historyOpen} aria-controls="snapshot-history" onClick={() => setHistoryOpen(open => !open)}>
        {historyOpen ? tr("收起历史") : list?.snapshots.length ? tr("查看历史 ({0})", list.snapshots.length) : tr("查看历史")}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
    </div>
    <div className="opt-card">
      <div className="opt-row snapshot-controls">
        <SettingRowLead
          icon={<Clock size={17} />}
          tint="blue"
          title={tr("定时自动存快照")}
          description={tr("工作区有变动时自动保存，整理、清理或删除前也会保存。")}
        />
        <div className="snapshot-actions">
          <select aria-label={tr("定时快照频率")} className="rule-input" value={list?.intervalMinutes ?? 15}
            disabled={busy || !list} onChange={event => {
              const intervalMinutes = Number(event.target.value);
              void perform(async () => {
                const result = await sendMessage<Result>({ type: 'CONFIGURE_SNAPSHOTS', intervalMinutes });
                if (!result.ok) throw new Error(result.error || tr("定时设置失败"));
                await refresh(); setNotice(tr("定时快照设置已更新"));
              });
            }}>
            <option value={5}>{tr("每 5 分钟")}</option><option value={15}>{tr("每 15 分钟")}</option>
            <option value={30}>{tr("每 30 分钟")}</option><option value={60}>{tr("每小时")}</option><option value={0}>{tr("关闭定时")}</option>
          </select>
          <button className="btn-secondary quest-snapshot-button" disabled={busy || !list} onClick={() => void create()}><Camera size={14} />{tr("立即快照")}</button>
        </div>
      </div>
      {Boolean(list?.corruptCount) && <p className="snapshot-error" role="alert">{tr("已隔离 {0} 条损坏记录，其余快照可用；原始记录已保留，请导出完整备份排查。", list?.corruptCount)}</p>}
      {(error || list?.error) && !preview && <p className="snapshot-error" role="alert">{error || list?.error}</p>}
      {notice && !preview && <p className="snapshot-notice" role="status">{notice}</p>}
      <div id="snapshot-history" className="collapsible-panel" data-state={historyOpen ? 'open' : 'closed'}
        aria-hidden={!historyOpen}>
        <div className="collapsible-panel-inner">
          <div className="snapshot-meta-strip">
            <span>{tr("最多保留 50 份（14 天），仅存当前浏览器，含标签树、分隔线、待办和小组件。长期存档请")}<a href="#backup">{tr("导出完整备份")}</a>。</span>
            {list && (
              <span className="snapshot-storage-pill">
                <HardDrive size={12} aria-hidden="true" />
                {list.snapshots.length} {tr("份 ·")} {(list.usedBytes / 1048576).toFixed(2)} / {(list.budgetBytes / 1048576).toFixed(2)} MB
                {list.notice && ` · ${list.notice}`}
              </span>
            )}
          </div>
          <div className="snapshot-list" aria-label={tr("已保存快照")}>
            {!list && !error ? <p className="snapshot-help">{tr("正在读取快照…")}</p> : list?.snapshots.length === 0 ?
              <div className="rule-empty-state">
                <TagIllustration mood="empty" />
                <p>{tr("还没有快照，点右上角「立即快照」就能存下第一份恢复点。")}</p>
              </div> : list?.snapshots.map(item =>
                <div className="snapshot-row" key={item.id}>
                  <div><time dateTime={new Date(item.createdAt).toISOString()}>{time(item.createdAt)}</time>
                    <div className="opt-row-desc">{tr("{0} · {1} 个工作区 · {2} 个链接 · {3} 个待办", item.label, item.workspaceCount, item.tabCount, item.todoCount)}</div></div>
                  <div className="snapshot-row-actions">
                    <button className="btn-secondary" disabled={busy} onClick={() => void showPreview(item.id)}>{tr("预览与恢复")}</button>
                    <button className="btn-secondary" disabled={busy} onClick={() => rename(item.id, item.label)}>{tr("重命名")}</button>
                    <button className="btn-secondary" disabled={busy} onClick={() => remove(item.id)}>{tr("删除")}</button>
                  </div>
                </div>)}
          </div>
        </div>
      </div>
    </div>
    {preview && <dialog ref={dialog} className="snapshot-dialog" aria-labelledby="snapshot-preview-title"
      onCancel={event => { if (busy) event.preventDefault(); else setPreview(null); }}>
      <header className="snapshot-dialog-head">
        <div><h2 id="snapshot-preview-title">{tr("恢复快照")}</h2><p className="opt-row-desc">{time(preview.createdAt)} · {preview.label}</p></div>
        <button className="btn-secondary" aria-label={tr("关闭快照预览")} disabled={busy} onClick={() => setPreview(null)}><X size={16} /></button>
      </header>
      <p className="snapshot-help">{tr("选择要恢复的内容，将新建带「恢复副本」标记的工作区。当前工作区会保留；恢复会重新打开网址，网页表单和登录状态不在快照中。")}</p>
      <div className="snapshot-preview-body">
        {preview.data.workspaces.map(ws => <div className="snapshot-preview-workspace" key={ws.id}>
          <label className="snapshot-choice"><input type="checkbox" checked={selected.has(ws.id)} disabled={busy || restoredIds !== null}
            onChange={event => setSelected(previous => { const next = new Set(previous); if (event.target.checked) next.add(ws.id); else next.delete(ws.id); return next; })} />
            <strong>{ws.name}</strong><span>{tr("{0} 个链接 · {1} 条分隔线 · {2} 个待办", realTabCount(snapshotTabs(preview.data, ws.id)), ws.dividers.length, ws.todos.length)}</span></label>
          <details><summary>{tr("查看链接树与待办")}</summary>
            {buildWorkspaceRootRows(snapshotTabs(preview.data, ws.id), ws.dividers, ws.rootOrder).map(row => row.kind === 'divider'
              ? <div className="snapshot-divider" key={row.divider.id}>{row.divider.label || tr("分隔线")}</div> : renderBranch(row.item))}
            {(ws.stashedImages ?? []).map(image => <div className="snapshot-link" key={image.id}><span>▧</span><span>{image.name}</span></div>)}
            {ws.todos.map(todo => <div className="snapshot-link" key={todo.id}><span>{todo.completed ? '☑' : '☐'}</span><span>{todo.title}</span></div>)}
          </details>
        </div>)}
        {snapshotTabs(preview.data, null).length > 0 && <label className="snapshot-choice"><input type="checkbox" checked={ungrouped} disabled={busy || restoredIds !== null} onChange={e => setUngrouped(e.target.checked)} />
          {tr("未分组（")}{realTabCount(snapshotTabs(preview.data, null))} {tr("个链接）")}</label>}
        {preview.data.widgets.length > 0 && <label className="snapshot-choice"><input type="checkbox" checked={widgets} disabled={busy || restoredIds !== null} onChange={e => setWidgets(e.target.checked)} />{tr("恢复小组件（")}{preview.data.widgets.length}）</label>}
        <label className="snapshot-choice"><input type="checkbox" checked={restoreSettings} disabled={busy || restoredIds !== null} onChange={e => setRestoreSettings(e.target.checked)} />{tr("恢复全局设置（含标签规则，影响所有工作区，保留当前 API Key）")}</label>
        {missingCount > 0 && <p className="snapshot-error" role="alert">{tr("所选内容有 {0} 张原图缺失或损坏，恢复前需要确认；原快照会保留。", missingCount)}</p>}

      </div>
      {error && <p className="snapshot-error" role="alert">{error}</p>}
      {notice && <p className="snapshot-notice" role="status">{notice}</p>}
      <footer className="snapshot-dialog-foot"><span>{tr("{0} 个链接 · 恢复前会保存当前数据快照", count)}</span>
        <button className="btn-secondary" disabled={busy || done || (!selected.size && !ungrouped && !widgets && !restoreSettings)} onClick={() => void restore()}>
          <RotateCcw size={14} />{busy ? tr("处理中…") : done ? tr("已恢复为副本") : restoredIds ? tr("继续恢复剩余链接") : tr("恢复为副本")}
        </button></footer>
    </dialog>}
  </section>;
};
