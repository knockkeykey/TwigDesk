import { trackUiEvent } from '../../shared/analytics';
import type { usePanelSetup } from '../../shared/aiSetup';
import { isAiConfigured } from '../../shared/aiClient';
import { pageIdentity } from '../../shared/tabTitles';
import type { AiLayout } from '../../shared/aiPlan';
import React, { createContext, useEffect, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { AiKeyDialog } from '../../shared/AiKeyDialog';
import { logEvent } from '../../shared/diagnostics';
import { sendMessage } from '../../shared/runtime';
import type { AiOrganizeSection, AiSuggestion, AppState, CleanupTarget, TabNode, Workspace } from '../../shared/types';
import { AiOrganizePreviewDialog } from './AiOrganizePreviewDialog';
import { TabFavicon } from '../../shared/TabFavicon';

type Task = { target: CleanupTarget; name: string; cleanup: boolean; moveToWorkspaces?: boolean };
function planAction(task: Task, action: 'start' | 'cancel' | 'retry' | 'consent' | 'regenerate' | 'scope' | 'confirm', adjusted?: boolean) {
  trackUiEvent('ai_plan_action', {
    feature: task.cleanup ? 'cleanup' : 'organize', target: task.target.workspaceId === null ? 'ungrouped' : 'workspace',
    move_to_workspaces: !!task.moveToWorkspaces, action, adjusted,
  });
}
type Result = {
  ok: boolean; error?: string; needsApiKey?: boolean; needsConsent?: 'standard' | 'deep';
  layout?: AiLayout; sections?: AiOrganizeSection[]; targets?: Pick<Workspace, 'id' | 'name'>[];
  tabs?: TabNode[]; suggestions?: AiSuggestion[]; signature?: string; protectedCount?: number;
};
type Toggle = 'organizeUseAi' | 'cleanupUseAi';
type TitleRequest = { target: CleanupTarget; tabId?: number; identity?: string; confirm: () => void };
type VirtualNameRequest = { target: CleanupTarget; tabId: number; confirm: () => void };
type KeyPrompt = { feature: Toggle; target: CleanupTarget; task?: Task; returnToMenu?: () => void }
  | { feature: 'titles'; request: TitleRequest }
  | { feature: 'virtualName'; request: VirtualNameRequest };
const cleanupUnavailable = '未收到扩展后台的清扫结果。请先核对标签页，再重新预览。';
export const AiMenu = createContext<{
  organizeUseAi?: boolean; cleanupUseAi?: boolean;
  toggle: (key: Toggle, target: CleanupTarget, returnToMenu: () => void) => void;
  start: (task: Task, returnToMenu: () => void) => void;
  requireTitleKey: (request: TitleRequest) => boolean;
  requireVirtualNameKey: (request: VirtualNameRequest) => boolean;
}>({ toggle() {}, start() {}, requireTitleKey: () => false, requireVirtualNameKey: () => false });

export function AiPlanning({ state, settings, setup, toast, children }: {
  setup?: ReturnType<typeof usePanelSetup>;
  state?: AppState | null; settings: () => void; toast: (text: string) => void; children: React.ReactNode;
}) {
  const [prompt, setPrompt] = useState<KeyPrompt>();
  const hasKey = isAiConfigured(state?.settings);
  const requireTitleKey = (request: TitleRequest) => {
    if (!hasKey) setPrompt({ feature: 'titles', request });
    return hasKey;
  };
  const requireVirtualNameKey = (request: VirtualNameRequest) => {
    if (!hasKey) setPrompt({ feature: 'virtualName', request });
    return hasKey;
  };
  const [task, setTask] = useState<Task>();
  const [result, setResult] = useState<Result>();
  const [applying, setApplying] = useState(false);
  const version = useRef(0);
  const close = () => { version.current++; setTask(undefined); setResult(undefined); };
  const cancel = () => { if (task) planAction(task, 'cancel'); close(); };
  const start = async (next: Task, consent?: Result['needsConsent'], returnToMenu?: () => void, current = state) => {
    const missingKey = () => {
      close();
      setPrompt({ feature: next.cleanup ? 'cleanupUseAi' : 'organizeUseAi', target: next.target, task: next, returnToMenu });
    };
    if (!isAiConfigured(current?.settings)) {
      logEvent(next.cleanup ? 'AI 清扫预览' : 'AI 整理预览', next.target.workspaceId === null ? '未分组' : '工作区',
        true, { source: '侧栏', phase: '校验', reason: '未配置 AI 服务' });
      return missingKey();
    }
    const id = ++version.current;
    setTask(next);
    setResult(undefined);
    try {
      const response = await sendMessage<Result>({
        type: next.cleanup ? 'PREVIEW_AI_CLEANUP' : 'PREVIEW_AI_ORGANIZE_WORKSPACE', ...next.target, consent,
        moveToWorkspaces: next.moveToWorkspaces,
      });
      if (id !== version.current) return;
      if (response?.needsApiKey) return missingKey();
      setResult(response?.ok || response?.needsConsent || response?.error
        ? response : { ok: false, error: '未收到分析结果，请重新打开侧栏再试。' });
    } catch {
      if (id === version.current) setResult({ ok: false, error: '与扩展后台的连接中断，请重新打开侧栏再试。' });
    }
  };
  const apply = async (sections: AiOrganizeSection[], choices?: AiSuggestion[], adjusted?: boolean) => {
    if (!task || !result || applying) return;
    planAction(task, 'confirm', adjusted);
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
      } : { type: 'APPLY_AI_ORGANIZE_WORKSPACE', workspaceId: target.workspaceId, moveToWorkspaces: task.moveToWorkspaces, sections, signature });
      if (!res?.ok) setResult({ ok: false, error: res?.error || (choices ? cleanupUnavailable : '应用失败，请重新预览') });
      else {
        close();
        toast(choices ? `已关闭 ${res.closedCount} 个标签页，可撤销` : 'AI 整理完成，可撤销');
      }
    } catch { setResult({ ok: false, error: choices ? cleanupUnavailable : '请检查页面状态后重新预览' }); }
    finally { setApplying(false); }
  };
  const setMode = async (key: Toggle, enabled: boolean, current = state) => {
    if (!current) return false;
    try {
      const res = await sendMessage({ type: 'UPDATE_SETTINGS', preserveAnalytics: true, settings: { ...current.settings, [key]: enabled } });
      if (res?.ok) return true;
    } catch { /* Report a rejected write and a lost connection the same way. */ }
    toast('设置未保存，请重试');
    return false;
  };
  const toggle = (key: Toggle, target: CleanupTarget, returnToMenu: () => void) => {
    const enabled = !state?.settings[key];
    if (enabled && !hasKey) setPrompt({ feature: key, target, returnToMenu });
    else void setMode(key, enabled);
  };
  const useLocalMode = async () => {
    if (!prompt || prompt.feature === 'titles' || prompt.feature === 'virtualName') return;
    setPrompt(undefined);
    if (state?.settings[prompt.feature] && !await setMode(prompt.feature, false)) return;
    if (prompt.returnToMenu) prompt.returnToMenu();
    else toast('已切换到本地模式');
  };
  const dismiss = () => setPrompt(undefined);
  const configure = () => {
    if (!prompt) return;
    dismiss();
    if (!setup) return settings();
    const feature = prompt.feature === 'cleanupUseAi' ? '清扫' : '整理';
    const label = prompt.feature === 'titles' ? '返回标题精简确认'
      : prompt.feature === 'virtualName' ? '返回继续命名虚拟标签页'
      : prompt.task ? '继续 AI ' + feature + '预览' : '开启 AI ' + feature + '并返回原菜单';
    const key = prompt.feature === 'cleanupUseAi' ? 'cleanup' : prompt.feature === 'organizeUseAi' ? 'organize' : prompt.feature;
    const record = (action: 'resumed' | 'blocked') => trackUiEvent('ai_setup', { feature: key, action });
    void setup(label, async current => {
      const target = prompt.feature === 'titles' || prompt.feature === 'virtualName' ? prompt.request.target : prompt.target;
      const workspace = current.workspaces.find(w => w.id === target.workspaceId);
      if (target.workspaceId === null
        ? !Object.values(current.tabs).some(t => t.windowId === target.windowId && t.workspaceId === null && !t.virtual)
        : !workspace) {
        record('blocked'); toast('原分组已不存在，已取消续接');
        return;
      }
      if (prompt.feature === 'virtualName') {
        const page = current.tabs[prompt.request.tabId];
        if (!page || !page.virtual) {
          record('blocked'); toast('原虚拟标签页已不存在，已取消续接');
          return;
        }
        prompt.request.confirm();
      } else if (prompt.feature === 'titles') {
        const { tabId, identity, confirm } = prompt.request;
        if (tabId !== undefined) {
          const page = current.tabs[tabId];
          if (!page || pageIdentity(page) !== identity || page.workspaceId !== target.workspaceId) {
            record('blocked'); toast('原网页已变化，已取消续接');
            return;
          }
        }
        confirm();
      } else if (prompt.task) {
        void start({ ...prompt.task, name: workspace?.name ?? prompt.task.name }, undefined, prompt.returnToMenu, current);
      } else if (await setMode(prompt.feature, true, current)) {
        prompt.returnToMenu?.();
      } else return record('blocked');
      record('resumed');
    });
  };
  return <AiMenu.Provider value={{ organizeUseAi: state?.settings.organizeUseAi, cleanupUseAi: state?.settings.cleanupUseAi,
    toggle, start: (next, reopen) => { planAction(next, 'start'); void start(next, undefined, reopen); }, requireTitleKey, requireVirtualNameKey }}>
    {children}
    {prompt && (prompt.feature === 'titles'
      ? <AiKeyDialog feature="标题精简" configure={configure} close={dismiss} />
      : prompt.feature === 'virtualName'
      ? <AiKeyDialog feature="虚拟页命名" configure={configure} close={dismiss} />
      : <AiKeyDialog feature={prompt.feature === 'cleanupUseAi' ? '清扫' : '整理'} configure={configure}
          close={dismiss} local={useLocalMode} />)}
    {task && (result?.needsConsent || task.cleanup
      ? <PlanningDialog key={version.current} task={task} result={result} close={cancel} applying={applying}
          proceed={() => { planAction(task, result?.needsConsent ? 'consent' : 'retry'); void start(task, result?.needsConsent); }} settings={settings} confirm={choices => apply([], choices)} />
      : <AiOrganizePreviewDialog workspaceName={task.name}
          moveToWorkspaces={task.moveToWorkspaces === true}
          onChangeScope={moveToWorkspaces => {
            const next = { ...task, moveToWorkspaces };
            planAction(next, 'scope');
            void start(next);
          }}
          layout={result?.layout} tabs={result?.tabs ?? Object.values(state?.tabs ?? {})} targets={result?.targets}
          sections={result?.sections ?? null} loading={!result} applying={applying} error={result?.error ?? null}
          onRegenerate={() => { planAction(task, result?.error ? 'retry' : 'regenerate'); void start(task); }}
          onApply={(sections, adjusted) => apply(sections, undefined, adjusted)} onClose={cancel} />)}
  </AiMenu.Provider>;
}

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
  const rows = result?.suggestions ?? [];
  const chosen = rows.filter(row => checked[row.tabId]);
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
        <p>手动使用 AI 整理或清扫时，将向 AI 发送标题、精简网址、标签、页面来源关系、工作区信息、待办和近 7 天访问统计。开启「移入已有或新建工作区」后，还会参考同窗口的工作区名称和部分页面标题。</p>
        {consent === 'deep' && <p>深度模式会在本机提取并缓存正文片段，按需发送每页最多 280 字，可能包含私人信息。</p>}
        <p>同意后，开启 AI 时在本机统计访问次数与前台停留时间。可在设置中切换模式、排除网站和清除摘要。</p>
        <button className="ws-dialog-btn-secondary" onClick={() => { close(); settings(); }}>查看设置</button>
      </div> : !result ? <p role="status">正在分析可清扫的页面…</p> : result.error ? <p className="smart-dialog-error" role="alert">{result.error}</p> :
      <>
        <p className="ai-plan-hint">{task.name} · {rows.length ? '勾选要关闭的页面。' : '没有需要清扫的页面。'}
          {!!result.protectedCount && ` 已保护 ${result.protectedCount} 页。`}</p>
        {rows.map(({ tabId, reason }) => {
          const tab = tabs.get(tabId);
          if (!tab) return null;
          return <div className="ai-choice" key={tabId}>
            <label><input type="checkbox" checked={!!checked[tabId]} disabled={applying}
              onChange={e => setChecked({ ...checked, [tabId]: e.target.checked })} />
              <TabFavicon pageUrl={tab.url} src={tab.favIconUrl} size={14} />
              <span title={tab.title || tab.url}>{tab.title || tab.url}</span></label>
            <small>{reason}</small>
          </div>;
        })}
      </>}
    </div>
    <div className="smart-dialog-footer ws-dialog-footer">
      <button className="ws-dialog-btn-ghost" disabled={applying} onClick={close}>取消</button>
      {consent || result?.error ? <button className="smart-dialog-button" onClick={proceed}>{consent ? '同意并分析' : '重新预览'}</button>
        : <button className="smart-dialog-button" disabled={!chosen.length || applying} onClick={() => confirm(chosen)}>
          {applying ? '关闭中…' : `关闭所选 (${chosen.length})`}</button>}
    </div>
  </dialog>;
}
