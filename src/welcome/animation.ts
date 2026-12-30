import { tr } from '../shared/i18n';
import { cursorMove, cursorSvg, dragSwing, evalClickScale } from './cursor/index.js';

const $ = (s: string) => document.querySelector<HTMLElement>(s)!;
const stage = $('.stage'),
  sheet = $('.sheet'),
  project = $('.project'),
  contents = $('#contents');
const folder = $('#virtual'),
  branch = $('#links'),
  caret = $('#section span'),
  bar = $('#section');
const notes = [...document.querySelectorAll<HTMLElement>('.note')],
  arrows = notes.map((n) => n.querySelector('svg')!);
const pointer = $('.pointer g'),
  reduced = matchMedia('(prefers-reduced-motion:reduce)');
const source = $('.children .row:last-child');
const moving = source.cloneNode(true) as HTMLElement;
moving.classList.add('moving');
moving.setAttribute('aria-hidden', 'true');
stage.append(moving);
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const rise = (t: number, start: number, dur: number) => {
  const v = clamp((t - start) / dur);
  return v * v * (3 - 2 * v);
};
const px = (n: number) => n + 'px';
// Click times in seconds. Keep the cursor and each control on one timeline.
const down = [0.98, 2.6, 2.8, 6.96];
const lastTime = 8;
let raf = 0,
  active = false,
  elapsed = 0,
  clock = 0,
  render: (t: number) => void;
