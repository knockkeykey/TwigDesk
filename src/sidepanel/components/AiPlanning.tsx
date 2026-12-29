import { tr } from '../../shared/i18n';
import type { CombinedSelection } from './CombinedControls';
import type { CombinedPlan } from '../../shared/combinedPlan';
import { trackUiEvent } from '../../shared/analytics';
import type { usePanelSetup } from '../../shared/aiSetup';
import { isAiConfigured } from '../../shared/aiClient';
import { pageIdentity } from '../../shared/tabTitles';
import type { AiLayout } from '../../shared/aiPlan';
import React, { createContext, useEffect, useRef, useState } from 'react';
import { Check, ShieldCheck, Sparkles, Trash2, X } from 'lucide-react';
import { aiProviderFor } from '../../shared/aiProvider';
import { AiKeyDialog } from '../../shared/AiKeyDialog';
import { EmptyIllustration } from '../../shared/EmptyIllustration';
import { logEvent } from '../../shared/diagnostics';
import { sendMessage } from '../../shared/runtime';
import type { AiOrganizeSection, AiSuggestion, AppState, CleanupTarget, TabNode, Workspace } from '../../shared/types';
import { AiOrganizePreviewDialog } from './AiOrganizePreviewDialog';
import { TabFavicon } from '../../shared/TabFavicon';

type Task = { rebuild?: boolean; target: CleanupTarget; name: string; cleanup: boolean; combined?: boolean; local?: boolean; moveToWorkspaces?: boolean };
function planAction(task: Task, action: 'start' | 'cancel' | 'retry' | 'consent' | 'regenerate' | 'scope' | 'confirm', adjusted?: boolean) {
  if (task.combined) return;
  trackUiEvent('ai_plan_action', {
    feature: task.cleanup ? 'cleanup' : 'organize', target: task.target.workspaceId === null ? 'ungrouped' : 'workspace',
    move_to_workspaces: !!task.moveToWorkspaces, action, adjusted,
  });
}
type Result = {
  planId?: string; batchCount?: number; actionId?: string;
  ok: boolean; cancelled?: boolean; error?: string; needsApiKey?: boolean; needsConsent?: 'standard' | 'deep';
  layout?: AiLayout; sections?: AiOrganizeSection[]; targets?: Pick<Workspace, 'id' | 'name'>[];
  tabs?: TabNode[]; suggestions?: AiSuggestion[]; signature?: string; protectedCount?: number;
};
type Toggle = 'organizeUseAi' | 'cleanupUseAi';
type SettingToggle = Toggle | 'organizeMoveToWorkspaces';
type TitleRequest = { target: CleanupTarget; tabId?: number; identity?: string; confirm: () => void };
type VirtualNameRequest = { target: CleanupTarget; tabId: number; confirm: () => void };
type KeyPrompt = { feature: Toggle; target: CleanupTarget; task?: Task; returnToMenu?: () => void }
  | { feature: 'titles'; request: TitleRequest }
  | { feature: 'virtualName'; request: VirtualNameRequest };
const cleanupUnavailable = () => tr("未收到扩展后台的清扫结果。请先核对标签页，再重新预览。");
export const AiMenu = createContext<{
  organizeUseAi?: boolean; organizeMoveToWorkspaces?: boolean; cleanupUseAi?: boolean;
  localOrganizeToast?: (text: string) => void;
  localCleanupHint?: React.ReactNode;
  toggle: (key: Toggle, target: CleanupTarget, returnToMenu: () => void) => void;
  toggleMoveToWorkspaces: () => void;
  start: (task: Task, returnToMenu: () => void) => void;
  requireTitleKey: (request: TitleRequest) => boolean;
  requireVirtualNameKey: (request: VirtualNameRequest) => boolean;
}>({ toggle() {}, toggleMoveToWorkspaces() {}, start() {}, requireTitleKey: () => false, requireVirtualNameKey: () => false });

