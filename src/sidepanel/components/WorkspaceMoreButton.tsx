import { tr } from '../../shared/i18n';
import { AiMenu } from './AiPlanning';
import { TreeColorContext } from './TreeColorPicker';
import React from 'react';
import { ArrowRightLeft, ListTodo, RectangleHorizontal, MoreHorizontal, Pencil, Sparkles, SeparatorHorizontal, Trash2 } from 'lucide-react';
import { WORKSPACE_COLORS } from '../../shared/colors';
import { useWorkspaceMenu } from './useWorkspaceMenu';
import type { WorkspaceColorId } from '../../shared/types';

interface Props {
  open: boolean;
  setOpen: (open: boolean) => void;
  color: WorkspaceColorId;
  onColor: (color: WorkspaceColorId) => void;
  onRename: () => void;
  onAddVirtual?: () => void;
  onAddDivider?: () => void;
  onMoveToCurrentWindow?: () => void;
  titleTarget?: import('../../shared/types').CleanupTarget;
  todos?: { enabled: boolean; onToggle: () => void };
  onDissolve?: () => void;
}

export function WorkspaceMoreButton({
  todos, onAddVirtual, titleTarget, open, setOpen, color, onColor, onRename, onAddDivider, onMoveToCurrentWindow, onDissolve,
}: Props) {
  const { titleView, runTitle } = React.useContext(TreeColorContext);
  const { requireTitleKey } = React.useContext(AiMenu);
  const { presence, trigger, menu, run } = useWorkspaceMenu(open, setOpen);

  return (
    <>
      <button
        ref={trigger}
        className={`icon-btn icon-btn-sm ${open ? 'is-active' : ''}`}
        title={tr("更多操作")}
        data-workspace-more aria-label={tr("更多操作")}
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
            <Pencil size={13} />{tr("重命名")} </button>
          {onAddVirtual && <button className="popover-item" onClick={() => run(onAddVirtual)}>
            <RectangleHorizontal size={13} />{tr("新建虚拟标签页")} </button>}
          {onAddDivider && (
            <button className="popover-item" onClick={() => run(onAddDivider)}>
              <SeparatorHorizontal size={13} />{tr("添加分隔线")} </button>
          )}
          {todos && (
            <button
              className="popover-item ws-todos-toggle"
              role="switch"
              aria-label={tr("待办")}
              aria-checked={todos.enabled}
              title={todos.enabled ? tr("关闭待办") : tr("开启待办")}
              onClick={() => run(todos.onToggle)}
            >
              <ListTodo size={13} />
              <span>{tr("待办")}</span>
              <span className="ws-toggle-track" aria-hidden="true" />
            </button>
          )}
          {titleTarget && titleView?.config.enabled && runTitle && (
            <button className="popover-item" onClick={() => run(() => {
              const confirm = () => {
                if (window.confirm(tr("只精简当前分组中尚未处理的网页。可能产生 API 费用，继续吗？")))
                  void runTitle({ kind: 'batch', ...titleTarget });
              };
              if (requireTitleKey({ target: titleTarget, confirm })) confirm();
            })}><Sparkles size={13} />{tr("AI 精简全部标题")}</button>
          )}
          {onMoveToCurrentWindow && (
            <button className="popover-item" onClick={() => run(onMoveToCurrentWindow)}>
              <ArrowRightLeft size={13} />{tr("移至当前窗口")} </button>
          )}
          {onDissolve && (
            <button className="popover-item danger" onClick={() => run(onDissolve)}>
              <Trash2 size={13} />{tr("解散工作区")} </button>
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
      aria-label={tr("工作区名称")}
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
