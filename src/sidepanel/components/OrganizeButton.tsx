import { tr } from '../../shared/i18n';
import { AiMenu } from './AiPlanning';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Broom } from '@phosphor-icons/react';
import { ChevronLeft, ChevronRight, FolderOutput, Network, Sparkles, Zap } from 'lucide-react';
import { useWorkspaceMenu } from './useWorkspaceMenu';
import type { CleanupTarget } from '../../shared/types';
import { useWorkspaceCleanup } from './WorkspaceCleanupDialog';

interface OrganizeButtonProps {
  target: CleanupTarget | undefined;
  name: string;
  onShowToast: (message: string) => void;
  onOpen?: () => void;
  onSmart: (notify: (text: string) => void) => void;
}

type SubPanel = 'organize' | 'cleanup' | null;

export function OrganizeButton(props: OrganizeButtonProps) {
  const { target, onOpen, onSmart } = props;
  const ai = React.useContext(AiMenu);
  const loose = target?.workspaceId === null;
  const [rebuild, setRebuild] = useState(false);
  const rebuildTree = !!ai.organizeUseAi && rebuild;
  const [open, setOpen] = useState(false);
  const [subPanel, setSubPanel] = useState<SubPanel>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const organizeMoreRef = useRef<HTMLButtonElement>(null);
  const cleanupMoreRef = useRef<HTMLButtonElement>(null);
  const lastSubPanelRef = useRef<'organize' | 'cleanup' | null>(null);

  const handleEscape = useCallback(() => {
    if (!subPanel) return false;
    lastSubPanelRef.current = subPanel;
    setSubPanel(null);
    requestAnimationFrame(() => {
      const targetBtn = lastSubPanelRef.current === 'cleanup' ? cleanupMoreRef.current : organizeMoreRef.current;
      targetBtn?.focus({ preventScroll: true });
    });
    return true;
  }, [subPanel]);

  const { presence, trigger, menu, run } = useWorkspaceMenu(open, setOpen, handleEscape);
  useEffect(() => {
    if (!open || !ai.organizeUseAi) setRebuild(false);
  }, [open, ai.organizeUseAi]);
  const cleanup = useWorkspaceCleanup({ ...props, localHint: ai.localCleanupHint });

  useEffect(() => {
    if (!presence.mounted) setSubPanel(null);
  }, [presence.mounted]);

  const reopen = useCallback((panel: SubPanel = null) => {
    setSubPanel(panel);
    setOpen(true);
  }, []);

  const openSubPanel = (panel: 'organize' | 'cleanup') => {
    lastSubPanelRef.current = panel;
    setSubPanel(panel);
    requestAnimationFrame(() => {
      backButtonRef.current?.focus({ preventScroll: true });
    });
  };

  const closeSubPanel = () => {
    const previous = subPanel;
    setSubPanel(null);
    requestAnimationFrame(() => {
      const targetBtn = previous === 'cleanup' ? cleanupMoreRef.current : organizeMoreRef.current;
      targetBtn?.focus({ preventScroll: true });
    });
  };

  const start = (isCleanup: boolean) => target && ai.start({ target, name: props.name, cleanup: isCleanup, rebuild: !isCleanup && rebuildTree }, () => reopen(null));

  return (
    <>
      <button
        ref={trigger}
        className={`icon-btn icon-btn-sm ws-organize ${open ? 'is-active' : ''}`}
        title={tr("整理与清扫标签页")}
        aria-label={!loose ? tr("整理工作区") : tr("智能整理未分组标签")}
        aria-expanded={open}
        onClick={() => {
          if (!open) {
            setSubPanel(null);
            onOpen?.();
          }
          setOpen(!open);
        }}
      >
        <Sparkles size={13} />
      </button>
      {presence.mounted && (
        <div
          ref={menu}
          className={`popover-menu ws-organize-menu${subPanel ? ' is-subpanel' : ''}`}
          data-presence={presence.state}
          data-subpanel={subPanel ?? 'root'}
          title=""
        >
          <OrganizeMenu
            target={target}
            rebuild={rebuildTree}
            toggleRebuild={() => setRebuild(value => !value)}
            subPanel={subPanel}
            backButtonRef={backButtonRef}
            organizeMoreRef={organizeMoreRef}
            cleanupMoreRef={cleanupMoreRef}
            openSubPanel={openSubPanel}
            closeSubPanel={closeSubPanel}
            reopen={reopen}
            onSmart={() => run(() => onSmart(ai.localOrganizeToast ?? props.onShowToast))}
            onAi={() => run(() => start(false))}
            onCombined={() => run(() => target && ai.start({ target, name: props.name, cleanup: false, combined: true, rebuild: rebuildTree }, () => reopen(null)))}
            onCleanup={() => run(ai.cleanupUseAi ? () => start(true) : cleanup.preview)}
            cleanupDisabled={!target || cleanup.busy}
          />
        </div>
      )}
      {cleanup.dialog}
    </>
  );
}

