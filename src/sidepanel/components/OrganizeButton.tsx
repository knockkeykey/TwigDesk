import { AiMenu } from './AiPlanning';
import React, { useState } from 'react';
import { Broom } from '@phosphor-icons/react';
import { CircleHelp, FolderPlus, Sparkles, Zap } from 'lucide-react';
import { useWorkspaceMenu } from './useWorkspaceMenu';
import type { CleanupTarget } from '../../shared/types';
import { useWorkspaceCleanup } from './WorkspaceCleanupDialog';

interface OrganizeButtonProps {
  target: CleanupTarget | undefined;
  name: string;
  onShowToast: (message: string) => void;
  onOpen?: () => void;
  onSmart: () => void;
  smartBusy?: boolean;
  onGroupByRule?: () => void;
}

export function OrganizeButton(props: OrganizeButtonProps) {
  const { target, onOpen, onSmart, smartBusy } = props;
  const ai = React.useContext(AiMenu);
  const loose = target?.workspaceId === null;
  const [open, setOpen] = useState(false);
  const { presence, trigger, menu, run } = useWorkspaceMenu(open, setOpen);
  const cleanup = useWorkspaceCleanup(props);
  const reopen = () => setOpen(true);
  const start = (cleanup: boolean) => target && ai.start({ target, name: props.name, cleanup }, reopen);

  return (
    <>
      <button
        ref={trigger}
        className={`icon-btn icon-btn-sm ${open ? 'is-active' : ''}`}
        title="整理与清扫标签页"
        aria-label={!loose ? '整理工作区' : '智能整理未分组标签'}
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
      >
        <Sparkles size={13} />
      </button>
      {presence.mounted && (
        <div ref={menu} className="popover-menu ws-organize-menu" data-presence={presence.state} title="">
          <OrganizeMenu
            target={target}
            reopen={reopen}
            onSmart={() => run(onSmart)}
            smartBusy={smartBusy}
            onAi={() => run(() => start(false))}
            onCleanup={() => run(ai.cleanupUseAi ? () => start(true) : cleanup.preview)}
            cleanupDisabled={!target || cleanup.busy}
          />
          {props.onGroupByRule && <button type="button" className="popover-item" disabled={smartBusy}
            onClick={() => run(props.onGroupByRule!)}>
            <FolderPlus size={13} />按规则移入新工作区
          </button>}
        </div>
      )}
      {cleanup.dialog}
    </>
  );
}

type MenuProps = Pick<OrganizeButtonProps, 'onSmart' | 'smartBusy'> & {
  target?: CleanupTarget;
  reopen: () => void;
  onAi: () => void;
  onCleanup: () => void;
  cleanupDisabled: boolean;
};

type HelpKey = 'organize' | 'cleanup';

function OrganizeMenu({ target, reopen, onSmart, smartBusy, onAi, onCleanup, cleanupDisabled }: MenuProps) {
  const { organizeUseAi: aiActive, cleanupUseAi, toggle } = React.useContext(AiMenu);
  const [hovered, setHovered] = useState<HelpKey | null>(null);
  const [pinned, setPinned] = useState<HelpKey | null>(null);
  const activeKey = hovered ?? pinned;

  const helpText: Record<HelpKey, string> = {
    organize: aiActive
      ? '默认在当前工作区内分类。先预览，再选择是否移入已有或新建工作区。'
      : '本机整理按规则、标签和网站在当前工作区内分类，保留手动命名的分隔线。选择「按规则移入新工作区」可先预览再移入。',
    cleanup: cleanupUseAi ? 'AI 会列出建议关闭的页面和理由，确认后只关闭勾选的页面。'
      : '查找重复页、空白或异常页、搜索结果和长期未访问的页面。先预览，确认后只关闭选中的标签页。',
  };

  const aiSwitch = (cleanup: boolean) => {
    const enabled = cleanup ? cleanupUseAi : aiActive;
    return <button type="button" role="switch" aria-checked={!!enabled}
      aria-label={cleanup ? '清扫是否使用 AI' : '是否使用 AI'}
      className={`ws-ai-toggle ${enabled ? 'is-on' : ''}`}
      onClick={() => target && toggle(cleanup ? 'cleanupUseAi' : 'organizeUseAi', target, reopen)}>
      <span className="ws-ai-toggle-label">AI</span><span className="ws-toggle-track" aria-hidden="true" />
    </button>;
  };

  const OrganizeIcon = aiActive ? Sparkles : Zap;
  const handleOrganize = aiActive ? onAi : onSmart;
  const organizeDisabled = !aiActive && smartBusy;

  const renderHelpBtn = (key: HelpKey, label: string) => (
    <button
      type="button"
      className={`icon-btn ${activeKey === key ? 'is-active' : ''}`}
      aria-label={`${label}说明`}
      aria-expanded={activeKey === key}
      onMouseEnter={() => setHovered(key)}
      onMouseLeave={() => setHovered(null)}
      onClick={() => {
        setHovered(null);
        setPinned(pinned === key ? null : key);
      }}
    >
      <CircleHelp size={14} />
    </button>
  );

  return (
    <>
      <div className="ws-organize-row">
        <div className="ws-organize-item">
          <button
            type="button"
            className="popover-item"
            onClick={handleOrganize}
            disabled={organizeDisabled}
          >
            <OrganizeIcon size={13} className={aiActive ? 'ws-organize-ai-icon' : undefined} />
            <span>整理</span>
          </button>
          {aiSwitch(false)}
        </div>
        {renderHelpBtn('organize', '整理')}
      </div>
      <div className="ws-organize-row">
        <div className="ws-organize-item">
          <button type="button" className="popover-item" onClick={onCleanup} disabled={cleanupDisabled}>
            <Broom size={14} className={cleanupUseAi ? "ws-organize-ai-icon" : "ws-cleanup-icon"} />
            <span>清扫</span>
          </button>
          {aiSwitch(true)}
        </div>
        {renderHelpBtn('cleanup', '清扫')}
      </div>
      {activeKey && <div className="ws-organize-help" role="status">{helpText[activeKey]}</div>}
    </>
  );
}
