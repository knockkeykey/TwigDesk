import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../shared/motion';
import { WorkspaceFolder } from './WorkspaceFolder';
import { WorkspaceNameInput } from './WorkspaceMoreButton';

interface Props {
  name: string;
  count: string;
  windowBadge?: string;
  ungrouped?: boolean;
  collapsed: boolean;
  searching: boolean;
  renaming: boolean;
  onToggle: () => void;
  onRename: () => void;
  onFinish: (name: string) => void;
}

function pinnedCard(target: HTMLElement) {
  const card = target.closest('section');
  const panel = card?.parentElement;
  if (!card || !panel?.matches('.sp-content') || card.offsetTop >= panel.scrollTop) return;
  return { panel, card };
}

function returnToStart(target: HTMLElement, smooth: boolean) {
  const pinned = pinnedCard(target);
  if (!pinned) return;
  const { panel, card } = pinned;
  panel.scrollTo({
    top: card.offsetTop,
    behavior: smooth && !prefersReducedMotion() ? 'smooth' : 'instant',
  });
}

export function WorkspaceHeading({
  name, count, windowBadge, ungrouped, collapsed, searching, renaming, onToggle, onRename, onFinish,
}: Props) {
  const pendingClick = useRef<number>();
  const cancelClick = () => window.clearTimeout(pendingClick.current);
  useEffect(() => cancelClick, []);

  return (
    <div className="ws-header-left">
      <button
        className={ungrouped ? 'ws-collapse-btn ungrouped-title' : 'ws-collapse-btn'}
        aria-expanded={!collapsed}
        aria-label={collapsed ? '展开工作区' : '折叠工作区'}
        onClick={event => {
          cancelClick();
          // Anchor the card before the collapsing body shrinks below the scroll offset.
          if (!collapsed && !searching) returnToStart(event.currentTarget, false);
          onToggle();
        }}
      >
        <WorkspaceFolder open={!collapsed} />
      </button>
      {renaming ? (
        <WorkspaceNameInput name={name} onFinish={onFinish} />
      ) : (
        <button
          className="ws-title"
          title={`${name}（吸顶时单击回到开头，双击重命名）`}
          onPointerDown={cancelClick}
          onClick={event => {
            const title = event.currentTarget;
            if (event.detail === 0) return returnToStart(title, true);
            // Give a double click priority over scrolling the editor away.
            const pinned = pinnedCard(title);
            if (event.detail === 1 && pinned) {
              const { scrollTop } = pinned.panel;
              pendingClick.current = window.setTimeout(() => {
                if (pinned.panel.scrollTop === scrollTop) returnToStart(title, true);
              }, 300);
            }
          }}
          onDoubleClick={() => {
            cancelClick();
            onRename();
          }}
        >
          {name}
        </button>
      )}
      <span className="ws-count">{count}</span>
      {windowBadge && <span className="ws-window-badge" title={`位于 ${windowBadge}`}>{windowBadge}</span>}
    </div>
  );
}
