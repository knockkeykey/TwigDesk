import { TreeColorContext } from './TreeColorPicker';
import React from 'react';
import { ArrowRightLeft, MoreHorizontal, Pencil, Sparkles, SeparatorHorizontal, Trash2 } from 'lucide-react';
import { WORKSPACE_COLORS } from '../../shared/colors';
import { useWorkspaceMenu } from './useWorkspaceMenu';
import type { WorkspaceColorId } from '../../shared/types';

interface Props {
  open: boolean;
  setOpen: (open: boolean) => void;
  color: WorkspaceColorId;
  onColor: (color: WorkspaceColorId) => void;
  onRename: () => void;
  onAddDivider?: () => void;
  onMoveToCurrentWindow?: () => void;
  titleTarget?: { workspaceId: string | null; windowId?: number };
  onDissolve?: () => void;
}

export function WorkspaceMoreButton({
  titleTarget, open, setOpen, color, onColor, onRename, onAddDivider, onMoveToCurrentWindow, onDissolve,
}: Props) {
  const { titleView, runTitle } = React.useContext(TreeColorContext);
  const { presence, trigger, menu, run } = useWorkspaceMenu(open, setOpen);

  return (
    <>
      <button
        ref={trigger}
        className={`icon-btn icon-btn-sm ${open ? 'is-active' : ''}`}
        title="更多操作"
        aria-label="更多操作"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <MoreHorizontal size={14} />
      </button>
      {presence.mounted && (
        <div ref={menu} className="popover-menu ws-more-menu" data-presence={presence.state} title="">
          <div className="color-dots-row">
            {WORKSPACE_COLORS.map(c => (
              <button
                key={c.id}
                className={`color-dot-pick ${color === c.id ? 'selected' : ''}`}
                style={{ background: c.hex }}
                title={c.label}
                aria-pressed={color === c.id}
                onClick={() => run(() => onColor(c.id))}
              />
            ))}
          </div>
          <div className="popover-divider" />
          <button className="popover-item" onClick={() => run(onRename)}>
            <Pencil size={13} />重命名
          </button>
          {onAddDivider && (
            <button className="popover-item" onClick={() => run(onAddDivider)}>
              <SeparatorHorizontal size={13} />添加分隔线
            </button>
          )}
          {titleTarget && titleView?.config.enabled && runTitle && (
            <button className="popover-item" onClick={() => run(() => {
              if (window.confirm('只精简当前分组中尚未处理的网页。可能产生 API 费用，继续吗？'))
                void runTitle({ kind: 'batch', ...titleTarget });
            })}><Sparkles size={13} />AI 精简全部标题</button>
          )}
          {onMoveToCurrentWindow && (
            <button className="popover-item" onClick={() => run(onMoveToCurrentWindow)}>
              <ArrowRightLeft size={13} />移至当前窗口
            </button>
          )}
          {onDissolve && (
            <button className="popover-item danger" onClick={() => run(onDissolve)}>
              <Trash2 size={13} />解散工作区
            </button>
          )}
        </div>
      )}
    </>
  );
}

export function WorkspaceNameInput({ name, onFinish }: { name: string; onFinish: (name: string) => void }) {
  return (
    <input
      className="ws-title-input"
      aria-label="工作区名称"
      autoFocus
      defaultValue={name}
      onFocus={e => e.currentTarget.select()}
      onBlur={e => onFinish(e.currentTarget.value.trim() || name)}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') e.currentTarget.value = name;
        if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
      }}
    />
  );
}
