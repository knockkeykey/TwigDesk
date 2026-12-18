import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { prefersReducedMotion } from '../../shared/motion';

type Phase = 'closed' | 'opening' | 'open' | 'closing';
const duration = 500;
// Mirrored control points give reverse playback the same acceleration.
const easing = 'cubic-bezier(0.65, 0, 0.35, 1)';

export const workspaceInset = 8;

function animatedRows(body: HTMLElement, opening: boolean) {
  const card = body.parentElement;
  const list = card?.parentElement;
  if (!card || !list?.matches('.sp-content')) return ['0fr', '1fr'];

  // A long tree can spend most of its collapse below the viewport. Animate
  // just the visible rows, then let the open grid size itself below the fold.
  const top = card.offsetTop - list.scrollTop;
  const header = card.offsetHeight - body.offsetHeight;
  const targetTop = opening ? Math.min(top, workspaceInset) : top;
  const available = list.clientHeight - header - targetTop;
  if (available > 0 && available < (body.firstElementChild?.scrollHeight ?? 0)) {
    return ['0px', `${available}px`];
  }
  return ['0fr', '1fr'];
}

export function WorkspacePanel({ open, children }: { open: boolean; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const motion = useRef<Animation | null>(null);
  const previous = useRef(open);
  const [phase, setPhase] = useState<Phase>(open ? 'open' : 'closed');

  useLayoutEffect(() => () => {
    motion.current?.cancel();
  }, []);

  useLayoutEffect(() => {
    if (previous.current === open) return;
    previous.current = open;
    const element = panel.current;
    const settle = () => {
      motion.current?.cancel();
      motion.current = null;
      setPhase(open ? 'open' : 'closed');
    };
    if (!element || prefersReducedMotion()) return settle();

    // Specify both endpoints before the first paint. A CSS transition can miss
    // the collapsed frame when React mounts the tree and opens it in one frame.
    let animation = motion.current;
    if (!animation) {
      const [folded, expanded] = animatedRows(element, open);
      animation = element.animate([
        { gridTemplateRows: folded, opacity: 0 },
        { offset: 0.25, opacity: 1 },
        { gridTemplateRows: expanded, opacity: 1 },
      ], { duration, easing, fill: 'both' });
      animation.currentTime = open ? 0 : duration;
      motion.current = animation;
    }
    // A second click reverses the same timeline from its current position.
    animation.playbackRate = open ? 1 : -1;
    animation.onfinish = () => {
      if (motion.current === animation && animation.playState === 'finished') settle();
    };
    setPhase(open ? 'opening' : 'closing');
  }, [open]);

  if (!open && phase === 'closed') return null;
  return (
    <div ref={panel} className="collapsible-panel workspace-panel" data-state={phase} aria-hidden={!open || undefined}>
      <div className="collapsible-panel-inner">{children}</div>
    </div>
  );
}
