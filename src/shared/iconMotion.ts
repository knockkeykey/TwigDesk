import { useLayoutEffect, useRef, type FocusEvent, type PointerEvent } from 'react';
import { prefersReducedMotion } from './motion';
import { motionEasing } from './motionCurves';
import type { Settings } from './types';

export const iconDurations = {
  search: 760, undo: 800, redo: 800, collapse: 740, expand: 740, playing: 820,
  muted: 760, locate: 800, recent: 720, add: 780, progress: 820, feedback: 760,
  settings: 860, general: 860, appearance: 900, tags: 850, organize: 840,
  ai: 880, backup: 760, quests: 880, logs: 860,
  child: 780, sibling: 760, parent: 800, replace: 880, link: 780, pencil: 880, restore: 840, emoji: 820,
  favicon: 780, globe: 840, branch: 720, smile: 780, copy: 800, more: 840, close: 720,
};
export type IconName = keyof typeof iconDurations;
type MotionIcon = SVGSVGElement | HTMLImageElement;
type Config = Pick<Settings, 'motionCurves' | 'iconHoverEnabled'>;
const motionId = 'twigdesk-icon';
const returnId = 'twigdesk-icon-return';

// Only interrupt our tracks. Audio status, task progress and long-press rings
// have independent animations that must keep their own time.
function tracks(icon: MotionIcon) {
  return icon.getAnimations({ subtree: true }).filter(a => a.id === motionId || a.id === returnId);
}

function currentFrame(target: Element) {
  const style = getComputedStyle(target);
  return { transform: style.transform, opacity: style.opacity };
}

function settle(icon: MotionIcon, immediate = false) {
  for (const animation of tracks(icon)) {
    if (animation.id === returnId && !immediate) continue;
    const target = (animation.effect as KeyframeEffect).target!;
    const from = currentFrame(target);
    animation.cancel();
    if (!immediate) target.animate([from, currentFrame(target)], {
      id: returnId, duration: 150, easing: 'cubic-bezier(.2,0,.2,1)',
    });
  }
}

