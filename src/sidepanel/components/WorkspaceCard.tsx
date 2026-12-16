import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronRight,
  LayoutGrid,
  Plus,
} from 'lucide-react';
import { WorkspaceMoreButton, WorkspaceNameInput } from './WorkspaceMoreButton';
import { Collapsible } from '../../shared/Collapsible';
import { usePresence } from '../../shared/motion';
import { sendMessage } from '../../shared/runtime';
import { buildWorkspaceRootRows } from '../../shared/tree';
import type {
  AiOrganizeSection,
  PanelItemRef,
  TabNode,
  Workspace,
} from '../../shared/types';
import { isSamePanelItem } from '../../shared/widgets';
import { AiOrganizePreviewDialog } from './AiOrganizePreviewDialog';
import { TabTree } from './TabTree';
import { TodoList } from './TodoList';
import { PANEL_ITEM_MIME, parsePanelItem, serializePanelItem } from './WidgetCard';
import { OrganizeButton } from './OrganizeButton';

interface WorkspaceCardProps {
  positionLocks?: Set<number>;
  workspace: Workspace;
  tabs: TabNode[];
  totalTabCount?: number;
  currentWindowId?: number | null;
  windowBadge?: string;
  windowLabelMap?: Map<number, string>;
  showTabWindowBadges?: boolean;
  locatedTabId: number | null;
  locatedWorkspaceId: string | null;
  isAbsorbing?: boolean;
  motionEnabled?: boolean;
  onAbsorbWorkspace?: (workspaceId: string) => void;
  draggedTabId: number | null;
  draggedDivider: { workspaceId: string; dividerId: string } | null;
  draggedPanelItem: PanelItemRef | null;
  panelDropPosition: 'before' | 'after' | null;
  canDragWorkspace?: boolean;
  forceExpanded?: boolean;
  hideDividers?: boolean;
  forceActiveTab?: 'tree' | 'todos';
  forceMenuOpen?: boolean;
  inlineActionsTabId?: number;
  recentTagEmojis?: string[];
  onMoveToCurrentWindow?: () => void;
  onDragStartTab: (tabId: number) => void;
  onDragEndTab: () => void;
  onDragStartDivider: (workspaceId: string, dividerId: string) => void;
  onDragEndDivider: () => void;
  onDragStartPanelItem: (item: PanelItemRef) => void;
  onDragEndPanelItem: () => void;
  onDragOverPanelItem: (target: PanelItemRef, position: 'before' | 'after') => void;
  onDragLeavePanelItem: (target: PanelItemRef) => void;
  onDropPanelItem: (
    source: PanelItemRef,
    target: PanelItemRef,
    position: 'before' | 'after'
  ) => void;
  onCreateTab: () => void;
  hasDeepSeekKey?: boolean;
  useAiOrganize?: boolean;
  onToggleUseAiOrganize?: (next: boolean) => void;
  onOpenAiSettings?: () => void;
  onShowToast: (text: string) => void;
}

