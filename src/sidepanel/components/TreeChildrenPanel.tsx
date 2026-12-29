import React, { useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { motionEasing } from '../../shared/motionCurves';
import { MotionCurveContext, animateTreeChildren, prefersReducedMotion } from '../../shared/motion';

type Phase = 'closed' | 'opening' | 'open' | 'closing';

const MIN_REVERSAL_FRACTION = 150 / 260;
const REDUCED_FADE_DURATION = 120;
const MIN_CAPPED_HEIGHT = 120;
const STICKY_CLEARANCE = 6;
const ESTIMATED_ROW_HEIGHT = 36;

interface ActiveMotion {
  heightAnimation: Animation;
  opacityAnimation: Animation;
  fullHeight: number;
}

function targetHeight(el: HTMLElement, opening: boolean): number {
  const contentHeight = el.scrollHeight;
  const list = el.closest<HTMLElement>('.sp-content');
  if (!list || contentHeight <= 0) return contentHeight;

  const listRect = list.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  const topInViewport = elRect.top - listRect.top;

  let effectiveTop = topInViewport;
  if (opening) {
    const card = el.closest<HTMLElement>('section');
    const header = card?.querySelector<HTMLElement>(':scope > .ws-header, :scope > .ungrouped-header');
    const stickyTop = (header?.offsetHeight ?? 0) + STICKY_CLEARANCE + ESTIMATED_ROW_HEIGHT;
    effectiveTop = Math.min(topInViewport, stickyTop);
  }

  const available = listRect.height - effectiveTop;
  if (available > 0 && available < contentHeight) {
    return Math.max(available, Math.min(contentHeight, MIN_CAPPED_HEIGHT));
  }
  return contentHeight;
}

function notifyMotionSettled(tree: HTMLElement | null) {
  if (!tree || !tree.isConnected) return;
  if (!tree.querySelector('.tree-children:is([data-state="opening"], [data-state="closing"])')) {
    tree.dispatchEvent(new Event('tree-motion-end'));
  }
}

export function TreeChildrenPanel({
  open,
  duration,
  hasContent,
  indent,
  motionEnabled,
  renderChildren,
}: {
  open: boolean;
  duration: number;
  hasContent: boolean;
  indent: number;
  motionEnabled: boolean;
  renderChildren: () => ReactNode;
}) {
  const curves = useContext(MotionCurveContext);
  const panelRef = useRef<HTMLDivElement>(null);
  const treeListRef = useRef<HTMLElement | null>(null);
  const motionRef = useRef<ActiveMotion | null>(null);
  const reducedFadeRef = useRef<Animation | null>(null);
  const effectiveOpen = open && hasContent;
  const prevOpenRef = useRef(effectiveOpen);
  const [phase, setPhase] = useState<Phase>(effectiveOpen ? 'open' : 'closed');

  const cancelActive = () => {
    motionRef.current?.heightAnimation.cancel();
    motionRef.current?.opacityAnimation.cancel();
    motionRef.current = null;
    reducedFadeRef.current?.cancel();
    reducedFadeRef.current = null;
  };

  useLayoutEffect(() => () => cancelActive(), []);

  useLayoutEffect(() => {
    if (panelRef.current) {
      treeListRef.current = panelRef.current.closest<HTMLElement>('.tree-list');
    }
    if (phase === 'open' || phase === 'closed') {
      cancelActive();
      notifyMotionSettled(treeListRef.current);
    }
  }, [phase]);

  useLayoutEffect(() => {
    // When all children are removed (e.g. closing the last child tab), unmount
    // immediately so useTreeRemovalMotion owns the deletion exit cleanly.
    if (!hasContent) {
      prevOpenRef.current = false;
      cancelActive();
      if (phase !== 'closed') setPhase('closed');
      return;
    }

    if (prevOpenRef.current === effectiveOpen) return;
    prevOpenRef.current = effectiveOpen;
    const element = panelRef.current;

    const settle = () => {
      cancelActive();
      setPhase(effectiveOpen ? 'open' : 'closed');
    };

    if (!element || !motionEnabled || typeof element.animate !== 'function') {
      settle();
      return;
    }

    treeListRef.current = element.closest<HTMLElement>('.tree-list');

    if (prefersReducedMotion()) {
      cancelActive();
      setPhase(effectiveOpen ? 'open' : 'closed');
      if (effectiveOpen) {
        const fade = element.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: REDUCED_FADE_DURATION,
          easing: 'ease-out',
        });
        reducedFadeRef.current = fade;
        fade.onfinish = () => {
          if (reducedFadeRef.current === fade) reducedFadeRef.current = null;
        };
      }
      return;
    }

    const active = motionRef.current;
    let startHeight: number;
    let endHeight: number;
    let fullHeight: number;
    let startOpacity: number;

    if (active) {
      const style = getComputedStyle(element);
      startHeight = element.getBoundingClientRect().height;
      startOpacity = Number.parseFloat(style.opacity);
      if (Number.isNaN(startOpacity)) startOpacity = effectiveOpen ? 0 : 1;
      fullHeight = effectiveOpen ? targetHeight(element, true) : active.fullHeight;
      endHeight = effectiveOpen ? fullHeight : 0;
      cancelActive();
    } else {
      reducedFadeRef.current?.cancel();
      reducedFadeRef.current = null;
      fullHeight = targetHeight(element, effectiveOpen);
      startHeight = effectiveOpen ? 0 : fullHeight;
      endHeight = effectiveOpen ? fullHeight : 0;
      startOpacity = effectiveOpen ? 0 : 1;
    }

    if (Math.abs(endHeight - startHeight) < 0.5) {
      settle();
      return;
    }

    const fraction =
      active && fullHeight > 0
        ? Math.min(1, Math.abs(endHeight - startHeight) / fullHeight)
        : 1;
    const remainingDuration = duration * Math.max(MIN_REVERSAL_FRACTION, fraction);

    const nextPhase: Phase = effectiveOpen ? 'opening' : 'closing';
    // Mark data-state synchronously so sibling/parent layout effects see the live motion state.
    element.dataset.state = nextPhase;

    const { heightAnimation, opacityAnimation } = animateTreeChildren(
      element, effectiveOpen, remainingDuration, startHeight, endHeight, startOpacity,
      motionEasing(curves, effectiveOpen ? 'treeExpand' : 'treeCollapse')
    );

    const record: ActiveMotion = { heightAnimation, opacityAnimation, fullHeight };
    motionRef.current = record;
    heightAnimation.onfinish = () => {
      if (motionRef.current === record && heightAnimation.playState === 'finished') {
        setPhase(effectiveOpen ? 'open' : 'closed');
      }
    };
    setPhase(nextPhase);
  }, [effectiveOpen, hasContent, motionEnabled, duration]);

  if (!hasContent || (!effectiveOpen && phase === 'closed')) return null;

  return (
    <div
      ref={panelRef}
      className="tree-children"
      data-state={phase}
      aria-hidden={!effectiveOpen || undefined}
      style={{ '--tree-indent': `${indent}px` } as React.CSSProperties}
    >
      {renderChildren()}
    </div>
  );
}

