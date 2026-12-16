import React, { useState } from 'react';
import { CircleHelp, Eraser, Sparkles, Zap } from 'lucide-react';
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
  onAi?: () => void;
  hasDeepSeekKey?: boolean;
  useAi?: boolean;
  onToggleUseAi?: (next: boolean) => void;
  onOpenAiSettings?: () => void;
}

export function OrganizeButton(props: OrganizeButtonProps) {
  const {
    target, onOpen, onSmart, smartBusy, onAi,
    hasDeepSeekKey, useAi = false, onToggleUseAi,
  } = props;
  const [open, setOpen] = useState(false);
  const { presence, trigger, menu, run } = useWorkspaceMenu(open, setOpen);
  const cleanup = useWorkspaceCleanup(props);

  return (
    <>
      <button
        ref={trigger}
        className={`icon-btn icon-btn-sm ${open ? 'is-active' : ''}`}
        title="整理与清理标签页"
        aria-label={onAi ? '整理工作区' : '智能整理未分组标签'}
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
            onSmart={() => run(onSmart)}
            smartBusy={smartBusy}
            onAi={onAi && (() => run(onAi))}
            hasDeepSeekKey={hasDeepSeekKey}
            useAi={useAi}
            onToggleUseAi={onToggleUseAi}
            onCleanup={() => run(cleanup.preview)}
            cleanupDisabled={!target || cleanup.busy}
          />
        </div>
      )}
      {cleanup.dialog}
    </>
  );
}

type MenuProps = Pick<
  OrganizeButtonProps,
  'onSmart' | 'smartBusy' | 'onAi' | 'hasDeepSeekKey' | 'useAi' | 'onToggleUseAi'
> & {
  onCleanup: () => void;
  cleanupDisabled: boolean;
};

type HelpKey = 'organize' | 'cleanup';

function OrganizeMenu({
  onSmart, smartBusy, onAi, hasDeepSeekKey, useAi = false, onToggleUseAi, onCleanup, cleanupDisabled,
}: MenuProps) {
  const [hovered, setHovered] = useState<HelpKey | null>(null);
  const [pinned, setPinned] = useState<HelpKey | null>(null);
  const supportsAi = Boolean(onAi);
  const aiActive = supportsAi && useAi;
  const activeKey = hovered ?? pinned;

  const helpText: Record<HelpKey, string> = {
    organize: !supportsAi
      ? '在本机按分组规则或相同域名整理未分组标签。先预览，确认后新建工作区并移入标签页。'
      : aiActive
        ? '当前使用 AI 语义整理：将网页标题、精简网址、标签和部分待办等信息发送给 AI，按任务跨网站分组。先预览，确认后替换原有分隔线。'
        : '当前使用本机整理：依次按分组规则、标签和网站归类。点击后直接生效，保留手动命名的分隔线。',
    cleanup: '查找重复页、空白或异常页、搜索结果和长期未访问的页面。先预览，确认后只关闭选中的标签页。',
  };

  const OrganizeIcon = aiActive ? Sparkles : Zap;
  const handleOrganize = aiActive && onAi ? onAi : onSmart;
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
          {supportsAi && (
            <button
              type="button"
              role="switch"
              aria-checked={aiActive}
              aria-label="是否使用 AI"
              title={hasDeepSeekKey ? '切换是否使用 AI 整理' : '使用 AI 整理（需先在设置中配置 API Key）'}
              className={`ws-ai-toggle ${aiActive ? 'is-on' : ''}`}
              onClick={() => onToggleUseAi?.(!aiActive)}
            >
              <span className="ws-ai-toggle-label">AI</span>
              <span className="ws-ai-toggle-track" aria-hidden="true" />
            </button>
          )}
        </div>
        {renderHelpBtn('organize', '整理')}
      </div>
      <div className="ws-organize-row">
        <div className="ws-organize-item">
          <button type="button" className="popover-item" onClick={onCleanup} disabled={cleanupDisabled}>
            <Eraser size={13} />
            <span>清理</span>
          </button>
        </div>
        {renderHelpBtn('cleanup', '清理')}
      </div>
      {activeKey && <div className="ws-organize-help" role="status">{helpText[activeKey]}</div>}
    </>
  );
}