export const WorkspaceCard: React.FC<WorkspaceCardProps> = ({
  positionLocks,
  workspace,
  tabs,
  totalTabCount,
  currentWindowId = null,
  windowBadge,
  windowLabelMap,
  showTabWindowBadges = false,
  locatedTabId,
  locatedWorkspaceId,
  isAbsorbing = false,
  motionEnabled = true,
  onAbsorbWorkspace,
  draggedTabId,
  draggedDivider,
  draggedPanelItem,
  panelDropPosition,
  canDragWorkspace = true,
  forceExpanded = false,
  hideDividers = false,
  forceActiveTab,
  forceMenuOpen = false,
  inlineActionsTabId,
  recentTagEmojis,
  onMoveToCurrentWindow,
  onDragStartTab,
  onDragEndTab,
  onDragStartDivider,
  onDragEndDivider,
  onDragStartPanelItem,
  onDragEndPanelItem,
  onDragOverPanelItem,
  onDragLeavePanelItem,
  onDropPanelItem,
  onCreateTab,
  hasDeepSeekKey = false,
  useAiOrganize = false,
  onToggleUseAiOrganize,
  onOpenAiSettings,
  onShowToast,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [aiDialogOpen, setAiDialogOpen] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiApplying, setAiApplying] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSections, setAiSections] = useState<AiOrganizeSection[] | null>(null);
  const [confirmDissolve, setConfirmDissolve] = useState(false);
  const dissolvePresence = usePresence(confirmDissolve, 130);
  const [dissolveCloseTabs, setDissolveCloseTabs] = useState(true);
  const [dissolveBusy, setDissolveBusy] = useState(false);
  const [dissolveError, setDissolveError] = useState<string | null>(null);
  const dissolveLock = useRef(false);
  const [renaming, setRenaming] = useState(false);
  const [dragOverCard, setDragOverCard] = useState(false);

  const rows = buildWorkspaceRootRows(
    tabs,
    hideDividers ? [] : workspace.dividers,
    hideDividers ? [] : workspace.rootOrder
  );
  const pendingTodos = workspace.todos.filter((t) => !t.completed).length;

  const handleSmartOrganize = async () => {
    const res = await sendMessage<{
      ok: boolean;
      groupCount?: number;
      changed?: boolean;
      reason?: string;
      error?: string;
    }>({
      type: 'QUICK_ORGANIZE_WORKSPACE',
      workspaceId: workspace.id,
      mode: 'smart',
    });
    if (!res?.ok) { onShowToast(res?.error || '整理未完成，请重试'); return; }
    if (!res.changed) {
      if (res.reason === 'too_few') {
        onShowToast('至少需要 2 个根级标签才可整理');
      } else if (res.reason === 'unchanged') {
        onShowToast('当前工作区已经很整齐了');
      } else {
        onShowToast('未发现可归组的标签');
      }
    } else if (res.groupCount && res.groupCount > 0) {
      onShowToast(`智能整理完成，已分为 ${res.groupCount} 组`);
    } else {
      onShowToast('智能整理完成');
    }
  };

  const requestAiPreview = async () => {
    setAiDialogOpen(true);
    setAiLoading(true);
    setAiError(null);
    setAiSections(null);
    try {
      const res = await sendMessage<{
        ok: boolean;
        sections?: AiOrganizeSection[];
        error?: string;
        needsApiKey?: boolean;
      }>({
        type: 'PREVIEW_AI_ORGANIZE_WORKSPACE',
        workspaceId: workspace.id,
      });
      if (res?.needsApiKey) {
        setAiDialogOpen(false);
        onShowToast('请先在设置中填写 DeepSeek API Key');
        onOpenAiSettings?.();
        return;
      }
      if (!res?.ok || !res.sections) {
        setAiError(res?.error || 'AI 整理失败，请稍后重试');
        return;
      }
      setAiSections(res.sections);
    } catch {
      setAiError('AI 整理请求失败，请检查网络或 API Key');
    } finally {
      setAiLoading(false);
    }
  };

  const handleTriggerAiOrganize = () => {
    if (!hasDeepSeekKey) {
      onShowToast('请先在设置中配置 DeepSeek API Key');
      onOpenAiSettings?.();
      return;
    }
    void requestAiPreview();
  };

  const handleApplyAiSections = async (finalSections: AiOrganizeSection[]) => {
    if (!finalSections || finalSections.length === 0) return;
    setAiApplying(true);
    try {
      const res = await sendMessage<{ ok: boolean; groupCount?: number; error?: string }>({
        type: 'APPLY_AI_ORGANIZE_WORKSPACE',
        workspaceId: workspace.id,
        sections: finalSections,
      });
      if (res?.ok) {
        setAiDialogOpen(false);
        onShowToast(`AI 整理完成，已分为 ${res.groupCount ?? finalSections.length} 组`);
      } else {
        setAiError(res?.error || '应用 AI 整理方案失败，请重试');
      }
    } finally {
      setAiApplying(false);
    }
  };
  const isCollapsed = forceExpanded ? false : workspace.collapsed;
  const currentActiveTab = forceActiveTab ?? workspace.activeTab;
  const prevActiveTabRef = useRef(currentActiveTab);
  const [animateViewSwitch, setAnimateViewSwitch] = useState(false);

  useEffect(() => {
    if (prevActiveTabRef.current !== currentActiveTab) {
      prevActiveTabRef.current = currentActiveTab;
      setAnimateViewSwitch(true);
    }
  }, [currentActiveTab]);
  const countLabel =
    totalTabCount !== undefined && totalTabCount !== tabs.length
      ? `${tabs.length}/${totalTabCount}`
      : String(tabs.length);

  const selfRef: PanelItemRef = { kind: 'workspace', id: workspace.id };
  const isHeaderDraggable = canDragWorkspace && !renaming && !menuOpen;
  const isDraggingSelf = isSamePanelItem(draggedPanelItem, selfRef);

  return (
    <section
      id={`ws-card-${workspace.id}`}
      data-flip-key={`ws:${workspace.id}`}
      className={[
        'ws-card',
        dragOverCard ? 'drag-over-card' : '',
        isDraggingSelf ? 'is-dragging-ws' : '',
        panelDropPosition === 'before' ? 'ws-drop-before' : '',
        panelDropPosition === 'after' ? 'ws-drop-after' : '',
        locatedWorkspaceId === workspace.id ? 'locate-pulse' : '',
        isAbsorbing ? 'workspace-absorb-pulse' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-ws-color={workspace.color}
      onDragOver={(e) => {
        if (draggedPanelItem !== null) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!isDraggingSelf) {
            const rect = e.currentTarget.getBoundingClientRect();
            const pos: 'before' | 'after' =
              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
            onDragOverPanelItem(selfRef, pos);
          }
          return;
        }
        if (draggedTabId !== null) {
          e.preventDefault();
          setDragOverCard(true);
        }
      }}
      onDragLeave={(e) => {
        if (draggedPanelItem !== null) {
          if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget as Node)) {
            return;
          }
          onDragLeavePanelItem(selfRef);
          return;
        }
        setDragOverCard(false);
      }}
      onDrop={(e) => {
        const sourcePanelItem =
          parsePanelItem(e.dataTransfer.getData(PANEL_ITEM_MIME)) ?? draggedPanelItem;
        if (sourcePanelItem) {
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const pos: 'before' | 'after' =
            panelDropPosition ??
            (e.clientY < rect.top + rect.height / 2 ? 'before' : 'after');
          onDropPanelItem(sourcePanelItem, selfRef, pos);
          return;
        }
        e.preventDefault();
        setDragOverCard(false);
        const raw = e.dataTransfer.getData('text/plain');
        const sourceId = Number(raw) || draggedTabId;
        if (sourceId) {
          sendMessage({
            type: 'MOVE_TAB',
            tabId: sourceId,
            targetWorkspaceId: workspace.id,
            targetParentTabId: null,
          });
          onAbsorbWorkspace?.(workspace.id);
        }
        onDragEndTab();
      }}
    >
      <div
        className={`ws-header ${isHeaderDraggable ? 'is-draggable' : ''}`}
        draggable={isHeaderDraggable}
        onDragStart={(e) => {
          if (!isHeaderDraggable) {
            e.preventDefault();
            return;
          }
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, input, .popover-menu')) {
            e.preventDefault();
            return;
          }
          e.stopPropagation();
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(PANEL_ITEM_MIME, serializePanelItem(selfRef));
          onDragStartPanelItem(selfRef);
        }}
        onDragEnd={() => {
          onDragEndPanelItem();
        }}
      >
        <div className="ws-header-left">
          <button
            className="ws-collapse-btn"
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? '展开工作区' : '折叠工作区'}
            onClick={() =>
              sendMessage({
                type: 'UPDATE_WORKSPACE',
                workspaceId: workspace.id,
                patch: { collapsed: !workspace.collapsed },
              })
            }
          >
            <span className="disclosure-chevron" data-open={String(!isCollapsed)}>
              <ChevronRight size={14} />
            </span>
          </button>
          <span className="ws-icon" aria-hidden="true">
            <LayoutGrid size={14} />
          </span>
          {renaming ? (
            <WorkspaceNameInput name={workspace.name} onFinish={name => {
              setRenaming(false);
              if (name !== workspace.name) {
                void sendMessage({ type: 'UPDATE_WORKSPACE', workspaceId: workspace.id, patch: { name } });
              }
            }} />
          ) : (
            <span
              className="ws-title"
              title={`${workspace.name}（双击重命名）`}
              onDoubleClick={() => setRenaming(true)}
            >
              {workspace.name}
            </span>
          )}
          <span className="ws-count">{countLabel}</span>
          {windowBadge && (
            <span className="ws-window-badge" title={`位于 ${windowBadge}`}>
              {windowBadge}
            </span>
          )}
        </div>

        <div className="ws-header-right">
          <button
            className="icon-btn icon-btn-sm"
            title="在工作区中新建标签页"
            onClick={onCreateTab}
          >
            <Plus size={14} />
          </button>
          <OrganizeButton
            target={{ workspaceId: workspace.id }}
            name={workspace.name}
            onShowToast={onShowToast}
            onOpen={() => setMenuOpen(false)}
            onSmart={handleSmartOrganize}
            onAi={handleTriggerAiOrganize}
            hasDeepSeekKey={hasDeepSeekKey}
            useAi={useAiOrganize}
            onToggleUseAi={onToggleUseAiOrganize}
            onOpenAiSettings={onOpenAiSettings}
          />
          <WorkspaceMoreButton
            open={menuOpen || forceMenuOpen}
            setOpen={setMenuOpen}
            color={workspace.color}
            onColor={color => sendMessage({ type: 'UPDATE_WORKSPACE', workspaceId: workspace.id, patch: { color } })}
            onRename={() => setRenaming(true)}
            onAddDivider={() => sendMessage({ type: 'ADD_DIVIDER', workspaceId: workspace.id })}
            onMoveToCurrentWindow={onMoveToCurrentWindow}
            onDissolve={() => {
              setDissolveCloseTabs(true);
              setDissolveError(null);
              setConfirmDissolve(true);
            }}
          />
        </div>
      </div>

      <Collapsible open={!isCollapsed}>
        <div className="ws-segmented-wrap">
          <div className="ws-segmented" data-active={currentActiveTab}>
            <button
              aria-pressed={currentActiveTab === 'tree'}
              className={`ws-seg-btn ${currentActiveTab === 'tree' ? 'active' : ''}`}
              onClick={() =>
                sendMessage({
                  type: 'UPDATE_WORKSPACE',
                  workspaceId: workspace.id,
                  patch: { activeTab: 'tree' },
                })
              }
            >
              <span>链接树</span>
              <span className="ws-seg-badge">{countLabel}</span>
            </button>
            <button
              aria-pressed={currentActiveTab === 'todos'}
              className={`ws-seg-btn ${currentActiveTab === 'todos' ? 'active' : ''}`}
              onClick={() =>
                sendMessage({
                  type: 'UPDATE_WORKSPACE',
                  workspaceId: workspace.id,
                  patch: { activeTab: 'todos' },
                })
              }
            >
              <span>待办</span>
              {pendingTodos > 0 && <span className="ws-seg-badge">{pendingTodos}</span>}
            </button>
          </div>
        </div>

        <div className="ws-body">
          <div key={currentActiveTab} className={animateViewSwitch ? 'view-panel-enter' : undefined}>
            {currentActiveTab === 'tree' ? (
              <>
                <TabTree
                  positionLocks={positionLocks}
                  rows={rows}
                  workspaceId={workspace.id}
                  currentWindowId={currentWindowId}
                  windowLabelMap={windowLabelMap}
                  showWindowBadge={showTabWindowBadges}
                  locatedTabId={locatedTabId}
                  draggedTabId={draggedTabId}
                  draggedDivider={draggedDivider}
                  forceExpanded={forceExpanded}
                  motionEnabled={motionEnabled}
                  inlineActionsTabId={inlineActionsTabId}
                  recentTagEmojis={recentTagEmojis}
                  onDragStartTab={onDragStartTab}
                  onDragEndTab={onDragEndTab}
                  onDragStartDivider={onDragStartDivider}
                  onDragEndDivider={onDragEndDivider}
                />
                {rows.length === 0 && (
                  <div className="ws-empty">暂无标签页，可拖入链接到此工作区</div>
                )}
              </>
            ) : (
              <TodoList
                workspaceId={workspace.id}
                todos={workspace.todos}
                stashedImages={workspace.stashedImages}
              />
            )}
          </div>
        </div>
      </Collapsible>

      {dissolvePresence.mounted && (
        <div
          className="confirm-overlay"
          data-presence={dissolvePresence.state}
          onClick={() => { if (!dissolveLock.current) setConfirmDissolve(false); }}
        >
          <div
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`解散工作区：${workspace.name}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="confirm-title">确定解散「{workspace.name}」？</div>
            <div className="confirm-desc">
              当前包含 {tabs.length} 个标签页。
              {workspace.todos.length > 0 && `解散后 ${workspace.todos.length} 条待办将被清空。`}
              请选择标签页的处理方式。
            </div>
            <div className="dissolve-options" role="radiogroup" aria-label="标签页处理方式">
              <label className="dissolve-option">
                <input type="radio" name={`dissolve-${workspace.id}`} checked={dissolveCloseTabs}
                  disabled={dissolveBusy} onChange={() => setDissolveCloseTabs(true)} />
                <span>删除工作区并关闭标签<small>同时关闭工作区中的全部 {tabs.length} 个浏览器标签页。</small></span>
              </label>
              <label className="dissolve-option">
                <input type="radio" name={`dissolve-${workspace.id}`} checked={!dissolveCloseTabs}
                  disabled={dissolveBusy} onChange={() => setDissolveCloseTabs(false)} />
                <span>删除工作区，保留标签<small>标签页移至当前所在窗口的未分组中，保持打开。</small></span>
              </label>
            </div>
            {dissolveError && <div className="confirm-desc" role="alert">{dissolveError}</div>}
            <div className="confirm-actions">
              <button
                className="confirm-btn-cancel"
                disabled={dissolveBusy}
                onClick={() => setConfirmDissolve(false)}
              >
                取消
              </button>
              <button
                className="confirm-btn-danger"
                disabled={dissolveBusy}
                onClick={async () => {
                  if (dissolveLock.current) return;
                  dissolveLock.current = true;
                  setDissolveBusy(true);
                  setDissolveError(null);
                  try {
                    const result = await sendMessage<{ ok: boolean; error?: string }>({
                      type: 'DELETE_WORKSPACE', workspaceId: workspace.id, closeTabs: dissolveCloseTabs,
                    });
                    if (!result?.ok) {
                      setDissolveError(result?.error || '解散未完成，请检查标签页后重试。');
                      return;
                    }
                    setConfirmDissolve(false);
                  } catch {
                    setDissolveError('解散未完成，请检查标签页后重试。');
                  } finally {
                    dissolveLock.current = false;
                    setDissolveBusy(false);
                  }
                }}
              >
                {dissolveBusy ? '正在解散…' : dissolveCloseTabs ? '删除并关闭标签' : '删除并保留标签'}
              </button>
            </div>
          </div>
        </div>
      )}

      {aiDialogOpen && (
        <AiOrganizePreviewDialog
          workspaceName={workspace.name}
          tabs={tabs}
          sections={aiSections}
          loading={aiLoading}
          applying={aiApplying}
          error={aiError}
          onRegenerate={requestAiPreview}
          onApply={handleApplyAiSections}
          onClose={() => setAiDialogOpen(false)}
        />
      )}
    </section>
  );
};