function estimatedScrollHeight(panel: HTMLElement, card: HTMLElement | null, totalDelta: number): number {
  const col = card?.parentElement?.matches('.sp-column') ? card.parentElement : null;
  if (!col) return Math.max(panel.clientHeight, panel.scrollHeight + totalDelta);
  const cols = panel.querySelectorAll<HTMLElement>(':scope > .sp-columns > .sp-column');
  const padBottom = parseFloat(getComputedStyle(panel).paddingBottom) || 0;
  return Math.max(
    panel.clientHeight,
    ...[...cols].map(c => c.offsetTop + c.offsetHeight + (c === col ? totalDelta : 0) + padBottom),
  );
}

/**
 * Anchors the toggled tree row smoothly inside `.sp-content` while its own branch
 * and any auto-collapsed sibling tree above it animate on the same timeline.
 */
export function followTreeToggle(rowEl: HTMLElement | null, expanding: boolean): void {
  if (!rowEl) return;
  const panel = rowEl.closest<HTMLElement>('.sp-content');
  const branch = rowEl.closest<HTMLElement>('.tree-branch');
  const treeList = rowEl.closest<HTMLElement>('.tree-list');
  if (!panel || !branch || !treeList) return;

  const card = rowEl.closest<HTMLElement>('section');
  const header = card?.querySelector<HTMLElement>(':scope > .ws-header, :scope > .ungrouped-header');
  const stickyHeight = header ? header.offsetHeight : 0;
  const minVisualTop = stickyHeight + STICKY_CLEARANCE;
  const startVisualTop = rowEl.getBoundingClientRect().top - panel.getBoundingClientRect().top;

  let destVisualTop: number | undefined;
  let initialProgress = 0;
  let travel = 0;
  const controller = new AbortController();
  const stop = () => controller.abort();
  for (const event of ['wheel', 'pointerdown', 'keydown', 'touchstart', 'click']) {
    window.addEventListener(event, stop, { capture: true, passive: true, signal: controller.signal });
  }

  const deadline = performance.now() + 1200;
  const isCommitted = () => {
    const chevron = rowEl.querySelector<HTMLElement>('.tab-chevron');
    if (chevron) return chevron.getAttribute('aria-expanded') === String(expanding);
    const expanded = rowEl.getAttribute('aria-expanded');
    return expanded === String(expanding);
  };

  function follow() {
    if (controller.signal.aborted) return;
    if (!rowEl!.isConnected || (destVisualTop === undefined && performance.now() > deadline)) {
      return stop();
    }
    if (!isCommitted()) {
      if (destVisualTop !== undefined) return stop();
      requestAnimationFrame(follow);
      return;
    }

    const ownPanel = branch!.querySelector<HTMLElement>(':scope > .tree-children');
    const animatingPanel =
      ownPanel?.getAnimations()[0]
        ? ownPanel
        : treeList!.querySelector<HTMLElement>('.tree-children:is([data-state="opening"], [data-state="closing"])');
    const animation = animatingPanel?.getAnimations()[0];
    const progress = animation?.effect?.getComputedTiming().progress ?? 1;

    if (destVisualTop === undefined) {
      initialProgress = progress;
      const panelRect = panel!.getBoundingClientRect();
      const rowRect = rowEl!.getBoundingClientRect();
      let deltaAbove = 0;
      let totalDelta = 0;

      for (const childPanel of treeList!.querySelectorAll<HTMLElement>(
        '.tree-children:is([data-state="opening"], [data-state="closing"])'
      )) {
        const rect = childPanel.getBoundingClientRect();
        const finalHeight = childPanel.dataset.state === 'closing' ? 0 : childPanel.scrollHeight;
        const delta = finalHeight - rect.height;
        totalDelta += delta;
        if (rect.top < rowRect.top && !childPanel.contains(rowEl!)) {
          deltaAbove += delta;
        }
      }

      const currentRowContentTop = rowRect.top - panelRect.top + panel!.scrollTop;
      const finalRowContentTop = currentRowContentTop + deltaAbove;
      const finalScrollHeight = estimatedScrollHeight(panel!, card, totalDelta);
      const finalMaxScrollTop = Math.max(0, finalScrollHeight - panel!.clientHeight);
      const minAchievable = finalRowContentTop - finalMaxScrollTop;
      const maxAchievable = finalRowContentTop;

      if (expanding) {
        const expandedChildrenHeight = ownPanel ? ownPanel.scrollHeight : 0;
        const expandedHeight = rowRect.height + expandedChildrenHeight;
        const spare = panel!.clientHeight - expandedHeight - STICKY_CLEARANCE;
        const idealTop =
          startVisualTop <= spare && startVisualTop >= minVisualTop
            ? startVisualTop
            : Math.max(minVisualTop, Math.min(startVisualTop, spare));
        destVisualTop = Math.max(minAchievable, Math.min(maxAchievable, idealTop));
      } else {
        destVisualTop = Math.max(minAchievable, Math.min(maxAchievable, startVisualTop));
        if (Math.abs(destVisualTop - startVisualTop) < 1 && Math.abs(deltaAbove) < 1) {
          return stop();
        }
      }
    }

    // A slower sibling may still be folding after this branch has opened.
    // Keep the row anchored without running its scroll path backwards.
    travel = Math.max(travel, initialProgress >= 1 ? 1 : (progress - initialProgress) / (1 - initialProgress));
    const desiredVisualTop = startVisualTop + (destVisualTop - startVisualTop) * travel;
    const liveRowContentTop =
      rowEl!.getBoundingClientRect().top - panel!.getBoundingClientRect().top + panel!.scrollTop;
    const nextScrollTop = liveRowContentTop - desiredVisualTop;
    if (Math.abs(panel!.scrollTop - nextScrollTop) >= 0.5) {
      panel!.scrollTop = nextScrollTop;
    }
    if (progress >= 1 && !treeList!.querySelector('.tree-children:is([data-state="opening"], [data-state="closing"])')) return stop();
    requestAnimationFrame(follow);
  }

  requestAnimationFrame(follow);
}