export function playIcon(icon: MotionIcon, easing: string) {
  const name = icon instanceof HTMLImageElement ? 'favicon' : icon.dataset.hoverIcon as IconName;
  if (!Object.hasOwn(iconDurations, name) || prefersReducedMotion()) return [];
  const interrupted = new Map<Element, Keyframe>();
  for (const animation of tracks(icon)) {
    const target = (animation.effect as KeyframeEffect).target!;
    interrupted.set(target, currentFrame(target));
    animation.cancel();
  }
  const animations: Animation[] = [];
  // All parts share a timeline so the curve marker also follows staggered gestures.
  const parts = Array.from(icon.children);
  function move(target: Element, frames: [number, string, number?][]) {
    if (!target) return;
    const rest = { transform: 'none', opacity: 1 };
    animations.push(target.animate([
      { offset: 0, ...(interrupted.get(target) ?? rest) },
      ...frames.map(([offset, transform, opacity = 1]) => ({ offset, transform, opacity })),
      { offset: 1, ...rest },
    ], { id: motionId, duration: iconDurations[name], easing }));
  }
  function pulse(part: Element, delay: number, shrink: string, peak: string) {
    move(part, [[.12 + delay, shrink, .25], [.46 + delay, peak], [.75 + delay, 'none']]);
  }
  switch (name) {
    case 'child':
      move(icon, [[.2, 'translate(-.6px,-1px)'], [.44, 'translate(-.6px,1px)'],
        [.68, 'translate(1.7px,1px)'], [.86, 'translate(-.2px,0)']]);
      break;
    case 'sibling':
      move(parts[1], [[.29, 'translateY(-4px)'], [.65, 'translateY(2px)']]);
      break;
    case 'parent':
      move(parts[0], [[.18, 'translateY(3px) scale(.82,.7)'], [.54, 'translateY(-3px) scale(1,1.08)'],
        [.8, 'translateY(.5px)']]);
      break;
    case 'replace':
      // The four corners form a single destination. The arrow leads the solid tile.
      parts.slice(0, 4).forEach(p => move(p, [[.36, 'translate(-2px,2px)', .35], [.7, 'none']]));
      parts.slice(4, 6).forEach(p => move(p, [[.25, 'translateY(-1px)'], [.5, 'translateY(2px)']]));
      move(parts[6], [[.3, 'translate(4px,-4px) scale(.8)'], [.66, 'translate(-.6px,.6px) scale(1.05)']]);
      break;
    case 'link':
      move(parts[0], [[.25, 'translateX(-1px)'], [.54, 'translateX(3px)'], [.8, 'translateX(-.4px)']]);
      move(parts[1], [[.25, 'translateX(1px)'], [.54, 'translateX(-3px)'], [.8, 'translateX(.4px)']]);
      move(parts[2], [[.25, 'scaleX(.12)', .2], [.62, 'scaleX(1.1)']]);
      break;
    case 'pencil':
      move(icon, [[.18, 'translate(-1.6px,-.8px) rotate(-9deg)'], [.36, 'translate(-.7px,.6px)'],
        [.51, 'translateY(-.9px) rotate(-6deg)'], [.69, 'translate(1.6px,.6px)'], [.84, 'translate(1px,-.6px)']]);
      break;
    case 'restore':
      move(icon, [[.18, 'rotate(14deg)'], [.6, 'rotate(-68deg)'], [.85, 'rotate(5deg)']]);
      break;
    case 'emoji':
      move(parts[1], [[.5, 'translateY(.5px) scale(1.16)']]);
      parts.slice(4).forEach(p => pulse(p, .1, 'scale(.16)', 'scale(1.3)'));
      break;
    case 'favicon':
      // Keep site artwork and its contrast filter intact. Move only the image.
      move(icon, [
        [.16, 'translateY(.5px) scale(.94)'],
        [.42, 'translateY(-1.8px) rotate(-8deg) scale(1.09)'],
        [.7, 'translateY(.25px) rotate(3deg) scale(.99)'],
      ]);
      break;
    case 'globe':
      move(parts[1], [[.25, 'scaleX(.12)'], [.55, 'scaleX(1.55)'], [.8, 'scaleX(.8)']]);
      break;
    case 'branch':
      // The parent owns the real expanded/collapsed rotation.
      move(icon, [[.2, 'translateX(-.6px)'], [.52, 'translateX(1.8px)'], [.8, 'translateX(-.3px)']]);
      break;
    case 'smile':
      move(parts[3], [[.2, 'scaleY(1)'], [.36, 'scaleY(.2) scaleX(1.7)'], [.5, 'scaleY(1)']]);
      move(parts[1], [[.48, 'translateY(.6px) scale(1.18)']]);
      break;
    case 'copy':
      move(parts[0], [[.3, 'translate(-4px,-4px)'], [.64, 'translate(.7px,.7px)']]);
      break;
    case 'more':
      [2, 0, 1].forEach((i, j) => {
        const t = j * .16;
        move(parts[i], [[.06 + t, 'none'], [.23 + t, 'translateY(-3px)'], [.48 + t, 'none']]);
      });
      break;
    case 'close':
      move(icon, [[.35, 'rotate(-15deg) scale(.86)'], [.67, 'rotate(6deg) scale(1.06)']]);
      break;
    case 'search':
      move(parts[0], [[.32, 'scale(.64)'], [.68, 'scale(1.08)']]);
      break;
    case 'undo':
    case 'redo': {
      const dir = name === 'undo' ? 1 : -1;
      move(icon, [[.22, 'rotate(' + dir * 12 + 'deg)'], [.56, 'translateX(' + dir * -1 + 'px) rotate(' + dir * -9 + 'deg)'], [.84, 'rotate(' + dir * 3 + 'deg)']]);
      break;
    }
    case 'collapse':
    case 'expand': {
      const dir = name === 'collapse' ? -1 : 1;
      parts.forEach((p, i) => {
        const dy = dir * (i ? -1 : 1);
        move(p, [[.2, 'translateY(' + -dy + 'px)'], [.58, 'translateY(' + dy * 1.8 + 'px)']]);
      });
      break;
    }
    case 'playing':
    case 'muted':
      parts.slice(1).forEach((p, i) => pulse(p, i * .19,
        name === 'muted' ? 'scale(.05)' : 'translateX(-2px) scale(.5)', 'scale(1.08)'));
      break;
    case 'locate':
      ['3px,0', '-3px,0', '0,3px', '0,-3px'].forEach((xy, i) =>
        move(parts[i], [[.44, 'translate(' + xy + ')'], [.74, 'translate(0,0)']]));
      move(parts[5], [[.32, 'scale(.5)'], [.6, 'scale(1.35)']]);
      break;
    case 'recent':
      move(icon, [[.18, 'translateX(1px)'], [.52, 'translateX(-2.4px)'], [.8, 'translateX(.4px)']]);
      break;
    case 'add':
      pulse(parts[0], 0, 'scaleX(.1)', 'scaleX(1.25)');
      pulse(parts[1], .17, 'scaleY(.1)', 'scaleY(1.25)');
      break;
    case 'progress':
      move(icon, [[.28, 'scale(.82)'], [.62, 'scale(1.1)']]);
      break;
    case 'feedback':
      parts.slice(1).forEach(p => pulse(p, .09, 'scale(.12)', 'scale(1.35)'));
      break;
    case 'settings':
      move(parts[0], [[.48, 'rotate(60deg)'], [.85, 'rotate(-4deg)']]);
      break;
    case 'general':
      // Extend and shorten the two rails around each moving handle.
      [-5, 6, -4].forEach((dx, i) => {
        const rail = parts[2 * i] as SVGLineElement;
        const other = parts[2 * i + 1] as SVGLineElement;
        const offset = .32 + .14 * i;
        move(rail, [[offset, 'scaleX(' + (1 - dx / rail.getTotalLength()) + ')']]);
        move(other, [[offset, 'scaleX(' + (1 + dx / other.getTotalLength()) + ')']]);
        move(parts[6 + i], [[offset, 'translateX(' + dx + 'px)']]);
      });
      break;
    case 'appearance':
      [3, 2, 0, 1].forEach((i, j) => pulse(parts[i], .08 * j, 'scale(.5)', 'scale(1.65)'));
      break;
    case 'tags':
      move(parts[0], [[.3, 'rotate(-14deg)'], [.65, 'rotate(8deg)'], [.87, 'rotate(-3deg)']]);
      break;
    case 'organize':
      parts.slice(1).forEach((p, i) => pulse(p, i * .12, 'scaleY(.1)', 'scaleY(1.24)'));
      break;
    case 'ai':
      move(parts[0], [[.34, 'scale(.7) rotate(-15deg)'], [.63, 'scale(1.04) rotate(4deg)']]);
      parts.slice(1).forEach((p, i) => pulse(p, i < 2 ? 0 : .24, 'scale(.2)', 'scale(1.42)'));
      break;
    case 'backup':
      parts.slice(2).forEach((p, i) => pulse(p, .2 * i, 'scale(.4)', 'scale(1.65)'));
      break;
    case 'quests':
      move(parts[2], [[.18, 'rotate(18deg) scale(.7)'], [.55, 'rotate(-12deg) scale(1.12)']]);
      move(parts[3], [[.3, 'rotate(-18deg) scale(.7)'], [.68, 'rotate(12deg) scale(1.12)']]);
      break;
    case 'logs':
      parts.slice(2).forEach((p, i) => move(p, [[.15, 'scaleX(.01)', 0],
        [.18 + i * .16, 'scaleX(.01)', 0], [.48 + i * .16, 'scaleX(1)']]));
      break;
  }
  return animations;
}