export function AiPlanning({ state, settings, setup, toast, children }: {
  setup?: ReturnType<typeof usePanelSetup>;
  state?: AppState | null; settings: () => void; toast: (text: string) => void; children: React.ReactNode;
}) {
  const [prompt, setPrompt] = useState<KeyPrompt>();
  const aiDisabled = state?.settings.aiEnabled === false;
  const hasKey = isAiConfigured(state?.settings);
  const explainDisabled = () => {
    setNotice({ text: tr("AI 总开关已关闭") });
    return false;
  };
  const requireTitleKey = (request: TitleRequest) => {
    if (aiDisabled) return explainDisabled();
    if (!hasKey) setPrompt({ feature: 'titles', request });
    return hasKey;
  };
  const requireVirtualNameKey = (request: VirtualNameRequest) => {
    if (aiDisabled) return explainDisabled();
    if (!hasKey) setPrompt({ feature: 'virtualName', request });
    return hasKey;
  };
  const [task, setTask] = useState<Task>();
  const [result, setResult] = useState<Result>();
  const [applying, setApplying] = useState(false);
  const version = useRef(0);
  const request = useRef<string>();
  const selection = useRef<CombinedSelection>();
  const [progress, setProgress] = useState('');
  const [waitSeconds, setWaitSeconds] = useState(0);
  const [notice, setNotice] = useState<{ text: string; actionId?: string }>();
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 5200);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    const listener = (msg: { type: string; requestId: string; seconds: number; total: number; protectedCount: number; duplicates: number; phase: string }) => {
      if (!request.current || request.current !== msg.requestId) return;
      if (msg.type === 'AI_PLAN_WAIT') setWaitSeconds(msg.seconds);
      if (msg.type === 'COMBINED_PROGRESS')
        setProgress(tr("已读取 ") + msg.total + tr(" 页 · 保护 ") + msg.protectedCount + tr(" 页 · 重复 ") + msg.duplicates + tr(" 页\n") + msg.phase);
    };
    globalThis.chrome?.runtime?.onMessage?.addListener(listener);
    return () => globalThis.chrome?.runtime?.onMessage?.removeListener(listener);
  }, []);
  const close = () => { selection.current = undefined; version.current++; setTask(undefined); setResult(undefined); };
  const cancel = () => {
    if (request.current) void sendMessage({ type: 'CANCEL_COMBINED', requestId: request.current }).catch(() => {});
    request.current = undefined;
    if (task) planAction(task, 'cancel');
    close();
  };
  useEffect(() => {
    setNotice(prev => prev?.actionId ? prev : undefined);
    if (!aiDisabled) return;
    setPrompt(undefined);
    if (task && !task.local && !applying) {
      cancel();
      explainDisabled();
    }
  }, [aiDisabled]);
  const start = async (next: Task, consent?: Result['needsConsent'], returnToMenu?: () => void, current = state,
    options: { refresh?: boolean; batchCount?: number; fallbackId?: string } = {}) => {
    const missingKey = () => {
      if (current?.settings.aiEnabled === false) { close(); explainDisabled(); return; }
      close();
      setPrompt({ feature: next.cleanup ? 'cleanupUseAi' : 'organizeUseAi', target: next.target, task: next, returnToMenu });
    };
    if (!next.combined && !isAiConfigured(current?.settings)) {
      logEvent(next.cleanup ? 'AI 清扫预览' : 'AI 整理预览', next.target.workspaceId === null ? '未分组' : '工作区',
        true, { source: '侧栏', phase: '校验', reason: '未配置 AI 服务' });
      return missingKey();
    }
    // Keep a local preview local on refresh, even if AI is configured in another tab.
    const local = next.local || (next.combined && !isAiConfigured(current?.settings));
    const effectiveMove = !next.cleanup && !local && !!current?.settings.organizeUseAi
      && (next.moveToWorkspaces ?? !!current?.settings.organizeMoveToWorkspaces);
    const resolvedTask: Task = { ...next, local, moveToWorkspaces: effectiveMove };
    const id = ++version.current;
    setProgress('');
    setWaitSeconds(0);
    setNotice(undefined);
    setTask(resolvedTask);
    setResult(undefined);
    try {
      const requestId = crypto.randomUUID();
      request.current = requestId;
      const response = await sendMessage<Result>(next.combined || next.rebuild ? {
        type: 'PREVIEW_COMBINED', ...resolvedTask.target, consent, requestId, local: resolvedTask.local,
        rebuild: next.rebuild ? next.combined ? 'combined' : 'organize' : undefined,
        moveToWorkspaces: resolvedTask.moveToWorkspaces, ...options,
      } : {
        type: resolvedTask.cleanup ? 'PREVIEW_AI_CLEANUP' : 'PREVIEW_AI_ORGANIZE_WORKSPACE', ...resolvedTask.target, requestId, consent,
        moveToWorkspaces: resolvedTask.moveToWorkspaces,
      });
      if (id !== version.current) return;
      request.current = undefined;
      if (response?.needsApiKey) return missingKey();
      if (response?.cancelled || ((next.combined || next.rebuild) && response?.ok && !response.planId)) {
        setResult({ ok: false, error: tr("本次分析已取消，请重新分析。") });
        return;
      }
      setResult(response?.ok || response?.batchCount || response?.needsConsent || response?.error
        ? response : { ok: false, error: tr("未收到分析结果，请重新打开侧栏再试。") });
    } catch {
      if (id === version.current) setResult({ ok: false, error: tr("与扩展后台的连接中断，请重新打开侧栏再试。") });
    }
  };
  const undo = async (actionId: string) => {
    setNotice(undefined);
    close();
    const res = await sendMessage<{ok: boolean; changed?: boolean; error?: string}>({ type: 'UNDO', expectedAction: actionId }).catch(() => null);
    toast(res?.ok && res.changed ? tr("已撤销本次操作") : res?.error || tr("未能撤销，请核对操作历史"));
  };
  const applyCombined = async (sections: AiOrganizeSection[], tabIds: number[]) => {
    if (!task || !result?.planId || applying) return;
    setApplying(true);
    try {
      const res = await sendMessage<Result & {closedCount?:number; organizedCount?:number; skipped?:number}>({
        type: 'APPLY_COMBINED', ...task.target, planId: result.planId, sections, tabIds,
      });
      const summary = res?.closedCount == null ? '' : !task.combined ? tr("AI 整理完成，可撤销") : tr("已关闭 {0} 个，整理 {1} 个", res.closedCount, res.organizedCount ?? 0);
      if (!res?.ok || res.skipped) {
        setResult({ ok: false, actionId: res?.actionId, error: [summary,
          res?.skipped ? res.skipped + tr(" 个页面已变化或受保护，已跳过") : '',
          res?.error || (!res?.ok ? cleanupUnavailable() : '')].filter(Boolean).join('。') });
        return;
      }
      close();
      if (res.actionId) setNotice({ text: summary, actionId: res.actionId });
      else toast(summary || tr("没有需要更改的页面"));
    } catch { setResult({ ok: false, error: cleanupUnavailable() }); }
    finally { setApplying(false); }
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
      if (!res?.ok) setResult({ ok: false, error: res?.error || (choices ? cleanupUnavailable() : tr("应用失败，请重新预览")) });
      else {
        close();
        toast(choices ? tr("已关闭 {0} 个标签页，可撤销", res.closedCount) : tr("AI 整理完成，可撤销"));
      }
    } catch { setResult({ ok: false, error: choices ? cleanupUnavailable() : tr("请检查页面状态后重新预览") }); }
    finally { setApplying(false); }
  };
  const setMode = async (key: SettingToggle, enabled: boolean, current = state) => {
    if (!current) return false;
    try {
      const res = await sendMessage({ type: 'UPDATE_SETTINGS', preserveAnalytics: true, aiMaster: 'preserve', settings: { ...current.settings, [key]: enabled } });
      if (res?.ok) return true;
    } catch { /* Report a rejected write and a lost connection the same way. */ }
    toast(tr("设置未保存，请重试"));
    return false;
  };
  const toggle = (key: Toggle, target: CleanupTarget, returnToMenu: () => void) => {
    if (aiDisabled) { explainDisabled(); return; }
    if (!hasKey) setPrompt({ feature: key, target, returnToMenu });
    else void setMode(key, !state?.settings[key]);
  };
  const toggleMoveToWorkspaces = () => {
    if (aiDisabled) { explainDisabled(); return; }
    if (!state?.settings.organizeUseAi) return;
    void setMode('organizeMoveToWorkspaces', !state.settings.organizeMoveToWorkspaces);
  };
  const useLocalMode = async () => {
    if (!prompt || prompt.feature === 'titles' || prompt.feature === 'virtualName') return;
    setPrompt(undefined);
    if (prompt.task?.combined) return void start({ ...prompt.task, local: true, moveToWorkspaces: false });
    if (state?.settings[prompt.feature] && !await setMode(prompt.feature, false)) return;
    if (prompt.returnToMenu) prompt.returnToMenu();
    else toast(tr("已切换到本地模式"));
  };
  const dismiss = () => setPrompt(undefined);
  const configure = () => {
    if (!prompt) return;
    dismiss();
    if (!setup) return settings();
    const feature = 'task' in prompt && prompt.task?.combined ? tr("清扫并整理") : prompt.feature === 'cleanupUseAi' ? tr("清扫") : tr("整理");
    const label = prompt.feature === 'titles' ? tr("返回标题精简确认")
      : prompt.feature === 'virtualName' ? tr("返回继续命名虚拟标签页")
      : prompt.task ? tr("继续 AI ") + feature + tr("预览") : tr("开启 AI ") + feature + tr("并返回原菜单");
    const key = prompt.feature === 'cleanupUseAi' ? 'cleanup' : prompt.feature === 'organizeUseAi' ? 'organize' : prompt.feature;
    const record = (action: 'resumed' | 'blocked') => trackUiEvent('ai_setup', { feature: key, action });
    void setup(label, async current => {
      const target = prompt.feature === 'titles' || prompt.feature === 'virtualName' ? prompt.request.target : prompt.target;
      const workspace = current.workspaces.find(w => w.id === target.workspaceId);
      if (target.workspaceId === null
        ? !Object.values(current.tabs).some(t => t.windowId === target.windowId && t.workspaceId === null && !t.virtual)
        : !workspace) {
        record('blocked'); toast(tr("原分组已不存在，已取消续接"));
        return;
      }
      if (prompt.feature === 'virtualName') {
        const page = current.tabs[prompt.request.tabId];
        if (!page || !page.virtual) {
          record('blocked'); toast(tr("原虚拟标签页已不存在，已取消续接"));
          return;
        }
        prompt.request.confirm();
      } else if (prompt.feature === 'titles') {
        const { tabId, identity, confirm } = prompt.request;
        if (tabId !== undefined) {
          const page = current.tabs[tabId];
          if (!page || pageIdentity(page) !== identity || page.workspaceId !== target.workspaceId) {
            record('blocked'); toast(tr("原网页已变化，已取消续接"));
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
  const offerOrganize = !hasKey && state?.settings.organizeUseAi;
  const offerCleanup = !hasKey && state?.settings.cleanupUseAi;
  const configureFromResult = () => {
    setNotice(undefined);
    if (!setup) return settings();
    void setup(tr("返回原网页"), () => toast(tr("AI 已连接")));
  };
  const waitHint = waitSeconds > 0 && !result && task ? <>
    <p role="status" className="ws-dialog-empty-desc">{tr("已等待 {0} 秒，仍在分析中。", waitSeconds)}</p>
    {task.combined && !task.rebuild && !task.local && <button type="button" className="combined-link" onClick={() => {
      if (request.current) void sendMessage({ type: 'CANCEL_COMBINED', requestId: request.current }).catch(() => {});
      void start({ ...task, local: true, moveToWorkspaces: false });
    }}>{tr("使用本地规则预览")}</button>}
  </> : null;
  const localHint = <div className="local-plan-hint">
    {aiDisabled ? tr("AI 总开关已关闭") + ' · ' : null}{tr("本次使用本地规则。")}
    {!aiDisabled && <button type="button" onClick={configureFromResult}>{tr("配置 AI")}</button>}
  </div>;
  return <AiMenu.Provider value={{
    organizeUseAi: hasKey && state?.settings.organizeUseAi,
    organizeMoveToWorkspaces: hasKey && state?.settings.organizeMoveToWorkspaces,
    cleanupUseAi: hasKey && state?.settings.cleanupUseAi,
    localOrganizeToast: offerOrganize && !aiDisabled ? text => setNotice({ text }) : undefined,
    localCleanupHint: offerCleanup && localHint,
    toggle,
    toggleMoveToWorkspaces,
    start: (next, reopen) => { planAction(next, 'start'); void start(next, undefined, reopen); },
    requireTitleKey,
    requireVirtualNameKey,
  }}>
    {children}
    {notice && (notice.actionId || offerOrganize || aiDisabled) && <div className="sp-toast combined-toast" role="status" data-presence="open">
      {notice.text} {notice.actionId
        ? <button onClick={() => undo(notice.actionId!)}>{tr("撤销")}</button>
        : aiDisabled ? <button onClick={() => { setNotice(undefined); settings(); }}>{tr("AI 管理")}</button>
        : <button onClick={configureFromResult}>{tr("配置 AI")}</button>}
    </div>}
    {!aiDisabled && prompt && (prompt.feature === 'titles'
      ? <AiKeyDialog provider={aiProviderFor(state?.settings)} feature={'标题精简'} configure={configure} close={dismiss} />
      : prompt.feature === 'virtualName'
      ? <AiKeyDialog provider={aiProviderFor(state?.settings)} feature={'虚拟页命名'} configure={configure} close={dismiss} />
      : <AiKeyDialog provider={aiProviderFor(state?.settings)} feature={prompt.task?.combined ? '清扫并整理' : prompt.feature === 'cleanupUseAi' ? '清扫' : '整理'} configure={configure}
          close={dismiss} local={useLocalMode} />)}
    {task && (result?.needsConsent || task.cleanup
      ? <PlanningDialog waitHint={waitHint} key={version.current} task={task} result={result} close={cancel} applying={applying}
          proceed={() => { planAction(task, result?.needsConsent ? 'consent' : 'retry'); void start(task, result?.needsConsent); }} settings={settings} confirm={choices => apply([], choices)} />
      : <AiOrganizePreviewDialog waitHint={waitHint} key={task.combined || task.rebuild ? result?.planId ?? version.current : 'organize'} workspaceName={task.name}
          combined={task.combined || task.rebuild ? {
            onlyOrganize: !task.combined,
            selection,
            localHint: task.local && (offerOrganize || offerCleanup) && localHint,
            plan: result?.planId ? result as CombinedPlan & Result : undefined, progress, batches: result?.batchCount,
            proceed: () => void start(task, undefined, undefined, state, { batchCount: result?.batchCount, refresh: true }),
            fallback: () => void start(task, undefined, undefined, state, { fallbackId: result?.planId }),
            undo: result?.actionId ? () => void undo(result.actionId!) : undefined, apply: applyCombined,
          } : undefined}
          moveToWorkspaces={task.moveToWorkspaces === true}
          layout={result?.layout} tabs={result?.tabs ?? Object.values(state?.tabs ?? {})} targets={result?.targets}
          sections={result?.sections ?? null} loading={!result} applying={applying} error={result?.error ?? null}
          onRegenerate={() => { planAction(task, result?.error ? 'retry' : 'regenerate'); void start(task, undefined, undefined, state, { refresh: true }); }}
          onApply={(sections, adjusted) => apply(sections, undefined, adjusted)} onClose={cancel} />)}
  </AiMenu.Provider>;
}

function PlanningDialog({ task, waitHint, result, close, applying, proceed, confirm, settings }: {
  task: Task; waitHint: React.ReactNode; result?: Result; close: () => void; applying: boolean; proceed: () => void;
  confirm: (choices: AiSuggestion[]) => void; settings: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const [checked, setChecked] = useState<Record<number, boolean>>({});
  const tabs = new Map(result?.tabs?.map(t => [t.tabId, t]));
  const rows = (result?.suggestions ?? []).filter(row => tabs.has(row.tabId));
  const chosen = rows.filter(row => checked[row.tabId]);
  const allSelected = rows.length > 0 && chosen.length === rows.length;
  const consent = result?.needsConsent;
  const showCleanupList = !consent && !!result && !result.error;
  const toggleRow = (tabId: number, next: boolean) => setChecked(prev => ({ ...prev, [tabId]: next }));
  const toggleAll = () => setChecked(allSelected ? {} : Object.fromEntries(rows.map(row => [row.tabId, true])));
  return <dialog ref={dialog} className="smart-dialog ai-plan-dialog" aria-labelledby="plan-title"
    onClick={event => { if (event.target === dialog.current && !applying) close(); }}
    onCancel={e => { e.preventDefault(); if (!applying) close(); }}>
    <div className="smart-dialog-header">
      <div className="dialog-title-stack">
        <h2 className="dialog-title-with-icon" id="plan-title">
          <Sparkles size={14} className="dialog-title-icon" aria-hidden="true" />
          {consent ? tr("允许 AI 分析页面？") : tr("AI 清扫预览")}
        </h2>
        {showCleanupList && (
          <span className="dialog-subtitle">
            {rows.length > 0 ? tr("{0} · 已选 {1} / {2}", task.name, chosen.length, rows.length) : task.name}
          </span>
        )}
      </div>
      <button type="button" className="icon-btn icon-btn-sm" aria-label={tr("关闭")} disabled={applying} onClick={close}><X size={14} /></button>
    </div>
    {showCleanupList && rows.length > 0 && (
      <div className="ai-cleanup-toolbar">
        <div className="ai-cleanup-toolbar-meta">
          {result.protectedCount ? (
            <span className="ai-cleanup-protected-pill">
              <ShieldCheck size={12} aria-hidden="true" />
              {tr("已保护")} {result.protectedCount} {tr("页")} </span>
          ) : (
            <span className="ai-cleanup-toolbar-hint">{tr("点击任意一项勾选关闭")}</span>
          )}
        </div>
        <button
          type="button"
          className={`ai-cleanup-select-all${allSelected ? ' is-active' : ''}`}
          disabled={applying}
          aria-pressed={allSelected}
          onClick={toggleAll}
        >
          {allSelected ? tr("取消全选") : tr("全选")}
        </button>
      </div>
    )}
    <div className="smart-dialog-body ai-preview-body">
      {consent ? <div className="ai-consent">
        <strong>{consent === 'deep' ? tr("深度模式") : tr("标准模式")}</strong>
        <p>{tr("手动使用 AI 整理或清扫时，将向 AI 发送标题、精简网址、标签、页面来源关系、工作区信息、待办和近 7 天访问统计。开启「移入已有或新建工作区」后，还会参考同窗口的工作区名称和部分页面标题。")}</p>
        {consent === 'deep' && <p>{tr("深度模式会在本机提取并缓存正文片段，按需发送每页最多 280 字，可能包含私人信息。")}</p>}
        <p>{tr("同意后，开启 AI 时在本机统计访问次数与前台停留时间。可在设置中切换模式、排除网站和清除摘要。")}</p>
        <button type="button" className="ws-dialog-btn-secondary" onClick={() => { close(); settings(); }}>{tr("查看设置")}</button>
      </div> : !result ? (
        <div className="ws-dialog-empty">
          <EmptyIllustration variant="idle" size={96} />
          <p className="ws-dialog-empty-title" role="status">{tr("正在分析可清扫的页面…")}</p>
          {waitHint}
        </div>
      ) : result.error ? (
        <div className="ws-dialog-empty" role="alert">
          <EmptyIllustration variant="failure" size={96} />
          <p className="ws-dialog-empty-title is-error">{result.error}</p>
        </div>
      ) : rows.length === 0 ? (
        <div className="ws-dialog-empty">
          <EmptyIllustration variant="success" size={96} />
          <p className="ws-dialog-empty-title">{tr("没有需要清扫的页面")}</p>
          {!!result.protectedCount && <p className="ws-dialog-empty-desc">{tr("已自动保护 {0} 个活跃或重要页面。", result.protectedCount)}</p>}
        </div>
      ) : (
        <div className="ai-choice-list" role="group" aria-label={tr("建议清扫的页面")}>
          {rows.map(({ tabId, reason }) => {
            const tab = tabs.get(tabId)!;
            const isChecked = !!checked[tabId];
            return (
              <label
                className={`ai-choice${isChecked ? ' is-checked' : ''}`}
                key={tabId}
              >
                <span className="ai-choice-check-wrap">
                  <input
                    type="checkbox"
                    className="ai-choice-input"
                    checked={isChecked}
                    disabled={applying}
                    onChange={e => toggleRow(tabId, e.target.checked)}
                  />
                  <span className={`ai-choice-checkbox${isChecked ? ' checked' : ''}`} aria-hidden="true">
                    {isChecked && <Check size={10} strokeWidth={3} />}
                  </span>
                </span>
                <div className="ai-choice-content">
                  <div className="ai-choice-title-row">
                    <TabFavicon pageUrl={tab.url} src={tab.favIconUrl} size={15} className="ai-choice-favicon" />
                    <span className="ai-choice-title" title={tab.title || tab.url}>{tab.title || tab.url}</span>
                  </div>
                  <small className="ai-choice-reason">{reason}</small>
                </div>
              </label>
            );
          })}
        </div>
      )}
    </div>
    <div className="smart-dialog-footer ws-dialog-footer">
      <button type="button" className="ws-dialog-btn-ghost" disabled={applying} onClick={close}>{tr("取消")}</button>
      {consent || result?.error ? (
        <button type="button" className="smart-dialog-button smart-dialog-confirm" onClick={proceed}>
          {consent ? tr("同意并分析") : tr("重新预览")}
        </button>
      ) : (
        <button type="button" className="smart-dialog-button ws-dialog-btn-danger" disabled={!chosen.length || applying} onClick={() => confirm(chosen)}>
          <Trash2 size={13} aria-hidden="true" />
          {applying ? tr("关闭中…") : tr("关闭所选 ({0})", chosen.length)}
        </button>
      )}
    </div>
  </dialog>;
}
