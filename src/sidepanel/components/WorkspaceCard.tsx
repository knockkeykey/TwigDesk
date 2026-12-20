import { defaultWindow } from '../../shared/defaultWorkspace';
import { buildUngroupedRows } from '../../shared/ungroupedDividers';
import React, { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { WorkspaceHeading } from './WorkspaceHeading';
import { addVirtualTab } from './VirtualTabEditor';
import { hasTodoData, workspaceTodoView } from '../../shared/workspaceTodos';
import { realTabCount } from '../../shared/virtualTabs';
import { WorkspaceMoreButton } from './WorkspaceMoreButton';
import { WorkspacePanel } from './WorkspacePanel';
import { usePresence } from '../../shared/motion';
import { sendMessage } from '../../shared/runtime';
import { buildWorkspaceRootRows } from '../../shared/tree';
import type {
  TabNode,
  Workspace,
} from '../../shared/types';
import { TabTree } from './TabTree';
import { TodoList } from './TodoList';
import { OrganizeButton } from './OrganizeButton';

interface WorkspaceCardProps {
  workspace: Workspace;
  onGroupByRule?: (id: string | null, windowId?: number) => void;
  smartBusy?: boolean;
  primaryDefault?: boolean;
  clearSearch?: () => void;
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
  draggedTab: TabNode | null;
  draggedDivider: { workspaceId: string; dividerId: string } | null;
  isDraggingSelf: boolean;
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
  onCreateTab: () => void;
  onShowToast: (text: string) => void;
}

export const WorkspaceCard: React.FC<WorkspaceCardProps> = ({
  workspace,
  primaryDefault,
  onGroupByRule,
  smartBusy,
  clearSearch,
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
  draggedTab,
  draggedDivider,
  isDraggingSelf,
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
  onCreateTab,
  onShowToast,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmDissolve, setConfirmDissolve] = useState(false);
  const dissolvePresence = usePresence(confirmDissolve, 130);
  const [dissolveCloseTabs, setDissolveCloseTabs] = useState(true);
  const [dissolveBusy, setDissolveBusy] = useState(false);
  const [dissolveError, setDissolveError] = useState<string | null>(null);
  const dissolveLock = useRef(false);
  const [renaming, setRenaming] = useState(false);
  const [dragOverCard, setDragOverCard] = useState(false);

  const windowId = defaultWindow(workspace.id);
  const loose = windowId !== undefined;
  const target = loose ? { workspaceId: null, windowId } : { workspaceId: workspace.id };
  const rows = loose
    ? (tabs.length ? buildUngroupedRows(tabs, hideDividers) : buildWorkspaceRootRows(tabs,
      hideDividers ? [] : workspace.dividers, hideDividers ? [] : workspace.rootOrder))
    : buildWorkspaceRootRows(tabs, hideDividers ? [] : workspace.dividers, hideDividers ? [] : workspace.rootOrder);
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

  const addVirtual = () => {
    clearSearch?.();
    void addVirtualTab(target, onShowToast);
  };
  const isCollapsed = forceExpanded ? false : workspace.collapsed;
  const { todosEnabled, activeTab } = workspaceTodoView(workspace);
  const currentActiveTab = !todosEnabled ? 'tree' : forceActiveTab ?? activeTab;
  const [confirmHide, setConfirmHide] = useState(false);
  const hideDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!confirmHide) return;
    const dialog = hideDialog.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, [confirmHide]);

  const setTodosEnabled = async (enabled: boolean, confirmHideTodos = false) => {
    try {
      const result = await sendMessage<{ ok: boolean; error?: string }>({
        type: 'UPDATE_WORKSPACE',
        workspaceId: workspace.id,
        confirmHideTodos,
        patch: enabled ? { todosEnabled: true, collapsed: false, activeTab: 'todos' } : { todosEnabled: false },
      });
      if (!result?.ok) onShowToast(result?.error || '待办设置未保存，请重试');
    } catch {
      onShowToast('待办设置未保存，请重试');
    }
  };
  const count = realTabCount(tabs);
  const prevActiveTabRef = useRef(currentActiveTab);
  const [animateViewSwitch, setAnimateViewSwitch] = useState(false);

  useEffect(() => {
    if (prevActiveTabRef.current !== currentActiveTab) {
      prevActiveTabRef.current = currentActiveTab;
      setAnimateViewSwitch(true);
    }
  }, [currentActiveTab]);
  const countLabel =
    totalTabCount !== undefined && totalTabCount !== count
      ? `${count}/${totalTabCount}`
      : String(count);

  const isHeaderDraggable = canDragWorkspace && !renaming && !menuOpen;
  return (
    <section
      id={loose ? (primaryDefault ? 'ungrouped-card' : 'ungrouped-card-' + windowId) : 'ws-card-' + workspace.id}
      data-flip-key={`ws:${workspace.id}`}
      className={[
        loose ? 'ungrouped-card' : 'ws-card',
        todosEnabled ? 'has-todos' : '',
        dragOverCard ? 'drag-over-card' : '',
        isDraggingSelf ? 'is-dragging-ws' : '',
        locatedWorkspaceId === workspace.id ? 'locate-pulse' : '',
        isAbsorbing ? 'workspace-absorb-pulse' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-ws-color={workspace.color}
      onDragOver={(e) => {
        if (draggedTab) {
          e.preventDefault();
          setDragOverCard(true);
        }
      }}
      onDragLeave={() => setDragOverCard(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOverCard(false);
        const raw = e.dataTransfer.getData('text/plain');
        const sourceId = Number(raw) || draggedTab?.tabId;
        if (sourceId) {
          sendMessage({
            type: 'MOVE_TAB',
            tabId: sourceId,
            targetWorkspaceId: target.workspaceId,
            targetWindowId: windowId,
            targetParentTabId: null,
          });
          onAbsorbWorkspace?.(workspace.id);
        }
        onDragEndTab();
      }}
    >
      <div
        className={`ws-header ${loose ? 'ungrouped-header' : ''} ${isHeaderDraggable ? 'is-draggable' : ''}`}
        draggable={isHeaderDraggable}
        onDragStart={e => e.preventDefault()}
      >
        <WorkspaceHeading
          ungrouped={loose}
          name={workspace.name}
          count={countLabel}
          windowBadge={windowBadge}
          collapsed={isCollapsed}
          searching={!!forceExpanded}
          renaming={renaming}
          onToggle={() => !forceExpanded && (loose ? sendMessage({ type: 'SET_UNGROUPED_COLLAPSED', windowId, collapsed: !workspace.collapsed }) : sendMessage({
            type: 'UPDATE_WORKSPACE',
            workspaceId: workspace.id,
            patch: { collapsed: !workspace.collapsed },
          }))}
          onRename={() => setRenaming(true)}
          onFinish={name => {
            setRenaming(false);
            if (name !== workspace.name) {
              void sendMessage({ type: 'UPDATE_WORKSPACE', workspaceId: workspace.id, patch: { name } });
            }
          }}
        />
        <div className={loose ? 'ws-header-right ungrouped-actions' : 'ws-header-right'}>
          <button
            className="icon-btn icon-btn-sm"
            title={loose ? '在未分组中新建标签页' : '在工作区中新建标签页'} aria-description="右键新建虚拟标签页"
            onContextMenu={e => { e.preventDefault(); addVirtual(); }}
            onClick={onCreateTab}
          >
            <Plus size={14} />
          </button>
          <OrganizeButton
            target={target}
            name={workspace.name}
            onShowToast={onShowToast}
            onOpen={() => setMenuOpen(false)}
            onSmart={handleSmartOrganize}
            smartBusy={smartBusy}
            onGroupByRule={() => onGroupByRule?.(target.workspaceId, workspace.windowId ?? undefined)}
          />
          <WorkspaceMoreButton onAddVirtual={addVirtual} titleTarget={target}
            open={menuOpen || forceMenuOpen}
            setOpen={setMenuOpen}
            color={workspace.color}
            onColor={color => sendMessage({ type: 'UPDATE_WORKSPACE', workspaceId: workspace.id, patch: { color } })}
            onRename={() => setRenaming(true)}
            todos={{
              enabled: todosEnabled,
              onToggle: () => {
                if (todosEnabled && hasTodoData(workspace)) setConfirmHide(true);
                else void setTodosEnabled(!todosEnabled);
              },
            }}
            onAddDivider={async () => {
              const response = await sendMessage<{ ok: boolean; error?: string }>({ type: 'ADD_DIVIDER', ...target });
              if (response?.ok) clearSearch?.();
              else onShowToast(response?.error || '添加分隔线失败');
            }}
            onMoveToCurrentWindow={onMoveToCurrentWindow}
            onDissolve={loose ? undefined : () => {
              setDissolveCloseTabs(true);
              setDissolveError(null);
              setConfirmDissolve(true);
            }}
          />
        </div>
      </div>

      <WorkspacePanel open={!isCollapsed}>
        {todosEnabled && (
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
        )}

        <div className="ws-body">
          <div key={currentActiveTab} className={animateViewSwitch ? 'view-panel-enter' : undefined}>
            {currentActiveTab === 'tree' ? (
              <>
                <TabTree
                  onShowToast={onShowToast}
                  rows={rows}
                  workspaceId={target.workspaceId}
                  ungroupedWindowId={windowId}
                  workspaceName={workspace.name}
                  currentWindowId={currentWindowId}
                  windowLabelMap={windowLabelMap}
                  showWindowBadge={showTabWindowBadges}
                  locatedTabId={locatedTabId}
                  draggedTab={draggedTab}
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
      </WorkspacePanel>

      {confirmHide && (
        <dialog
          ref={hideDialog}
          className="smart-dialog ws-hide-todos"
          aria-labelledby="hide-todos-title"
          aria-describedby="hide-todos-desc"
          onCancel={() => setConfirmHide(false)}
        >
          <div id="hide-todos-title" className="confirm-title">关闭「{workspace.name}」的待办？</div>
          <div id="hide-todos-desc" className="confirm-desc">
            {[
              workspace.todos.length > 0 && `${workspace.todos.length} 条待办`,
              !!workspace.stashedImages?.length && `${workspace.stashedImages.length} 张暂存图片`,
            ].filter(Boolean).join('和')}会保留，重新开启后即可查看。
            {pendingTodos > 0 && '已设置的提醒仍然有效。'}
          </div>
          <div className="confirm-actions">
            <button className="confirm-btn-cancel" onClick={() => setConfirmHide(false)}>取消</button>
            <button className="smart-dialog-button smart-dialog-confirm" onClick={() => {
              setConfirmHide(false);
              void setTodosEnabled(false, true);
            }}>确认关闭</button>
          </div>
        </dialog>
      )}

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
              当前包含 {count} 个标签页。
              {workspace.todos.length > 0 && `解散后 ${workspace.todos.length} 条待办将被清空。`}
              请选择标签页的处理方式。
            </div>
            <div className="dissolve-options" role="radiogroup" aria-label="标签页处理方式">
              <label className="dissolve-option">
                <input type="radio" name={`dissolve-${workspace.id}`} checked={dissolveCloseTabs}
                  disabled={dissolveBusy} onChange={() => setDissolveCloseTabs(true)} />
                <span>删除工作区并关闭标签<small>同时关闭工作区中的全部 {count} 个浏览器标签页。</small></span>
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

    </section>
  );
};
