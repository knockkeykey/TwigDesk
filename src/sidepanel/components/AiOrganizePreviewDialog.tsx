import { genericSection, sectionParents, planWorkspaceLayout, type AiLayout } from '../../shared/aiPlan';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FolderClosed, GripVertical, Pencil, Plus, RefreshCw, Sparkles, X } from 'lucide-react';
import type { AiOrganizeSection, TabNode } from '../../shared/types';
import { EmptyIllustration } from '../../shared/EmptyIllustration';
import { TabFavicon } from '../../shared/TabFavicon';
import { getDomainLabel } from '../../shared/url';
import { beginAiSectionDrag } from '../aiSectionDrag';

interface AiOrganizePreviewDialogProps {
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
  workspaceName, moveToWorkspaces, onChangeScope, targets, tabs, layout,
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
  const busy = loading || applying;
  const hint = moveToWorkspaces ? '整棵树一起移动'
    : '保留手动分隔线和原有树，分段整理';
  const invalid = draftSections.some(section => !section.destination && (!section.title.trim() || genericSection.test(section.title.trim())));
  const untouched = tabs.filter(t => t.parentTabId === null && !draftSections.some(s => s.tabIds.includes(t.tabId))).length;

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
      if (target === 'new') next.push({ title: `新分组 ${next.length + 1}`, tabIds: [tabId] });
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

  return (
    <dialog
      ref={dialogRef}
      className="smart-dialog ai-organize-dialog"
      aria-labelledby="ai-organize-title"
      onClick={(event) => {
        if (event.target === dialogRef.current && !busy) onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="smart-dialog-header">
        <h2 id="ai-organize-title" className="dialog-title-with-icon">
          <Sparkles size={14} className="dialog-title-icon" aria-hidden="true" />
          AI 语义整理预览
        </h2>
        <button className="icon-btn icon-btn-sm" aria-label="关闭" disabled={applying} onClick={onClose}>
          <X size={14} />
        </button>
      </div>

      <button type="button" className="ai-scope-switch" role="switch"
          aria-checked={moveToWorkspaces} disabled={applying}
          onClick={() => onChangeScope(!moveToWorkspaces)}>
          移入已有或新建工作区
          <span className="ws-toggle-track" aria-hidden="true" />
      </button>
      <div className="smart-dialog-body ai-preview-body">
        {loading ? (
          <div className="ws-dialog-empty">
            <EmptyIllustration variant="idle" size={112} />
            <p className="ws-dialog-empty-title">正在分析标签主题…</p>
          </div>
        ) : error ? (
          <div className="ws-dialog-empty">
            <EmptyIllustration variant="failure" size={112} />
            <p className="ws-dialog-empty-title is-error">AI 整理未能完成</p>
            <p className="ws-dialog-empty-desc">{error}</p>
          </div>
        ) : draftSections.length > 0 ? (
          <div className="ai-sections-list">
            <p className="ai-plan-hint">{workspaceName} · {hint}{untouched ? ` · ${untouched} 个根页保留原位` : ''}</p>
            {draftSections.map((section, idx) => (
              <div key={`sec-${idx}`} className="ai-section-card" data-ai-drop={idx}>
                <div className="ai-section-head">
                  {moveToWorkspaces && <select className="ai-target" aria-label={`分组 ${idx + 1} 去向`} value={section.destination || ''}
                    disabled={busy} onChange={e => {
                      const dest = targets?.find(t => t.id === e.target.value);
                      setDraftSections(prev => prev.map((s,i) => i === idx ? { ...s, destination: dest?.id, title: dest?.name ?? s.title } : s));
                    }}>
                    <option value="">新建工作区</option>
                    {targets?.map(t => <option key={t.id} value={t.id}>移入 · {t.name}</option>)}
                  </select>}
                  {section.anchor && <span className="ai-section-tab-title" title="保留手动分隔线">{section.anchor} · 手动</span>}
                  {!section.destination && !section.anchor && <div className="ai-section-title-edit">
                    <Pencil size={11} className="ai-section-edit-icon" />
                    <input
                      type="text"
                      className="ai-section-title-input"
                      aria-label={`分组 ${idx + 1} 名称`}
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
                      title={section.wrapVirtual ? '已设为收进折叠虚拟父标签页，点击切换回分隔线' : '点击改为收进折叠的虚拟父标签页'}
                      onClick={() => handleToggleWrapVirtual(idx)}
                    >
                      <FolderClosed size={11} aria-hidden="true" />
                      <span>{section.wrapVirtual ? '虚拟父页' : '收纳'}</span>
                    </button>
                  )}
                  <span className="ai-section-count">{section.tabIds.length}</span>
                </div>
                <ul className="ai-section-tabs">
                  {section.tabIds.map((tabId) => {
                    const tab = tabMap.get(tabId);
                    if (!tab) return null;
                    const domain = getDomainLabel(tab.url);
                    const parentId = section.parents?.[tabId];
                    const parent = parentId ? tabMap.get(parentId) : null;
                    const children = tabs.filter(t => t.parentTabId === tabId).length;
                    return (
                      <li
                        key={tabId}
                        className={`ai-section-tab${parent ? " ai-nested" : ""}`}
                        data-ai-tab={tabId}
                        draggable={!busy}
                        tabIndex={busy ? -1 : 0}
                        title="拖到其他分组，或按 Alt + ↑ / ↓ 移动到相邻组，在最后一组向下可新建分组"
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
                          const target = idx + (event.key === 'ArrowUp' ? -1 : 1);
                          if (target >= 0) handleMoveTab(idx, tabId, target === draftSections.length ? 'new' : target);
                        }}
                      >
                        <GripVertical size={13} className="ai-section-grip" aria-hidden="true" />
                        <TabFavicon pageUrl={tab.url} src={tab.favIconUrl} className="smart-preview-favicon" size={14} />
                        <div className="ai-section-tab-info">
                          <span className="ai-section-tab-title" title={tab.title}>
                            {tab.title || tab.url}
                          </span>
                          <span className="ai-section-tab-domain">{parent ? `↳ ${parent.title}` : domain}{children ? ` · 带 ${children} 个子页` : ''}</span>
                        </div>
                        {parent && <button className="ai-unlink" disabled={busy} onClick={() => {
                          const parents = { ...section.parents };
                          delete parents[tabId];
                          setDraftSections(prev => prev.map((s,i) => i === idx ? { ...s, parents } : s));
                        }}>独立</button>}
                        <button type="button" className="icon-btn icon-btn-sm" disabled={busy}
                          aria-label={`保留原位 · ${tab.title}`} title="保留原位"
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
            <p className="ws-dialog-empty-title">暂无可用的分组方案</p>
          </div>
        )}
      </div>

      <div className="smart-dialog-footer ws-dialog-footer">
        <div className="ai-new-section" data-ai-drop="new">
          <Plus size={14} /> 拖到此处新建分组
        </div>
        <button
          type="button"
          className="ws-dialog-btn-ghost"
          disabled={applying}
          onClick={onClose}
        >
          取消
        </button>
        <div className="ws-dialog-footer-right">
          <button
            type="button"
            className="ws-dialog-btn-secondary"
            disabled={busy}
            onClick={onRegenerate}
          >
            <RefreshCw size={13} className={loading ? 'spin' : undefined} />
            重新整理
          </button>
          <button
            type="button"
            className="smart-dialog-button"
            disabled={busy || invalid || draftSections.length === 0}
            onClick={() => onApply(draftSections, draftSections !== initialSections.current)}
          >
            {applying ? '应用中…' : invalid ? '请修改组名' : '应用方案'}
          </button>
        </div>
      </div>
    </dialog>
  );
};
