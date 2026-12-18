import type { AiLayout } from '../../shared/aiPlan';
import React, { createContext, useEffect, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { logEvent } from '../../shared/diagnostics';
import { sendMessage } from '../../shared/runtime';
import type { AiCleanupAction, AiOrganizeSection, AiSuggestion, AppState, CleanupTarget, TabNode, Workspace } from '../../shared/types';
import { AiOrganizePreviewDialog } from './AiOrganizePreviewDialog';
import { TabFavicon } from '../../shared/TabFavicon';

type Task = { target: CleanupTarget; name: string; cleanup: boolean; moveToWorkspaces?: boolean };
type Result = {
  ok: boolean; error?: string; needsConsent?: 'standard' | 'deep';
  layout?: AiLayout; sections?: AiOrganizeSection[]; targets?: Pick<Workspace, 'id' | 'name'>[];
  tabs?: TabNode[]; suggestions?: AiSuggestion[]; signature?: string; protectedCount?: number;
};
type Toggle = 'organizeUseAi' | 'cleanupUseAi';
const cleanupUnavailable = '未收到扩展后台的清扫结果。请先核对标签页和常用链接，再重新预览。';
export const AiMenu = createContext<{
  organizeUseAi?: boolean; cleanupUseAi?: boolean;
  toggle: (key: Toggle) => void; start: (task: Task) => void;
}>({ toggle() {}, start() {} });

export function AiPlanning({ state, settings, toast, children }: {
  state?: AppState | null; settings: () => void; toast: (text: string) => void; children: React.ReactNode;
}) {
  const [task, setTask] = useState<Task>();
  const [result, setResult] = useState<Result>();
  const [applying, setApplying] = useState(false);
  const version = useRef(0);
  const close = () => { version.current++; setTask(undefined); setResult(undefined); };
  const start = async (next: Task, consent?: Result['needsConsent']) => {
    if (!state?.settings.deepseekApiKey?.trim()) {
      logEvent(next.cleanup ? 'AI 清扫预览' : 'AI 整理预览', next.target.workspaceId === null ? '未分组' : '工作区',
        true, { source: '侧栏', phase: '校验', reason: '未配置密钥' });
      toast('请先在设置中配置 DeepSeek API Key');
      settings();
      return;
    }
    const id = ++version.current;
    setTask(next);
    setResult(undefined);
    try {
      const response = await sendMessage<Result>({
        type: next.cleanup ? 'PREVIEW_AI_CLEANUP' : 'PREVIEW_AI_ORGANIZE_WORKSPACE', ...next.target, consent,
        moveToWorkspaces: next.moveToWorkspaces,
      });
      if (id === version.current) setResult(response?.ok || response?.needsConsent || response?.error
        ? response : { ok: false, error: '未收到分析结果，请重新打开侧栏再试。' });
    } catch {
      if (id === version.current) setResult({ ok: false, error: '与扩展后台的连接中断，请重新打开侧栏再试。' });
    }
  };
  const apply = async (sections: AiOrganizeSection[], choices?: AiSuggestion[]) => {
    if (!task || !result || applying) return;
    setApplying(true);
    const { target } = task;
    const { signature } = result;
    try {
      const res = await sendMessage<{ ok: boolean; error?: string; closedCount?: number }>(choices ? {
        type: 'EXECUTE_WORKSPACE_CLEANUP', ...target, tabIds: choices.map(s => s.tabId),
        aiActions: Object.fromEntries(choices.map(s => [s.tabId, s.action])),
        expectedUrls: Object.fromEntries((result.tabs ?? []).map(t => [t.tabId, t.url])),
      } : target.workspaceId === null ? {
        type: 'APPLY_AI_UNGROUPED', windowId: target.windowId, moveToWorkspaces: task.moveToWorkspaces, sections, signature: signature!,
      } : { type: 'APPLY_AI_ORGANIZE_WORKSPACE', workspaceId: target.workspaceId, sections, signature });
      if (!res?.ok) setResult({ ok: false, error: res?.error || (choices ? cleanupUnavailable : '应用失败，请重新预览') });
      else {
        close();
        toast(choices ? `已清扫 ${res.closedCount} 个标签页，可撤销` : 'AI 整理完成，可撤销');
      }
    } catch { setResult({ ok: false, error: choices ? cleanupUnavailable : '请检查页面状态后重新预览' }); }
    finally { setApplying(false); }
  };
  const toggle = async (key: Toggle) => {
    if (!state) return;
    try {
      const res = await sendMessage({ type: 'UPDATE_SETTINGS', settings: { ...state.settings, [key]: !state.settings[key] } });
      if (!res?.ok) toast('设置未保存，请重试');
    } catch { toast('设置未保存，请重试'); }
  };
  return <AiMenu.Provider value={{ organizeUseAi: state?.settings.organizeUseAi, cleanupUseAi: state?.settings.cleanupUseAi, toggle, start }}>
    {children}
    {task && (result?.needsConsent || task.cleanup
      ? <PlanningDialog key={version.current} task={task} result={result} close={close} applying={applying}
          proceed={() => start(task, result?.needsConsent)} settings={settings} confirm={choices => apply([], choices)} />
      : <AiOrganizePreviewDialog workspaceName={task.name} loose={task.target.workspaceId === null}
          moveToWorkspaces={task.moveToWorkspaces === true}
          onChangeScope={moveToWorkspaces => start({ ...task, moveToWorkspaces })}
          layout={result?.layout} tabs={result?.tabs ?? Object.values(state?.tabs ?? {})} targets={result?.targets}
          sections={result?.sections ?? null} loading={!result} applying={applying} error={result?.error ?? null}
          onRegenerate={() => start(task)} onApply={apply} onClose={close} />)}
  </AiMenu.Provider>;
}

const names: Record<AiCleanupAction, string> = { close: '关闭', archive: '归档', later: '稍后阅读' };

function PlanningDialog({ task, result, close, applying, proceed, confirm, settings }: {
  task: Task; result?: Result; close: () => void; applying: boolean; proceed: () => void;
  confirm: (choices: AiSuggestion[]) => void; settings: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const [actions, setActions] = useState<Record<number, AiCleanupAction>>({});
  const rows = result?.suggestions ?? [];
  const chosen = rows.filter(row => checked[row.tabId]).map(row => ({ ...row, action: actions[row.tabId] || row.action }));
  const tabs = new Map(result?.tabs?.map(t => [t.tabId, t]));
  const consent = result?.needsConsent;
  return <dialog ref={dialog} className="smart-dialog ai-plan-dialog" aria-labelledby="plan-title"
    onCancel={e => { e.preventDefault(); if (!applying) close(); }}>
    <div className="smart-dialog-header">
      <h2 className="dialog-title-with-icon" id="plan-title"><Sparkles size={14} />
        {consent ? '允许 AI 分析页面？' : 'AI 清扫预览'}</h2>
      <button className="icon-btn icon-btn-sm" aria-label="关闭" disabled={applying} onClick={close}><X size={14} /></button>
    </div>
    <div className="smart-dialog-body ai-preview-body">
      {consent ? <div className="ai-consent">
        <strong>{consent === 'deep' ? '深度模式' : '标准模式'}</strong>
        <p>手动使用 AI 整理或清扫时，将向 DeepSeek 发送标题、精简网址、标签、页面来源关系、工作区信息、待办和近 7 天访问统计。开启「移入已有或新建工作区」后，还会参考同窗口的工作区名称和部分页面标题。</p>
        {consent === 'deep' && <p>深度模式会在本机提取并缓存正文片段，按需发送每页最多 280 字，可能包含私人信息。</p>}
        <p>同意后，开启 AI 时在本机统计访问次数与前台停留时间。可在设置中切换模式、排除网站和清除摘要。</p>
        <button className="ws-dialog-btn-secondary" onClick={() => { close(); settings(); }}>查看设置</button>
      </div> : !result ? <p role="status">正在分析可清扫的页面…</p> : result.error ? <p className="smart-dialog-error" role="alert">{result.error}</p> :
      <>
        <p className="ai-plan-hint">{task.name} · {rows.length ? '归档和稍后阅读会先保存到同名常用链接，再关闭所选页面。' : '没有需要清扫的页面。'}
          {!!result.protectedCount && ` 已保护 ${result.protectedCount} 页。`}</p>
        {rows.map(({ tabId, action, reason }) => {
          const tab = tabs.get(tabId);
          if (!tab) return null;
          return <div className="ai-choice" key={tabId}>
            <label><input type="checkbox" checked={!!checked[tabId]} disabled={applying}
              onChange={e => setChecked({ ...checked, [tabId]: e.target.checked })} />
              <TabFavicon pageUrl={tab.url} src={tab.favIconUrl} size={14} />
              <span title={tab.title || tab.url}>{tab.title || tab.url}</span></label>
            <select aria-label={`处理方式 · ${tab.title}`} disabled={applying}
              value={actions[tabId] || action} onChange={e => setActions({ ...actions, [tabId]: e.target.value as AiCleanupAction })}>
              {Object.entries(names).map(([key, name]) => <option key={key} value={key}
                disabled={key !== 'close' && !/^https?:/.test(tab.url)}>{name}</option>)}
            </select>
            <small>{reason}</small>
          </div>;
        })}
      </>}
    </div>
    <div className="smart-dialog-footer ws-dialog-footer">
      <button className="ws-dialog-btn-ghost" disabled={applying} onClick={close}>取消</button>
      {consent || result?.error ? <button className="smart-dialog-button" onClick={proceed}>{consent ? '同意并分析' : '重新预览'}</button>
        : <button className="smart-dialog-button" disabled={!chosen.length || applying} onClick={() => confirm(chosen)}>
          {applying ? '清扫中…' : `关闭所选 (${chosen.length})`}</button>}
    </div>
  </dialog>;
}
