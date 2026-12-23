import { tr } from '../../shared/i18n';
import { useEffect, useRef } from 'react';
import { prefersReducedMotion } from '../../shared/motion';
import { WorkspaceFolder } from './WorkspaceFolder';
import { workspaceInset } from './WorkspacePanel';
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

function panelCard(target: HTMLElement) {
  const card = target.closest('section');
  const panel = card?.closest<HTMLElement>('.sp-content');
  if (!card || !panel) return;
  return { panel, card };
}

function pinnedCard(target: HTMLElement) {
  const item = panelCard(target);
  if (item && item.card.offsetTop < item.panel.scrollTop) return item;
}

function followToggle(target: HTMLElement, expanding: boolean) {
  const item = panelCard(target);
  if (!item) return;
  const { panel, card } = item;
  const start = card.offsetTop - panel.scrollTop;
  let destination: number | undefined;
  let initialProgress = 0;
  const controller = new AbortController();
  const stop = () => controller.abort();
  for (const event of ['wheel', 'pointerdown', 'keydown', 'touchstart', 'click']) {
    window.addEventListener(event, stop, { capture: true, passive: true, signal: controller.signal });
  }

  // Bound the wait if the background update fails to arrive.
  const deadline = performance.now() + 1500;
  function follow() {
    if (controller.signal.aborted) return;
    if (!card.isConnected || (destination === undefined && performance.now() > deadline)) return stop();
    if (target.ariaExpanded !== String(expanding)) {
      if (destination !== undefined) return stop();
      requestAnimationFrame(follow);
      return;
    }
    const body = card.querySelector<HTMLElement>(':scope > .workspace-panel');
    if (!body?.firstElementChild) {
      if (destination !== undefined) {
        const nextScroll = card.offsetTop - destination;
        if (Math.abs(panel.scrollTop - nextScroll) >= 0.5) panel.scrollTop = nextScroll;
      }
      return stop();
    }
    const progress = body.getAnimations()[0]?.effect?.getComputedTiming().progress ?? 1;
    if (destination === undefined) {
      initialProgress = progress;
      const extra = (expanding ? body.firstElementChild.scrollHeight : 0) - body.offsetHeight;
      const col = card.parentElement?.matches('.sp-column') ? card.parentElement : null;
      const nextScrollHeight = col
        ? (() => {
            const cols = panel.querySelectorAll<HTMLElement>(':scope > .sp-columns > .sp-column');
            const padBottom = parseFloat(getComputedStyle(panel).paddingBottom) || 0;
            return Math.max(
              panel.clientHeight,
              ...[...cols].map(c => c.offsetTop + c.offsetHeight + (c === col ? extra : 0) + padBottom),
            );
          })()
        : panel.scrollHeight + extra;
      const minTop = card.offsetTop + panel.clientHeight - nextScrollHeight;
      if (expanding) {
        // Don't move a fully visible card or aim past the scroll limit.
        const spare = panel.clientHeight - card.offsetHeight - extra;
        const inset = Math.max(workspaceInset, Math.min(panel.clientHeight / 5, spare / 3));
        const top = start + workspaceInset <= spare ? start : Math.min(start, inset);
        destination = Math.max(0, minTop, top);
      } else {
        // Near the end of the list, ease back to the new scroll limit
        // instead of waiting for the browser to clamp scrollTop mid-fold.
        destination = Math.max(start, Math.min(card.offsetTop, minTop));
        if (destination === start) return stop();
      }
    }
    // Follow the same eased timeline, including reversals and cards closing above us.
    const travel = initialProgress >= 1 ? 1 : (progress - initialProgress) / (1 - initialProgress);
    const nextScroll = card.offsetTop - (start + (destination - start) * travel);
    if (Math.abs(panel.scrollTop - nextScroll) >= 0.5) panel.scrollTop = nextScroll;
    if (progress >= 1) return stop();
    requestAnimationFrame(follow);
  }
  requestAnimationFrame(follow);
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
        aria-label={collapsed ? tr("展开工作区") : tr("折叠工作区")}
        onClick={event => {
          cancelClick();
          if (!searching) {
            // Anchor the card before the collapsing body shrinks below the scroll offset.
            if (!collapsed) returnToStart(event.currentTarget, false);
            followToggle(event.currentTarget, collapsed);
          }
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
          title={tr("{0}（吸顶时单击回到开头，双击重命名）", name)}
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
      {windowBadge && <span className="ws-window-badge" title={tr("位于 {0}", windowBadge)}>{windowBadge}</span>}
    </div>
  );
}
