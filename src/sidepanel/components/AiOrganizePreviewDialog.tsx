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
  onChangeScope: (enabled: boolean) => void;
  targets?: { id: string; name: string }[];
  tabs: TabNode[];
  sections: AiOrganizeSection[] | null;
  loading: boolean;
  applying: boolean;
  error: string | null;
  onRegenerate: () => void;
  onApply: (sections: AiOrganizeSection[], adjusted: boolean) => void;
  onClose: () => void;
}

export const AiOrganizePreviewDialog: React.FC<AiOrganizePreviewDialogProps> = ({
  combined, workspaceName, moveToWorkspaces, onChangeScope, targets, tabs, layout,
  sections,
  loading,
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
  const hint = moveToWorkspaces ? tr("整棵树一起移动")
    : tr("保留手动分隔线和原有树，分段整理");
  const invalid = draft.sections.some(section => !section.destination && (!section.title.trim() || genericSection.test(section.title.trim())));
  const grouped = new Set(draft.sections.flatMap(s => s.tabIds));
  const untouched = tabs.filter(t => t.parentTabId === null && !draft.hidden.has(t.tabId) && !grouped.has(t.tabId)).length;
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
    movedTab.current = target === 'skip' ? null : tabId;
    setDraftSections((prev) => {
      if (!prev[fromIdx]?.tabIds.includes(tabId) || (typeof target === 'number' && !prev[target])) return prev;
      const next = prev.map((section, idx) => {
        if (idx === fromIdx) return { ...section, tabIds: section.tabIds.filter(id => id !== tabId) };
        if (idx === target) return { ...section, tabIds: [...section.tabIds, tabId] };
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

  const scopeSwitch = (<button type="button" className="ai-scope-switch" role="switch"
          aria-checked={moveToWorkspaces} disabled={applying}
          onClick={() => onChangeScope(!moveToWorkspaces)}>
          {tr("移入已有或新建工作区")} <span className="ws-toggle-track" aria-hidden="true" />
      </button>);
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
          {combined ? tr("清扫并整理") : tr("AI 语义整理预览")}
        </h2>
        {combined?.plan && <span className="dialog-subtitle">{workspaceName} · {tabs.filter(t => !t.virtual).length} {tr("页")}</span>}
        <button className="icon-btn icon-btn-sm" aria-label={tr("关闭")} disabled={applying} onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      {!combined && scopeSwitch}
      <div className="smart-dialog-body ai-preview-body">
        {combined?.plan && <>
          <CombinedControls plan={combined.plan} draft={draft} tabMap={tabMap} busy={busy}
            expanded={expanded} toggle={() => setExpanded(!expanded)} fallback={combined.fallback} />
          {showGroups && scopeSwitch}
        </>}
        {combined?.batches ? <div className="combined-notice">{tr("页面内容较多，预计分 {0} 批分析，每批调用一次 AI。完成后会合并分类。", combined.batches)}</div> : loading ? (
          <div className="ws-dialog-empty">
            <EmptyIllustration variant="idle" size={112} />
            <p className="ws-dialog-empty-title">{combined ? combined.progress || tr("正在读取当前工作区…") : tr("正在分析标签主题…")}</p>
          </div>
        ) : error ? (
          <div className="ws-dialog-empty">
            <EmptyIllustration variant="failure" size={112} />
            <p className="ws-dialog-empty-title is-error">{combined ? tr("清扫并整理") : tr("AI 整理未能完成")}</p>
            <p className="ws-dialog-empty-desc">{error}</p>
            {combined?.undo && <button className="combined-link" onClick={combined.undo}>{tr("撤销本次操作")}</button>}
          </div>
        ) : !showGroups ? null : draft.sections.length > 0 ? (
          <div className="ai-sections-list">
            <p className="ai-plan-hint">{workspaceName} · {hint}{untouched ? tr(" · {0} 个根页保留原位", untouched) : ''}</p>
            {draft.visible.map((section, idx) => section.tabIds.length > 0 && (
              <div key={`sec-${idx}`} className="ai-section-card" data-ai-drop={idx}>
                <div className="ai-section-head">
                  {moveToWorkspaces && <select className="ai-target" aria-label={tr("分组 {0} 去向", idx + 1)} value={section.destination || ''}
                    disabled={busy} onChange={e => {
                      const dest = targets?.find(t => t.id === e.target.value);
                      setDraftSections(prev => prev.map((s,i) => i === idx ? { ...s, destination: dest?.id, title: dest?.name ?? s.title } : s));
                    }}>
                    <option value="">{tr("新建工作区")}</option>
                    {targets?.map(t => <option key={t.id} value={t.id}>{tr("移入 · {0}", t.name)}</option>)}
                  </select>}
                  {section.anchor && <span className="ai-section-tab-title" title={tr("保留手动分隔线")}>{tr("{0} · 手动", section.anchor)}</span>}
                  {!section.destination && !section.anchor && <div className="ai-section-title-edit">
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
                  {section.tabIds.length >= 2 && (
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
                  {combined && <button className="icon-btn icon-btn-sm" aria-label={section.title + tr("分类")} aria-expanded={!folded.includes(idx)}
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
                    const children = childCounts.get(tabId) ?? 0;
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
                          <span className="ai-section-tab-domain">{parent ? `↳ ${parent.title}` : domain}{children ? tr(" · 带 {0} 个子页", children) : ''}</span>
                        </div>
                        {parent && <button className="ai-unlink" disabled={busy} onClick={() => {
                          const parents = { ...draftSections[idx].parents };
                          delete parents[tabId];
                          setDraftSections(prev => prev.map((s,i) => i === idx ? { ...s, parents } : s));
                        }}>{tr("独立")}</button>}
                        <button type="button" className="icon-btn icon-btn-sm" disabled={busy}
                          aria-label={tr("保留原位 · {0}", tab.title)} title={tr("保留原位")}
                          onClick={() => handleMoveTab(idx, tabId, 'skip')}><X size={12} /></button>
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
        )}
      </div>

      <div className="smart-dialog-footer ws-dialog-footer">
        <div className="ai-new-section" data-ai-drop="new">
          <Plus size={14} /> {tr("拖到此处新建分组")} </div>
        {combined?.plan && <div className="combined-summary" role="status">
          {tr("关闭 {0} 个 · 整理 {1} 个 · {2} 组", draft.hidden.size, draft.count, draft.sections.length)} {combined.plan.cachedAt && <span> · {Date.now() - combined.plan.cachedAt < 60000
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
          {combined && error ? null : <button
            type="button"
            className="smart-dialog-button"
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
