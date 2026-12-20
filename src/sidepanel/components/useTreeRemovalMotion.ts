import { useLayoutEffect, useRef, type RefObject } from 'react';
import { MOTION_EASE_SMOOTH, triggerArrivalFlash } from '../../shared/motion';
import type { TreeTabItem, WorkspaceTreeRow } from '../../shared/tree';

type RowSnapshot = {
  element: HTMLElement;
  x: number;
  y: number;
  height: number;
  opacity: string;
  backgroundLeft: string;
  motion?: { animation: Animation; dx: number; dy: number };
};

const BATCH_ROW_THRESHOLD = 8;

function collectTabInfo(
  rows: WorkspaceTreeRow[],
  tabIds: Set<string>,
  collapsedMap: Map<number, boolean>,
  descendantsByParent: Map<number, Set<string>>
): void {
  const visit = (item: TreeTabItem, ancestors: number[]) => {
    const key = `tab:${item.node.tabId}`;
    tabIds.add(key);
    collapsedMap.set(item.node.tabId, Boolean(item.node.collapsed));
    for (const ancestorId of ancestors) {
      let set = descendantsByParent.get(ancestorId);
      if (!set) {
        set = new Set();
        descendantsByParent.set(ancestorId, set);
      }
      set.add(key);
    }
    const nextAncestors = [...ancestors, item.node.tabId];
    item.children.forEach((child) => visit(child, nextAncestors));
  };
  rows.forEach((row) => {
    if (row.kind === 'tab') visit(row.item, []);
  });
}

export function treeLayoutKey(rows: WorkspaceTreeRow[], forceExpanded: boolean, indent: number) {
  const tabKey = (item: TreeTabItem): string =>
    `${item.node.tabId}:${item.node.collapsed}[${item.children.map(tabKey).join(',')}]`;
  return `${forceExpanded}:${indent}:` +
    rows
      .map((row) => (row.kind === 'tab' ? tabKey(row.item) : `divider:${row.divider.id}`))
      .join('|');
}

// A workspace enters with a scale animation. CSS transforms and ghost coordinates
// are in local pixels, while getBoundingClientRect includes the ancestor scale.
function treeGeometry(tree: HTMLElement) {
  const bounds = tree.getBoundingClientRect();
  const scale = bounds.width && tree.offsetWidth ? bounds.width / tree.offsetWidth : 1;
  return {
    height: bounds.height / scale,
    row(element: HTMLElement) {
      const rect = element.getBoundingClientRect();
      return { x: (rect.left - bounds.left) / scale, y: (rect.top - bounds.top) / scale,
        height: rect.height / scale };
    },
  };
}