function iconAt(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const control = target.closest('button, .sp-search-bar, .tab-row, .tab-title-editor');
  if (!control || control.matches('.tab-title-editor')) return null;
  if (control.matches('.tab-row')) {
    return control.querySelector<MotionIcon>(':scope > img.tab-favicon, :scope > .tab-favicon-fallback > svg[data-hover-icon]');
  }
  return control.querySelector<MotionIcon>(
    ':scope > svg[data-hover-icon], :scope > .disclosure-chevron > svg[data-hover-icon], :scope.tab-emoji > img.tag-emoji-img'
  );
}

export function useIconHover(settings?: Config | null, onPlay?: (icon: SVGSVGElement, animations: Animation[]) => void) {
  const enabled = settings?.iconHoverEnabled !== false;
  const current = useRef<MotionIcon | null>(null);
  const pointerTarget = useRef<EventTarget | null>(null);
  const easing = motionEasing(settings?.motionCurves, 'iconHover');
  useLayoutEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    function stop() {
      if (current.current) settle(current.current, true);
      current.current = null;
    }
    preference.addEventListener('change', stop);
    return () => {
      preference.removeEventListener('change', stop);
      stop();
    };
  }, [enabled]);

  function enter(icon?: MotionIcon | null) {
    if (!enabled || !icon || icon.parentElement?.matches(':disabled,[data-hold="pressing"],[aria-hidden="true"]')) return;
    if (current.current && current.current !== icon) settle(current.current);
    current.current = icon;
    const animations = playIcon(icon, easing);
    if (animations.length && icon instanceof SVGSVGElement) onPlay?.(icon, animations);
  }
  function leave(icon?: MotionIcon | null) {
    if (icon && current.current === icon) settle(icon);
  }
  return {
    onPointerOver(e: PointerEvent) {
      const icon = iconAt(e.target);
      if (!e.buttons && e.pointerType !== 'touch' && icon !== iconAt(e.relatedTarget)) enter(icon);
    },
    onPointerOut(e: PointerEvent) {
      const icon = iconAt(e.target);
      if (icon !== iconAt(e.relatedTarget)) leave(icon);
    },
    onPointerDownCapture(e: PointerEvent) {
      pointerTarget.current = e.target;
      queueMicrotask(() => { pointerTarget.current = null; });
      const icon = iconAt(e.target);
      if (icon?.parentElement?.hasAttribute('data-hold') || icon?.closest('.tab-row')) settle(icon, true);
    },
    onFocus(e: FocusEvent) {
      if (!pointerTarget.current && e.target.matches(':focus-visible') && !e.target.matches(':active')) enter(iconAt(e.target));
    },
    onBlur(e: FocusEvent) { leave(iconAt(e.target)); },
  };
}
