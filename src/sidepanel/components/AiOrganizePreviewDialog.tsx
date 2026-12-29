import { describeRebuild, reviewText } from '../../shared/rebuildTree';
import { tr } from '../../shared/i18n';
import { CombinedControls, useCombinedDraft, type CombinedOptions } from './CombinedControls';
import { genericSection, sectionParents, planWorkspaceLayout, type AiLayout } from '../../shared/aiPlan';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FolderClosed, GripVertical, Pencil, Plus, RefreshCw, Sparkles, X } from 'lucide-react';
import type { AiOrganizeSection, TabNode } from '../../shared/types';
import { EmptyIllustration } from '../../shared/EmptyIllustration';
import { TabFavicon } from '../../shared/TabFavicon';
import { getDomainLabel } from '../../shared/url';
import { beginAiSectionDrag } from '../aiSectionDrag';

interface AiOrganizePreviewDialogProps {
  combined?: CombinedOptions;
  workspaceName: string;
  layout?: AiLayout;
  moveToWorkspaces: boolean;
  targets?: { id: string; name: string }[];
  tabs: TabNode[];
  sections: AiOrganizeSection[] | null;
  loading: boolean;
  waitHint?: React.ReactNode;
  applying: boolean;
  error: string | null;
  onRegenerate: () => void;
  onApply: (sections: AiOrganizeSection[], adjusted: boolean) => void;
  onClose: () => void;
}

