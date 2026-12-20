import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { MOTION_EASE_SMOOTH, prefersReducedMotion } from '../../shared/motion';

type Phase = 'closed' | 'opening' | 'open' | 'closing';

const OPEN_DURATION = 500;
const CLOSE_DURATION = 500;
const MIN_REVERSAL_DURATION = 260;
const REDUCED_FADE_DURATION = 180;
const CONTENT_SHIFT_PX = 6;

export const workspaceInset = 8;

interface ActiveMotion {
  animation: Animation;
  contentAnimation: Animation;
  fullHeight: number;
}

function targetHeight(body: HTMLElement, inner: HTMLElement, opening: boolean): number {
  const contentHeight = inner.scrollHeight;
  const card = body.parentElement;
  const list = card?.closest<HTMLElement>('.sp-content');
  if (!card || !list) return contentHeight;

  // A long tree can spend most of its expand/collapse below the viewport.
  // Animate just the visible portion, then let height: auto own below-the-fold rows.
  const top = card.offsetTop - list.scrollTop;
  const header = card.offsetHeight - body.offsetHeight;
  const targetTop = opening ? Math.min(top, workspaceInset) : top;
  const available = list.clientHeight - header - targetTop;
  if (available > 0 && available < contentHeight) {
    return available;
  }
  return contentHeight;
}

function currentTranslateY(style: CSSStyleDeclaration): number {
  const { transform } = style;
  if (!transform || transform === 'none') return 0;
  try {
    return new DOMMatrixReadOnly(transform).m42;
  } catch {
    return 0;
  }
}

export function WorkspacePanel({ open, children }: { open: boolean; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const motion = useRef<ActiveMotion | null>(null);
  const reducedFade = useRef<Animation | null>(null);
  const previous = useRef(open);
  const [phase, setPhase] = useState<Phase>(open ? 'open' : 'closed');

  const cancelActive = () => {
    motion.current?.animation.cancel();
    motion.current?.contentAnimation.cancel();
    motion.current = null;
    reducedFade.current?.cancel();
    reducedFade.current = null;
  };

  useLayoutEffect(() => () => {
    cancelActive();
  }, []);

  // Cancel WAAPI animations only after React commits the settled DOM state
  // (or unmounts on "closed") so closing never flashes back to auto height.
  useLayoutEffect(() => {
    if (phase === 'open' || phase === 'closed') {
      cancelActive();
    }
  }, [phase]);

  useLayoutEffect(() => {
    if (previous.current === open) return;
    previous.current = open;
    const element = panel.current;
    const innerEl = inner.current;

    const settle = () => {
      if (open) cancelActive();
      setPhase(open ? 'open' : 'closed');
    };

    if (!element || !innerEl) {
      cancelActive();
      setPhase(open ? 'open' : 'closed');
      return;
    }

    if (prefersReducedMotion()) {
      cancelActive();
      setPhase(open ? 'open' : 'closed');
      if (open && typeof innerEl.animate === 'function') {
        const fade = innerEl.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: REDUCED_FADE_DURATION,
          easing: 'ease-out',
        });
        reducedFade.current = fade;
        fade.onfinish = () => {
          if (reducedFade.current === fade) reducedFade.current = null;
        };
      }
      return;
    }

    const active = motion.current;
    const baseDuration = open ? OPEN_DURATION : CLOSE_DURATION;
    let startHeight: number;
    let endHeight: number;
    let fullHeight: number;
    let startOpacity: number;
    let startShift: number;

    if (active) {
      // Reverse smoothly from the exact current geometry with the same symmetric curve.
      const innerStyle = getComputedStyle(innerEl);
      startHeight = element.getBoundingClientRect().height;
      startOpacity = Number.parseFloat(innerStyle.opacity);
      if (Number.isNaN(startOpacity)) startOpacity = open ? 0 : 1;
      startShift = currentTranslateY(innerStyle);
      fullHeight = open ? targetHeight(element, innerEl, true) : active.fullHeight;
      endHeight = open ? fullHeight : 0;
      cancelActive();
    } else {
      reducedFade.current?.cancel();
      reducedFade.current = null;
      fullHeight = targetHeight(element, innerEl, open);
      startHeight = open ? 0 : fullHeight;
      endHeight = open ? fullHeight : 0;
      startOpacity = open ? 0 : 1;
      startShift = open ? -CONTENT_SHIFT_PX : 0;
    }

    if (Math.abs(endHeight - startHeight) < 0.5) return settle();

    const fraction = active && fullHeight > 0
      ? Math.min(1, Math.abs(endHeight - startHeight) / fullHeight)
      : 1;
    const duration = active
      ? Math.max(MIN_REVERSAL_DURATION, Math.round(baseDuration * fraction))
      : baseDuration;

    // Height clips on the shell while inner transform/opacity stay GPU-composited.
    const animation = element.animate(
      [{ height: `${startHeight}px` }, { height: `${endHeight}px` }],
      { duration, easing: MOTION_EASE_SMOOTH, fill: 'both' }
    );
    const contentFrames: Keyframe[] = open
      ? [
          { opacity: startOpacity, transform: `translateY(${startShift}px)` },
          { offset: 0.65, opacity: 1 },
          { opacity: 1, transform: 'translateY(0px)' },
        ]
      : [
          { opacity: startOpacity, transform: `translateY(${startShift}px)` },
          { offset: 0.8, opacity: 0 },
          { opacity: 0, transform: `translateY(${-CONTENT_SHIFT_PX}px)` },
        ];
    const contentAnimation = innerEl.animate(contentFrames, {
      duration,
      easing: MOTION_EASE_SMOOTH,
      fill: 'both',
    });

    const record: ActiveMotion = { animation, contentAnimation, fullHeight };
    motion.current = record;
    animation.onfinish = () => {
      // Keep fill: 'both' active until React commits the settled phase / unmount.
      if (motion.current === record && animation.playState === 'finished') {
        setPhase(open ? 'open' : 'closed');
      }
    };
    setPhase(open ? 'opening' : 'closing');
  }, [open]);

  if (!open && phase === 'closed') return null;
  return (
    <div ref={panel} className="collapsible-panel workspace-panel" data-state={phase} aria-hidden={!open || undefined}>
      <div ref={inner} className="collapsible-panel-inner">{children}</div>
    </div>
  );
}