export function useTreeRemovalMotion(
  treeRef: RefObject<HTMLDivElement>,
  rows: WorkspaceTreeRow[],
  structure: string,
  indent: number,
  motionEnabled = true,
  dragLayout = ''
): void {
  const previous = useRef(new Map<string, RowSnapshot>());
  const prevTabIds = useRef(new Set<string>());
  const prevCollapsed = useRef(new Map<number, boolean>());
  const previousDragLayout = useRef('');
  const prevIndent = useRef(indent);
  const prevHeightRef = useRef<number | null>(null);
  const heightAnimRef = useRef<Animation | null>(null);
  const hasHydrated = useRef(false);
  const running = useRef(new Map<Animation, () => void>());

  useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;

    const dragChanged = dragLayout !== previousDragLayout.current;
    previousDragLayout.current = dragLayout;

    // Continue from the on-screen position when a second change interrupts a move.
    const position = (snapshot: RowSnapshot) => {
      const progress = snapshot.motion?.animation.effect?.getComputedTiming().progress ?? 1;
      return {
        x: snapshot.x + (snapshot.motion?.dx ?? 0) * (1 - progress),
        y: snapshot.y + (snapshot.motion?.dy ?? 0) * (1 - progress),
      };
    };
    const starts = new Map(
      [...previous.current].map(([key, snapshot]) => [key, position(snapshot)])
    );
    const startHeight =
      heightAnimRef.current && heightAnimRef.current.playState === 'running'
        ? tree.getBoundingClientRect().height
        : prevHeightRef.current;
    heightAnimRef.current?.cancel();
    heightAnimRef.current = null;
    for (const snapshot of previous.current.values()) snapshot.motion?.animation.cancel();

    const geometry = treeGeometry(tree);
    const nextHeight = geometry.height;
    const current = new Map<string, RowSnapshot>();
    for (const element of tree.querySelectorAll<HTMLElement>('[data-tree-motion]')) {
      if (dragLayout && element.closest('.is-lifted')) continue;
      if (element.closest('.tree-children[data-state="closing"]')) continue;
      const style = getComputedStyle(element);
      current.set(element.dataset.treeMotion!, {
        element,
        ...geometry.row(element),
        opacity: style.opacity,
        backgroundLeft: style.getPropertyValue('--row-bg-left'),
      });
    }

    const tabIds = new Set<string>();
    const collapsedMap = new Map<number, boolean>();
    const descendantsByParent = new Map<number, Set<string>>();
    collectTabInfo(rows, tabIds, collapsedMap, descendantsByParent);

    // Suppress motion on initial hydration or when explicitly muted (e.g. searching / window switch).
    if (!hasHydrated.current || !motionEnabled) {
      hasHydrated.current = true;
      previous.current = current;
      prevTabIds.current = tabIds;
      prevCollapsed.current = collapsedMap;
      prevIndent.current = indent;
      prevHeightRef.current = nextHeight;
      return;
    }

    const indentChanged = Math.abs(prevIndent.current - indent) >= 0.5;

    const removed = [...previous.current].filter(
      ([key]) => key.startsWith('tab:') && !tabIds.has(key)
    );
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canAnimate = typeof tree.animate === 'function';

    const play = (
      element: HTMLElement,
      frames: Keyframe[],
      options: KeyframeAnimationOptions,
      cleanup = () => {}
    ) => {
      const animation = element.animate(frames, options);
      tree.classList.add('is-removing');
      const finish = () => {
        cleanup();
        running.current.delete(animation);
        if (!running.current.size) {
          tree.classList.remove('is-removing');
          tree.dispatchEvent(new Event('tree-motion-end'));
        }
      };
      running.current.set(animation, finish);
      animation.onfinish = animation.oncancel = finish;
      return animation;
    };

    let hasCollapseToggle = false;
    const expandedChildKeys = new Set<string>();
    for (const [tabId, isCollapsedNow] of collapsedMap) {
      const wasCollapsed = prevCollapsed.current.get(tabId);
      if (wasCollapsed !== undefined && wasCollapsed !== isCollapsedNow) {
        hasCollapseToggle = true;
        if (wasCollapsed && !isCollapsedNow) {
          const descendants = descendantsByParent.get(tabId);
          if (descendants) {
            for (const key of descendants) expandedChildKeys.add(key);
          }
        }
      }
    }
    const hasActiveBranchMotion = Boolean(
      tree.querySelector('.tree-children:is([data-state="opening"], [data-state="closing"])')
    );

    const added: Array<[string, RowSnapshot, boolean]> = [];
    const moved: Array<[string, RowSnapshot, number, number]> = [];
    for (const [key, snapshot] of current) {
      const start = starts.get(key);
      if (!start) {
        if (key.startsWith('tab:')) {
          added.push([key, snapshot, expandedChildKeys.has(key)]);
        }
        continue;
      }
      const dx = start.x - snapshot.x;
      const dy = start.y - snapshot.y;
      if (Math.abs(dx) >= 0.5 || Math.abs(dy) >= 0.5) {
        moved.push([key, snapshot, dx, dy]);
      }
    }

    if (dragChanged && canAnimate) {
      // Only move the rows that are making room. A temporary lift is not a deletion.
      if (!reduceMotion) {
        for (const [, snapshot, dx, dy] of moved) {
          const animation = play(
            snapshot.element,
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
            { duration: 360, easing: MOTION_EASE_SMOOTH, fill: 'backwards' }
          );
          snapshot.motion = { animation, dx, dy };
        }
      }
      for (const [, snapshot] of added) {
        play(snapshot.element, [{ opacity: 0 }, { opacity: snapshot.opacity }],
          { duration: 260, easing: MOTION_EASE_SMOOTH });
      }
    } else if (removed.length && canAnimate) {
      // Exact removal contract: smooth ghost dismissal + staged FLIP for surviving rows.
      removed.forEach(([key, snapshot], index) => {
        const ghost = snapshot.element.cloneNode(true) as HTMLElement;
        ghost.removeAttribute('id');
        ghost.removeAttribute('data-tree-motion');
        ghost.querySelectorAll('[id]').forEach((element) => element.removeAttribute('id'));
        ghost.classList.add('tree-removal-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        const start = starts.get(key)!;
        Object.assign(ghost.style, {
          left: `${start.x}px`,
          top: `${start.y}px`,
          width: `calc(100% - ${snapshot.x}px)`,
          height: `${snapshot.height}px`,
          opacity: snapshot.opacity,
        });
        ghost.style.setProperty('--row-bg-left', snapshot.backgroundLeft);
        tree.prepend(ghost);
        const stagger = reduceMotion ? 0 : Math.min(index * 18, 72);
        const exitFrames: Keyframe[] = reduceMotion
          ? [
              { opacity: snapshot.opacity, transform: 'none' },
              { opacity: 0, transform: 'none' },
            ]
          : [
              { opacity: snapshot.opacity, transform: 'translateX(0)' },
              { opacity: 0, transform: 'translateX(32%)' },
            ];
        play(
          ghost,
          exitFrames,
          {
            duration: reduceMotion ? 90 : 360,
            delay: stagger,
            easing: reduceMotion ? 'ease-out' : MOTION_EASE_SMOOTH,
            fill: 'forwards',
          },
          () => ghost.remove()
        );
      });
      if (!reduceMotion && !indentChanged) {
        for (const [, snapshot, dx, dy] of moved) {
          const animation = play(
            snapshot.element,
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
            { duration: 420, delay: 110, easing: MOTION_EASE_SMOOTH, fill: 'backwards' }
          );
          snapshot.motion = { animation, dx, dy };
        }
        // Hold container height while deleted row fades out, then shrink in lockstep with surviving rows.
        if (startHeight !== null && Math.abs(startHeight - nextHeight) >= 1) {
          const hAnim = play(
            tree,
            [{ height: `${startHeight}px` }, { height: `${nextHeight}px` }],
            { duration: 420, delay: 110, easing: MOTION_EASE_SMOOTH, fill: 'backwards' },
            () => {
              if (heightAnimRef.current === hAnim) heightAnimRef.current = null;
            }
          );
          heightAnimRef.current = hAnim;
        }
      }
      // If a commit both removed and restored/added tabs (e.g. Undo/Redo swap), still highlight arrivals.
      if (added.length > 0 && added.length <= BATCH_ROW_THRESHOLD) {
        for (const [, snapshot, isFromExpand] of added) {
          if (!reduceMotion && !indentChanged) {
            play(
              snapshot.element,
              [
                { opacity: 0.01, transform: 'translateY(-5px) scale(0.98)' },
                { opacity: 1, transform: 'none' },
              ],
              { duration: 320, delay: 90, easing: MOTION_EASE_SMOOTH, fill: 'backwards' }
            );
          }
          if (!isFromExpand) {
            triggerArrivalFlash(snapshot.element);
          }
        }
      }
    } else if (canAnimate && !indentChanged) {
      // TreeChildrenPanel owns smooth height/opacity collapse & expand motion for subtrees.
      // Never fight it with conflicting per-row FLIPs, tree height animations, or batch opacity blinks.
      if (hasCollapseToggle || hasActiveBranchMotion) {
        for (const [key, snapshot] of added) {
          if (!prevTabIds.current.has(key)) {
            triggerArrivalFlash(snapshot.element);
          }
        }
      } else {
        // Non-removal structural changes: insertion/restore, reorder/reparent.
        const totalChanged = added.length + moved.length;
        if (reduceMotion) {
          // Reduced motion: skip spatial FLIP, keep arrival highlight on genuinely added/restored tabs.
          if (added.length <= BATCH_ROW_THRESHOLD) {
            for (const [, snapshot, isFromExpand] of added) {
              if (!isFromExpand) {
                triggerArrivalFlash(snapshot.element);
              }
            }
          }
        } else if (totalChanged > BATCH_ROW_THRESHOLD) {
          // Batch degradation: calm container fade instead of chaotic per-row flying.
          play(
            tree,
            [{ opacity: 0.72 }, { opacity: 1 }],
            { duration: 300, easing: MOTION_EASE_SMOOTH }
          );
        } else {
          for (const [, snapshot, dx, dy] of moved) {
            const animation = play(
              snapshot.element,
              [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }],
              { duration: 420, easing: MOTION_EASE_SMOOTH, fill: 'backwards' }
            );
            snapshot.motion = { animation, dx, dy };
          }

          // Highlight the primary moved row on reorder/reparent so the user sees which row landed where.
          if (added.length === 0 && moved.length > 0) {
            const reparented = moved.filter(([key, , dx]) => key.startsWith('tab:') && Math.abs(dx) >= 4);
            if (reparented.length > 0 && reparented.length <= 3) {
              for (const [, snapshot] of reparented) {
                triggerArrivalFlash(snapshot.element);
              }
            } else if (moved.length >= 2) {
              const tabMoves = moved.filter(([key]) => key.startsWith('tab:'));
              const positives = tabMoves.filter(([, , , dy]) => dy > 0.5);
              const negatives = tabMoves.filter(([, , , dy]) => dy < -0.5);
              // A single row jumping across siblings moves opposite to all neighbors it crossed.
              const primary =
                positives.length === 1 && negatives.length >= 1
                  ? positives[0]
                  : negatives.length === 1 && positives.length >= 1
                    ? negatives[0]
                    : null;
              if (primary) {
                triggerArrivalFlash(primary[1].element);
              }
            }
          }

          for (const [, snapshot, isFromExpand] of added) {
            play(
              snapshot.element,
              [
                {
                  opacity: 0.01,
                  transform: isFromExpand ? 'translateY(-5px)' : 'translateY(-5px) scale(0.98)',
                },
                { opacity: 1, transform: 'none' },
              ],
              { duration: isFromExpand ? 320 : 360, easing: MOTION_EASE_SMOOTH }
            );
            // Genuine new/moved-in/restored tab gets a soft single arrival flash (never on subtree expand).
            if (!isFromExpand) {
              triggerArrivalFlash(snapshot.element);
            }
          }
          if (startHeight !== null && Math.abs(startHeight - nextHeight) >= 1) {
            const hAnim = play(
              tree,
              [{ height: `${startHeight}px` }, { height: `${nextHeight}px` }],
              { duration: 420, easing: MOTION_EASE_SMOOTH },
              () => {
                if (heightAnimRef.current === hAnim) heightAnimRef.current = null;
              }
            );
            heightAnimRef.current = hAnim;
          }
        }
      }
    }

    previous.current = current;
    prevTabIds.current = tabIds;
    prevCollapsed.current = collapsedMap;
    prevIndent.current = indent;
    prevHeightRef.current = nextHeight;
  }, [structure, motionEnabled, dragLayout]);

  useLayoutEffect(() => {
    const tree = treeRef.current;
    if (!tree) return;
    const syncGeometry = () => {
      if (running.current.size) return;
      if (tree.querySelector('.tree-children:is([data-state="opening"], [data-state="closing"])')) return;
      const geometry = treeGeometry(tree);
      prevHeightRef.current = geometry.height;
      for (const [key, snapshot] of previous.current) {
        if (!snapshot.element.isConnected) {
          previous.current.delete(key);
          continue;
        }
        Object.assign(snapshot, geometry.row(snapshot.element));
      }
    };
    const observer = new ResizeObserver(syncGeometry);
    observer.observe(tree);
    tree.addEventListener('tree-motion-end', syncGeometry);
    return () => {
      observer.disconnect();
      tree.removeEventListener('tree-motion-end', syncGeometry);
      for (const [animation, cleanup] of running.current) {
        animation.cancel();
        cleanup();
      }
      previous.current.clear();
    };
  }, []);
}

export const useTreeMotion = useTreeRemovalMotion;