export const AiOrganizePreviewDialog: React.FC<AiOrganizePreviewDialogProps> = ({
  combined, workspaceName, moveToWorkspaces, targets, tabs, layout,
  sections,
  loading,
  waitHint,
  applying,
  error,
  onRegenerate,
  onApply,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelDrag = useRef<(() => void) | null>(null);
  const movedTab = useRef<number | null>(null);
  const initialSections = useRef<AiOrganizeSection[]>([]);
  const [draftSections, setDraftSections] = useState<AiOrganizeSection[]>([]);

  const constrain = (groups: AiOrganizeSection[]) =>
    layout ? planWorkspaceLayout(layout, tabs, groups, () => 'preview').groups : groups;
  useEffect(() => {
    initialSections.current = constrain(sections ?? []);
    setDraftSections(initialSections.current);
    return () => cancelDrag.current?.();
  }, [sections, layout]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.showModal();
    return () => {
      dialogRef.current?.close();
      previous?.focus();
    };
  }, []);

  const tabMap = useMemo(() => new Map(tabs.map((t) => [t.tabId, t])), [tabs]);
  const draft = useCombinedDraft(combined, draftSections, tabs);
  const [expanded, setExpanded] = useState(true);
  const [folded, setFolded] = useState<number[]>(() =>
    combined && tabs.length > 40 ? (sections ?? []).map((_,idx) => idx).slice(1) : []);
  const showGroups = !combined || (draft.organize && expanded);
  const busy = loading || applying;
  const scope = combined?.plan?.rebuild;
  const changes = scope && describeRebuild(scope, tabs.filter(t => !draft.hidden.has(t.tabId)), draft.sections, moveToWorkspaces);
  const titles = (nodes: TabNode[]) => nodes.map(t => t.title || t.url || tr("未命名标签")).join(' · ');
  const pendingCount = draft.sections.find(s => s.review)?.tabIds.length;
  const hint = scope ? tr("按项目重组，应用前自动备份") : moveToWorkspaces ? tr("整棵树一起移动")
    : tr("保留手动分隔线和原有树，分段整理");
  const invalid = draft.sections.some(section => !section.destination && (!section.title.trim() || genericSection.test(section.title.trim())));
  const grouped = new Set(draft.sections.flatMap(s => s.tabIds));
  const untouched = scope ? 0 : tabs.filter(t => t.parentTabId === null && !draft.hidden.has(t.tabId) && !grouped.has(t.tabId)).length;
  const childCounts = new Map<number, number>();
  for (const t of tabs) if (t.parentTabId !== null && !draft.hidden.has(t.tabId)) {
    childCounts.set(t.parentTabId, (childCounts.get(t.parentTabId) ?? 0) + 1);
  }

  const handleRenameSection = (idx: number, nextTitle: string) => {
    setDraftSections((prev) =>
      prev.map((sec, i) => (i === idx ? { ...sec, title: nextTitle } : sec))
    );
  };

  const handleToggleWrapVirtual = (idx: number) => {
    if (busy) return;
    setDraftSections((prev) =>
      prev.map((sec, i) =>
        i === idx && sec.tabIds.length >= 2
          ? { ...sec, wrapVirtual: !sec.wrapVirtual }
          : sec
      )
    );
  };

  const handleMoveTab = (fromIdx: number, tabId: number, target: number | 'new' | 'skip') => {
    if (busy || target === fromIdx) return;
    if (scope && target === 'skip') return;
    movedTab.current = target === 'skip' ? null : tabId;
    setDraftSections((prev) => {
      if (!prev[fromIdx]?.tabIds.includes(tabId) || (typeof target === 'number' && !prev[target])) return prev;
      const next = prev.map((section, idx) => {
        if (idx === fromIdx) return { ...section, tabIds: section.tabIds.filter(id => id !== tabId) };
        if (idx === target) return { ...section,
          wrapVirtual: scope && !section.review && section.tabIds.length === 1 ? scope.folders : section.wrapVirtual,
          tabIds: [...section.tabIds, tabId],
        };
        return section;
      });
      if (target === 'new') next.push({ title: tr("新分组 {0}", next.length + 1), tabIds: [tabId] });
      return constrain(next.filter(section => section.tabIds.length > 0)
        .map(section => ({ ...section, parents: sectionParents(section) })));
    });
  };

  useLayoutEffect(() => {
    if (movedTab.current === null) return;
    const moved = dialogRef.current?.querySelector<HTMLElement>(`[data-ai-tab="${movedTab.current}"]`);
    movedTab.current = null;
    moved?.focus({ preventScroll: true });
    moved?.scrollIntoView({ block: 'nearest' });
  }, [draftSections]);

  const sectionsContent = draft.sections.length > 0 ? (
    <div className="ai-sections-list">
      <p className="ai-plan-hint">{workspaceName} · {hint}{pendingCount ? ' · ' + tr("待确认") + ' ' + pendingCount : ''}{untouched ? tr(" · {0} 个根页保留原位", untouched) : ''}</p>
      {scope && changes && <details className="ai-plan-hint ai-rebuild-details">
        <summary>{tr("拆开 {0} 处父子关系，移除 {1} 个旧标题", changes.changed.length, changes.removed.length + scope.layout.dividers.length)}</summary>
        {changes.changed.map(t => <div key={t.tabId}>{tabMap.get(t.parentTabId!)?.title} → {t.title || t.url}</div>)}
        {!!changes.removed.length && <p>{tr("移除虚拟父节点")} · {titles(changes.removed)}</p>}
        {!!scope.layout.dividers.length && <p>{tr("移除分隔线")} · {scope.layout.dividers.map(d => d.label || tr("手动分隔线")).join(' · ')}</p>}
        {!!changes.reuse.size && <p>{tr("复用虚拟父节点")} · {titles([...changes.reuse.values()])}</p>}
      </details>}
      {scope && changes && (changes.preserved.length > 0 || scope.frozen.length > 0) &&
        <p className="ai-plan-hint">{tr("保留原位")} · {titles([...changes.preserved, ...tabs.filter(t => scope.frozen.includes(t.tabId))])}</p>}
      {draft.visible.map((section, idx) => section.tabIds.length > 0 && (
        <div key={`sec-${idx}`} className={`ai-section-card${folded.includes(idx) ? ' is-folded' : ''}`} data-ai-drop={idx}>
          <div className="ai-section-head">
            {section.review && <span className="ai-section-title">{tr("待确认")}</span>}
            {moveToWorkspaces && !section.review && <select className="ai-target" aria-label={tr("分组 {0} 去向", idx + 1)} value={section.destination || ''}
              disabled={busy} onChange={e => {
                const dest = targets?.find(t => t.id === e.target.value);
                setDraftSections(prev => prev.map((s,i) => i === idx ? { ...s, destination: dest?.id, title: dest?.name ?? s.title } : s));
              }}>
              <option value="">{tr("新建工作区")}</option>
              {targets?.map(t => <option key={t.id} value={t.id}>{tr("移入 · {0}", t.name)}</option>)}
            </select>}
            {section.anchor && <span className="ai-section-tab-title" title={tr("保留手动分隔线")}>{tr("{0} · 手动", section.anchor)}</span>}
            {scope && !moveToWorkspaces && !section.review && section.tabIds.length === 1
              ? <span className="ai-section-title">{tr("独立")} · {section.title}</span>
              : !section.review && !section.destination && !section.anchor && <div className="ai-section-title-edit">
              <Pencil size={11} className="ai-section-edit-icon" />
              <input
                type="text"
                className="ai-section-title-input"
                aria-label={tr("分组 {0} 名称", idx + 1)}
                maxLength={40}
                value={section.title}
                disabled={busy}
                onChange={(e) => handleRenameSection(idx, e.target.value)}
              />
            </div>}
            {!section.review && (!scope || scope.folders) && section.tabIds.length >= 2 && (
              <button
                type="button"
                className={`ai-virtual-toggle ${section.wrapVirtual ? 'is-on' : ''}`}
                disabled={busy}
                aria-pressed={!!section.wrapVirtual}
                title={section.wrapVirtual ? tr("已设为收进折叠虚拟父标签页，点击切换回分隔线") : tr("点击改为收进折叠的虚拟父标签页")}
                onClick={() => handleToggleWrapVirtual(idx)}
              >
                <FolderClosed size={11} aria-hidden="true" />
                <span>{section.wrapVirtual ? tr("虚拟父页") : tr("收纳")}</span>
              </button>
            )}
            <span className="ai-section-count">{section.tabIds.length}</span>
            {combined && <button type="button" className="icon-btn icon-btn-sm" aria-label={section.title + tr("分类")} aria-expanded={!folded.includes(idx)}
              onClick={() => setFolded(prev => prev.includes(idx) ? prev.filter(i => i !== idx) : [...prev,idx])}>
              {folded.includes(idx) ? '›' : '⌄'}
            </button>}
          </div>
          <ul className="ai-section-tabs" style={folded.includes(idx) ? {display: 'none'} : undefined}>
            {section.tabIds.map((tabId) => {
              const tab = tabMap.get(tabId);
              if (!tab) return null;
              const domain = getDomainLabel(tab.url);
              const parentId = section.parents?.[tabId];
              const parent = parentId ? tabMap.get(parentId) : null;
              const children = scope ? 0 : childCounts.get(tabId) ?? 0;
              return (
                <li
                  key={tabId}
                  className={`ai-section-tab${parent ? " ai-nested" : ""}`}
                  data-ai-tab={tabId}
                  draggable={!busy}
                  tabIndex={busy ? -1 : 0}
                  title={tr("拖到其他分组，或按 Alt + ↑ / ↓ 移动到相邻组，在最后一组向下可新建分组")}
                  aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                  onPointerDown={(event) => {
                    const dialog = dialogRef.current;
                    if ((event.target as HTMLElement).closest('button') || !dialog || busy || !event.isPrimary || event.button !== 0) return;
                    event.stopPropagation();
                    cancelDrag.current?.();
                    cancelDrag.current = beginAiSectionDrag(
                      event.nativeEvent, event.currentTarget, dialog,
                      target => handleMoveTab(idx, tabId, target),
                      () => { cancelDrag.current = null; },
                    );
                  }}
                  onKeyDown={(event) => {
                    if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
                    event.preventDefault();
                    if (cancelDrag.current) return;
                    const step = event.key === 'ArrowUp' ? -1 : 1;
                    let target = idx + step;
                    while (draft.visible[target]?.tabIds.length === 0) target += step;
                    if (target >= 0) handleMoveTab(idx, tabId, target === draftSections.length ? 'new' : target);
                  }}
                >
                  <GripVertical size={13} className="ai-section-grip" aria-hidden="true" />
                  <TabFavicon pageUrl={tab.url} src={tab.favIconUrl} className="smart-preview-favicon" size={14} />
                  <div className="ai-section-tab-info">
                    <span className="ai-section-tab-title" title={tab.title}>
                      {tab.title || tab.url}
                    </span>
                    <span className="ai-section-tab-domain">{section.review ? reviewText(scope?.reasons[tabId] ?? 'manual') : parent ? `↳ ${parent.title}` : domain}{children ? tr(" · 带 {0} 个子页", children) : ''}</span>
                  </div>
                  {parent && <button type="button" className="ai-unlink" disabled={busy} onClick={() => {
                    const parents = { ...draftSections[idx].parents };
                    delete parents[tabId];
                    setDraftSections(prev => prev.map((s,i) => i === idx ? { ...s, parents } : s));
                  }}>{tr("独立")}</button>}
                  {!scope && <button type="button" className="icon-btn icon-btn-sm" disabled={busy}
                    aria-label={tr("保留原位 · {0}", tab.title)} title={tr("保留原位")}
                    onClick={() => handleMoveTab(idx, tabId, 'skip')}><X size={12} /></button>}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  ) : (
    <div className="ws-dialog-empty">
      <EmptyIllustration variant="noContent" size={112} />
      <p className="ws-dialog-empty-title">{tr("暂无可用的分组方案")}</p>
    </div>
  );

  const combinedReady = !!combined?.plan && !combined.batches && !loading && !error;
  const allFailed = !!(combined?.plan?.cleanupError && combined.plan.organizeError);
  const cleanupOnly = !!combined && draft.hidden.size > 0 && draft.count === 0;

  return (
    <dialog
      ref={dialogRef}
      className={'smart-dialog ai-organize-dialog' + (combined ? ' combined-dialog' : '')}
      aria-labelledby="ai-organize-title"
      onClick={(event) => {
        if (event.target === dialogRef.current && !busy) onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!applying) onClose();
      }}
    >
      <div className="smart-dialog-header">
        <h2 id="ai-organize-title" className="dialog-title-with-icon">
          <Sparkles size={14} className="dialog-title-icon" aria-hidden="true" />
          {combined && !combined.onlyOrganize ? tr("清扫并整理") : tr("AI 语义整理预览")}
        </h2>
        {combined?.plan && <span className="dialog-subtitle">{workspaceName} · {tabs.filter(t => !t.virtual).length} {tr("页")}</span>}
        <button className="icon-btn icon-btn-sm" aria-label={tr("关闭")} disabled={applying} onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      <div className="smart-dialog-body ai-preview-body">
        {combinedReady && combined?.localHint}
        {combined?.plan && !allFailed && (
          <CombinedControls
            plan={combined.plan}
            draft={draft}
            tabMap={tabMap}
            busy={busy}
            expanded={expanded}
            toggle={() => setExpanded(!expanded)}
            fallback={combined.fallback}
            organizeBody={combinedReady && showGroups ? sectionsContent : undefined}
          />
        )}
        {combined?.batches ? <div className="combined-notice">{tr("页面内容较多，预计分 {0} 批分析，每批调用一次 AI。完成后会合并分类。", combined.batches)}</div> : loading ? (
          <div className="ws-dialog-empty">
            <EmptyIllustration variant="idle" size={112} />
            <p className="ws-dialog-empty-title">{combined ? combined.progress || tr("正在读取当前工作区…") : tr("正在分析标签主题…")}</p>
            {waitHint}
          </div>
        ) : allFailed && combined?.plan ? (
          <div className="ws-dialog-empty" role="alert">
            <EmptyIllustration variant="failure" size={112} />
            <p className="ws-dialog-empty-title is-error">{combined.plan.cleanupError === combined.plan.organizeError
              ? combined.plan.cleanupError : tr("AI 分析失败")}</p>
            <p className="ws-dialog-empty-desc">{tr("未关闭任何页面，也未更改布局。")}</p>
            <button type="button" className="combined-link" onClick={combined.fallback}>{tr("使用本地规则预览")}</button>
          </div>
        ) : error ? (
          <div className="ws-dialog-empty" role="alert">
            <EmptyIllustration variant="failure" size={112} />
            <p className="ws-dialog-empty-title is-error">{combined && !combined.onlyOrganize ? tr("清扫并整理") : tr("AI 整理未能完成")}</p>
            <p className="ws-dialog-empty-desc">{error}</p>
            {combined?.undo && <button className="combined-link" onClick={combined.undo}>{tr("撤销本次操作")}</button>}
          </div>
        ) : combined?.plan ? null : !showGroups ? null : sectionsContent}
      </div>

      <div className="smart-dialog-footer ws-dialog-footer">
        <div className="ai-new-section" data-ai-drop="new">
          <Plus size={14} /> {tr("拖到此处新建分组")} </div>
        {combined?.plan && !allFailed && <div className="combined-summary" role="status">
          {!combined.onlyOrganize && <span className={`combined-summary-chip is-cleanup${draft.hidden.size ? '' : ' is-muted'}`}>
            <span className="combined-summary-dot" aria-hidden="true" />
            {tr("关闭 {0} 个", draft.hidden.size)}
          </span>}
          <span className={`combined-summary-chip is-organize${draft.count ? '' : ' is-muted'}`}>
            <span className="combined-summary-dot" aria-hidden="true" />
            {tr("整理 {0} 个 · {1} 组", draft.count, draft.sections.length)}
          </span>
          {combined.plan.cachedAt && <span className="combined-summary-age">{Date.now() - combined.plan.cachedAt < 60000
            ? tr("刚才的预览") : Math.floor((Date.now() - combined.plan.cachedAt) / 60000) + tr(" 分钟前的预览")}</span>}
        </div>}
        <button
          type="button"
          className="ws-dialog-btn-ghost"
          disabled={applying}
          onClick={onClose}
        >
          {combined && loading ? tr("取消分析") : tr("取消")}
        </button>
        {combined?.batches ? <button className="smart-dialog-button" onClick={combined.proceed}>{tr("开始分析")}</button>
        : combined && loading ? null : <div className="ws-dialog-footer-right">
          <button
            type="button"
            className="ws-dialog-btn-secondary"
            disabled={busy}
            onClick={onRegenerate}
          >
            <RefreshCw size={13} className={loading ? 'spin' : undefined} />
            {combined ? tr("重新分析") : tr("重新整理")}
          </button>
          {error || allFailed ? null : <button
            type="button"
            className={`smart-dialog-button${cleanupOnly ? ' is-cleanup-only' : ''}`}
            disabled={busy || invalid || (!draft.sections.length && !draft.hidden.size)}
            onClick={() => combined ? combined.apply(draft.sections,[...draft.hidden]) : onApply(draftSections, draftSections !== initialSections.current)}
          >
            {applying ? tr("应用中…") : invalid ? tr("请修改组名") : combined ? draft.label : tr("应用方案")}
          </button>}
        </div>}
      </div>
    </dialog>
  );
};