type MenuProps = {
  rebuild: boolean;
  toggleRebuild: () => void;
  onSmart: () => void;
  target?: CleanupTarget;
  subPanel: SubPanel;
  backButtonRef: React.RefObject<HTMLButtonElement>;
  organizeMoreRef: React.RefObject<HTMLButtonElement>;
  cleanupMoreRef: React.RefObject<HTMLButtonElement>;
  openSubPanel: (panel: 'organize' | 'cleanup') => void;
  closeSubPanel: () => void;
  reopen: (panel?: SubPanel) => void;
  onAi: () => void;
  onCombined: () => void;
  onCleanup: () => void;
  cleanupDisabled: boolean;
};

function OrganizeMenu({
  rebuild, toggleRebuild,
  target,
  subPanel,
  backButtonRef,
  organizeMoreRef,
  cleanupMoreRef,
  openSubPanel,
  closeSubPanel,
  reopen,
  onSmart,
  onAi,
  onCombined,
  onCleanup,
  cleanupDisabled,
}: MenuProps) {
  const { organizeUseAi: aiActive, organizeMoveToWorkspaces: moveToWorkspaces, cleanupUseAi, toggle, toggleMoveToWorkspaces } = React.useContext(AiMenu);

  if (subPanel === 'organize') {
    const organizeHelp = aiActive
      ? moveToWorkspaces
        ? tr("AI 会按主题整理，并建议移入已有或新建工作区，先预览确认再应用。")
        : tr("AI 默认在当前工作区内分类，先预览确认再应用。")
      : tr("本机整理按规则、标签和网站在当前工作区内分类，保留手动命名的分隔线。移入已有或新建工作区需开启 AI 整理后生效。");

    return (
      <div className="ws-organize-subpanel" key="organize-settings">
        <button
          ref={backButtonRef}
          type="button"
          className="popover-item ws-organize-back"
          onClick={closeSubPanel}
        >
          <ChevronLeft size={13} aria-hidden="true" />
          <span>{tr("整理设置")}</span>
        </button>
        <div className="popover-divider" />
        <button
          type="button"
          role="switch"
          aria-checked={!!aiActive}
          aria-label={tr("是否使用 AI")}
          className="popover-item ws-organize-toggle-item"
          onClick={() => target && toggle('organizeUseAi', target, () => reopen('organize'))}
        >
          <Sparkles size={13} className={aiActive ? 'ws-organize-ai-icon' : 'ws-organize-muted-icon'} />
          <span className="ws-organize-toggle-label">{tr("使用 AI")}</span>
          <span className="ws-toggle-track" aria-hidden="true" />
        </button>
        <button
          type="button"
          role="switch"
          aria-checked={!!moveToWorkspaces}
          aria-label={tr("移入已有或新建工作区")}
          disabled={!aiActive}
          className="popover-item ws-organize-toggle-item"
          onClick={() => aiActive && toggleMoveToWorkspaces()}
        >
          <FolderOutput size={13} className={aiActive && moveToWorkspaces ? 'ws-organize-ai-icon' : 'ws-organize-muted-icon'} />
          <span className="ws-organize-toggle-label">{tr("移入已有或新建工作区")}</span>
          <span className="ws-toggle-track" aria-hidden="true" />
        </button>
        <button type="button" role="switch" aria-checked={rebuild} disabled={!aiActive}
          aria-label={tr("允许 AI 拆开并重组现有树")} className="popover-item ws-organize-toggle-item"
          onClick={toggleRebuild}>
          <Network size={13} className={rebuild ? 'ws-organize-ai-icon' : 'ws-organize-muted-icon'} />
          <span className="ws-organize-toggle-label">{tr("允许 AI 拆开并重组现有树")}</span>
          <span className="ws-toggle-track" aria-hidden="true" />
        </button>
        <div className="ws-organize-help" role="status">{rebuild
          ? tr("仅本次整理或清扫并整理生效。会重排子页、分隔线和虚拟父节点，确认前可修改。")
          : organizeHelp}</div>
      </div>
    );
  }

  if (subPanel === 'cleanup') {
    const cleanupHelp = cleanupUseAi
      ? tr("AI 会列出建议关闭的页面和理由，确认后只关闭勾选的页面。")
      : tr("查找重复页、空白或异常页、搜索结果和长期未访问的页面。先预览，确认后只关闭选中的标签页。");

    return (
      <div className="ws-organize-subpanel" key="cleanup-settings">
        <button
          ref={backButtonRef}
          type="button"
          className="popover-item ws-organize-back"
          onClick={closeSubPanel}
        >
          <ChevronLeft size={13} aria-hidden="true" />
          <span>{tr("清扫设置")}</span>
        </button>
        <div className="popover-divider" />
        <button
          type="button"
          role="switch"
          aria-checked={!!cleanupUseAi}
          aria-label={tr("清扫是否使用 AI")}
          className="popover-item ws-organize-toggle-item"
          onClick={() => target && toggle('cleanupUseAi', target, () => reopen('cleanup'))}
        >
          <Sparkles size={13} className={cleanupUseAi ? 'ws-organize-ai-icon' : 'ws-organize-muted-icon'} />
          <span className="ws-organize-toggle-label">{tr("使用 AI")}</span>
          <span className="ws-toggle-track" aria-hidden="true" />
        </button>
        <div className="ws-organize-help" role="status">{cleanupHelp}</div>
      </div>
    );
  }

  const OrganizeIcon = aiActive ? Sparkles : Zap;
  const handleOrganize = aiActive ? onAi : onSmart;

  return (
    <div className="ws-organize-root" key="root-menu">
      {rebuild && <div className="ws-organize-help" role="status">{tr("本次整理将重组现有树")}</div>}
      <div className="ws-organize-row">
        <button
          type="button"
          className="popover-item ws-organize-action"
          onClick={handleOrganize}
        >
          <OrganizeIcon size={13} className={aiActive ? 'ws-organize-ai-icon' : undefined} />
          <span className="ws-organize-label">{tr("整理")}</span>
          {aiActive && <span className="ws-organize-badge">AI</span>}
        </button>
        <button
          ref={organizeMoreRef}
          type="button"
          className="ws-organize-more-btn"
          aria-label={tr("整理更多设置")}
          title={tr("更多设置")}
          onClick={() => openSubPanel('organize')}
        >
          <ChevronRight size={13} aria-hidden="true" />
        </button>
      </div>
      <div className="ws-organize-row">
        <button
          type="button"
          className="popover-item ws-organize-action"
          onClick={onCleanup}
          disabled={cleanupDisabled}
        >
          <Broom size={14} className={cleanupUseAi ? "ws-organize-ai-icon" : "ws-cleanup-icon"} />
          <span className="ws-organize-label">{tr("清扫")}</span>
          {cleanupUseAi && <span className="ws-organize-badge">AI</span>}
        </button>
        <button
          ref={cleanupMoreRef}
          type="button"
          className="ws-organize-more-btn"
          aria-label={tr("清扫更多设置")}
          title={tr("更多设置")}
          onClick={() => openSubPanel('cleanup')}
        >
          <ChevronRight size={13} aria-hidden="true" />
        </button>
      </div>
      <div className="combined-entry">
        <button type="button" className="popover-item" disabled={cleanupDisabled} onClick={onCombined}>
          <Zap size={13} className="ws-organize-ai-icon" />
          <span>{tr("清扫并整理")}</span>
        </button>
      </div>
    </div>
  );
}