function setExpanded(button: HTMLElement, open: boolean) {
  button.setAttribute('aria-expanded', String(open));
  document.getElementById(button.getAttribute('aria-controls')!)!.setAttribute('aria-hidden', String(!open));
}
function clear() {
  for (const el of [
    sheet,
    project,
    contents,
    bar,
    folder,
    branch,
    source,
    moving,
    project.querySelector('svg')!,
    folder.querySelector('svg')!,
    ...arrows,
    ...notes,
  ])
    el.removeAttribute('style');
  bar.classList.remove('edit');
  folder.classList.remove('receiving');
  stage.classList.remove('playing', 'closed');
  caret.textContent = tr('页面设计');
  setExpanded(project, true);
  setExpanded(folder, true);
}
function createTimeline() {
  stage.classList.add('playing');
  const box = stage.getBoundingClientRect();
  const bounds = (el: HTMLElement) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return {
      x: left - box.left,
      y: top - box.top,
      w: width,
      h: height,
      cx: left - box.left + width / 2,
      cy: top - box.top + height / 2,
    };
  };
  const w = bounds(project),
    v = bounds(folder),
    d = bounds(bar),
    body = bounds(contents);
  // Reserve a temporary row above the first divider until it lands inside the folder.
  const slot = bounds($('.group .row')).h;
  const size = box.width < 350 ? 46 : 54;
  const viewport = { width: box.width, height: box.height };
  const point = (x: number, y: number) => ({ x, y });
  const start = point(-72, w.cy + 140);
  const workspace = point(w.x + 23, w.cy);
  const divider = point(d.cx + 24, d.cy + slot + 2);
  const aside = point(d.cx + 72, divider.y + 9);
  const chipW = Math.min(227, w.w * 0.72);
  const pickup = point(w.x + chipW - 30, body.y + slot / 2 + 3);
  const drop = point(w.x + w.w - 62, v.cy + slot);
  const unfold = point(v.x + 22, v.cy);
  const leave = point(-72, v.cy + 122);
  type Point = ReturnType<typeof point>;
  const move = (from: Point, to: Point, start: number, options: Partial<Parameters<typeof cursorMove>[0]> = {}) =>
    cursorMove({ from, to, start, viewport, size, ...options });
  const paths: [number, ReturnType<typeof cursorMove>][] = [
    [0.36, move(start, workspace, 0.36, { arc: -0.13 })],
    [1.92, move(workspace, divider, 1.92, { arc: -0.18 })],
    [3.0, move(divider, aside, 3.0, { duration: 0.42, arc: 0.12, maxTiltDeg: 10 })],
    [4.22, move(aside, pickup, 4.22, { arc: 0.22 })],
    [6.25, move(drop, unfold, 6.25, { arc: 0.14 })],
    [7.55, move(unfold, leave, 7.55, { curve: 'exit', arc: -0.2 })],
  ];
  const reversePaths = [...paths].reverse();
  const reverseClicks = [...down].reverse();
  const grab = 4.97;
  const pin = { x: pickup.x - w.x - chipW / 2, y: 0 };
  const drag = dragSwing({
    from: pickup,
    to: drop,
    pin,
    at: grab,
    duration: 0.98,
    arc: -0.19,
    swing: 0.1,
    settle: 0.04,
    tilt: 23,
  });
  const baseH = box.height - branch.getBoundingClientRect().height;
  const closedH = box.height - body.h;
  const linksH = box.height - baseH;

  moving.style.width = px(chipW);
  moving.style.height = px(slot);

  project.style.transformOrigin = '23px 50%';
  folder.style.transformOrigin = '22px 50%';
  bar.style.transformOrigin = 'calc(50% + 24px) 50%';

  const tree = $('.tree');
  const projectArrow = project.querySelector('svg')!;
  const folderArrow = folder.querySelector('svg')!;
  let kind = '';
  const sectionTitle = tr('页面设计');
  const dividerLabel = tr('分隔线');
  const label = Array.from(sectionTitle);
  return (t: number) => {
    const opened = rise(t, down[0], 0.48);
    const placed = rise(t, drag.end, 0.34);
    const expanded = rise(t, down[3], 0.42);
    const extra = slot * (1 - placed);
    const showRow = rise(t, 1.11, 0.25);
    const edit = t >= down[2] && t < 4.04;
    const typed = label.slice(0, Math.floor(clamp((t - 3.07) / 0.69) * label.length)).join('');
    const title = t < down[2] ? dividerLabel : typed;
    if (caret.textContent !== title) caret.textContent = title;
    bar.classList.toggle('edit', edit);
    const press = (at: number) => 1 - (1 - evalClickScale(t - at)) * 0.2;
    project.style.transform = 'scale(' + press(down[0]) + ')';
    folder.style.transform = 'scale(' + press(down[3]) + ')';
    bar.style.transform = 'scale(' + press(down[1]) * press(down[2]) + ')';
    projectArrow.style.transform = 'rotate(' + -90 * (1 - opened) + 'deg)';
    folderArrow.style.transform = 'rotate(' + -90 * (1 - expanded) + 'deg)';
    sheet.style.height = px(closedH + (baseH + extra - closedH) * opened + expanded * linksH);
    contents.style.clipPath = opened === 1 ? 'none' : 'inset(0 0 ' + px((1 - opened) * body.h) + ' 0)';
    contents.style.opacity = String(showRow);
    contents.style.pointerEvents = opened === 1 ? 'auto' : 'none';
    contents.style.transform = 'translateY(' + px(extra) + ')';
    branch.style.clipPath = 'inset(0 0 ' + 100 * (1 - expanded) + '% 0)';
    branch.style.opacity = String(expanded);
    tree.style.background =
      expanded > 0 ? 'linear-gradient(#f3faf6 0 ' + px(v.h + expanded * linksH) + ', transparent 0)' : 'none';
    source.style.opacity = String(rise(t, down[3] + 0.16, 0.28));
    folder.classList.toggle('receiving', t > 5.48 && t < 6.13);
    const focus = [rise(t, 0.28, 0.36), rise(t, 1.88, 0.42), rise(t, 4.18, 0.46)];
    const shifts = [0, extra, extra];
    for (let j = 0; j < 3; j++) {
      const a = arrows[j];
      const strength = focus[j];
      notes[j].style.opacity = String(0.68 + 0.32 * strength);
      a.style.opacity = String(strength);
      a.style.transform = 'translateY(' + px(shifts[j]) + ')';
      a.querySelector('path')!.style.strokeDashoffset = String(160 * (1 - strength));
    }
    const dragged = drag.sample(t);
    const grabNow = t >= grab && !dragged.released;
    const lift = rise(t, grab - 0.04, 0.15);
    const fade = rise(t, drag.end, 0.14);
    const center = dragged.body;
    moving.style.setProperty('--lift', String(lift));
    moving.style.opacity = String(showRow * (1 - fade));
    moving.style.transform =
      'translate3d(' +
      px(center.x - chipW / 2) +
      ',' +
      px(center.y - slot / 2 - slot * placed) +
      ',0) rotate(' +
      center.angle +
      'rad) scale(' +
      (1 - fade * 0.12) +
      ')';
    const pose = t >= grab && t < 6.25 ? dragged : (reversePaths.find(([at]) => at <= t) || paths[0])[1](t);
    const currentKind = grabNow ? 'grab' : 'arrow';
    const clickSec = reverseClicks.find((at) => t >= at);
    const svg = cursorSvg({ ...pose, size, tSec: t, clickSec, kind: currentKind });
    if (kind !== currentKind) {
      kind = currentKind;
      for (const [i, path] of [svg.outer, svg.inner].entries()) {
        pointer.children[i].setAttribute('d', path.d);
        pointer.children[i].setAttribute('fill', path.fill);
      }
    }
    pointer.setAttribute('transform', svg.transform);
    pointer.style.opacity = String(rise(t, 0.36, 0.085) * (1 - rise(t, 7.76, 0.15)));
  };
}
function stop() {
  cancelAnimationFrame(raf);
  if (!active) return;
  active = false;
  clear();
  $('.tree').style.removeProperty('background');
  arrows.forEach((a) => a.querySelector('path')!.style.removeProperty('stroke-dashoffset'));
}
function tick(now: number) {
  if (!active || document.hidden) return;
  elapsed = (now - clock) / 1000;
  if (elapsed >= lastTime) {
    stop();
    return;
  }
  render(elapsed);
  raf = requestAnimationFrame(tick);
}
export function play() {
  stop();
  clear();
  if (reduced.matches) return;
  active = true;
  elapsed = 0;
  render = createTimeline();
  render(0);
  clock = performance.now();
  raf = requestAnimationFrame(tick);
}
$('#again').onclick = play;
folder.onclick = () => {
  const opening = active && elapsed < down[3];
  stop();
  setExpanded(folder, opening || folder.getAttribute('aria-expanded') !== 'true');
};
project.onclick = () => {
  const opening = active && elapsed < down[0];
  stop();
  if (opening) return;
  const closed = stage.classList.toggle('closed');
  setExpanded(project, !closed);
};
document.addEventListener('visibilitychange', () => {
  cancelAnimationFrame(raf);
  if (active && !document.hidden) {
    clock = performance.now() - elapsed * 1000;
    raf = requestAnimationFrame(tick);
  }
});
window.addEventListener('resize', () => {
  if (active) {
    clear();
    render = createTimeline();
    render(elapsed);
  }
});
reduced.addEventListener('change', stop);
