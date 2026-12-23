import { tr } from '../../shared/i18n';
import { trackUiEvent } from '../../shared/analytics';
import React, { useId, useLayoutEffect, useState, type RefObject } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { sendMessage } from '../../shared/runtime';
import type { RecentVisit } from '../recentVisits';
import './visitTrail.css';

interface Props {
  contentRef: RefObject<HTMLElement>;
  visits: RecentVisit[];
  onReveal: (visit: RecentVisit) => Promise<void>;
}

interface Geometry {
  x: number;
  right: number;
  height: number;
  centers: (number | null)[];
}

// Measure only the three anchors. The SVG is a sibling of the scrollport, so
// its own updates cannot affect scroll height or feed back into the observer.
function useGeometry(contentRef: Props['contentRef'], visits: RecentVisit[]) {
  const [geometry, setGeometry] = useState<Geometry | null>(null);

  useLayoutEffect(() => {
    const content = contentRef.current;
    if (!content) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const top = content.getBoundingClientRect().top;
      const height = content.clientHeight;
      // clientWidth excludes the scrollbar. In the 6px gutter, inset the
      // marker by 1px so the entire hit target stays clear of the scrollbar.
      const right = content.clientWidth;
      const x = right - Math.max(7, parseFloat(getComputedStyle(content).paddingRight));
      let moving = false;
      const centers = visits.map(({ anchor }) => {
        const row = content.querySelector(anchor);
        // Reordering cards animates their transform without resizing them.
        const card = row?.closest('[data-flip-key]');
        if (card?.getAnimations().some(a => a.playState === 'running' &&
          !(a instanceof CSSTransition) && a.effect?.getTiming().iterations !== Infinity)) moving = true;
        const bounds = row?.getBoundingClientRect();
        return bounds?.height ? Math.round(bounds.top + bounds.height / 2 - top) : null;
      });
      if (moving) schedule();
      setGeometry(old => old && x === old.x && right === old.right && height === old.height && centers.length === old.centers.length &&
        centers.every((y, i) => y === old.centers[i]) ? old : { x, right, height, centers });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule);
    resize.observe(content);
    for (const card of content.children) resize.observe(card);
    const changes = new MutationObserver(schedule);
    changes.observe(content, { childList: true, subtree: true });
    content.addEventListener('scroll', schedule);
    content.addEventListener('tree-motion-end', schedule, true);
    measure();
    return () => {
      resize.disconnect();
      changes.disconnect();
      content.removeEventListener('scroll', schedule);
      content.removeEventListener('tree-motion-end', schedule, true);
      cancelAnimationFrame(frame);
    };
  }, [contentRef, visits]);

  return geometry;
}

function edge(y: number, height: number) {
  return y < 8 ? -1 : y > height - 8 ? 1 : 0;
}

// When the oldest visit sits between the current and previous rows, the first
// link must pass outside it. Otherwise keep the second link on the outside.
function outerRank([current, previous, older]: Geometry['centers']) {
  if (current == null || previous == null || older == null) return 2;
  return older > Math.min(current, previous) && older < Math.max(current, previous) ? 1 : 2;
}

function segment({ x, right, height, centers }: Geometry, rank: number) {
  const from = centers[rank - 1], to = centers[rank];
  if (from == null || to == null || from === to) return null;
  const startEdge = edge(from, height), endEdge = edge(to, height);
  if (startEdge && startEdge === endEdge) return null;
  // Leave room for the current dot and its halo even in the narrow gutter.
  const gutter = right - x;
  const lane = x + (rank === outerRank(centers) ? Math.max(6, gutter * 0.79) : gutter * 0.35);
  const radius = Math.min(5, lane - x, Math.abs(to - from) / 2);
  const bend = Math.sign(to - from) * radius;
  const start = startEdge
    ? `M${lane} ${startEdge < 0 ? 0 : height}`
    : `M${x} ${from} H${lane - radius} Q${lane} ${from} ${lane} ${from + bend}`;
  const end = endEdge
    ? `V${endEdge < 0 ? 0 : height}`
    : `V${to - bend} Q${lane} ${to} ${lane - radius} ${to} H${x}`;
  return { rank, path: start + ' ' + end };
}

export function VisitTrail({ contentRef, visits, onReveal }: Props) {
  const geo = useGeometry(contentRef, visits);
  const prefix = useId();
  const [hot, setHot] = useState<number | null>(null);
  if (!geo || geo.centers.length !== visits.length) return null;
  const { x, height, centers } = geo;
  const signature = visits.map(v => v.tab.tabId).join('-');
  const segments = [2, 1].map(rank => segment(geo, rank)).filter(s => s !== null);
  const arrows = { '-1': 0, '1': 0 };
  const describe = (v: RecentVisit) => `${v.label} · ${v.tab.title || v.tab.url || tr("新标签页")}`;

  return (
    <div className="visit-trail" onWheel={e => {
      if (contentRef.current) contentRef.current.scrollTop += e.deltaY;
    }}>
      <svg width="100%" height="100%" aria-hidden="true">
        <defs>
          <linearGradient id={prefix + '-edge'} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="white" stopOpacity="0" />
            <stop offset="0.055" stopColor="white" />
            <stop offset="0.945" stopColor="white" />
            <stop offset="1" stopColor="white" stopOpacity="0" />
          </linearGradient>
          <mask id={prefix + '-fade'} maskUnits="userSpaceOnUse" x="0" y="0" width="100%" height="100%">
            <rect width="100%" height="100%" fill={`url(#${prefix}-edge)`} />
          </mask>
          {segments.map(({ path, rank }) => (
            <mask id={prefix + '-' + rank} key={signature + ':' + rank} maskUnits="userSpaceOnUse"
              x="0" y="0" width="100%" height="100%">
              <path d={path} fill="none" stroke="white" strokeWidth="6" pathLength="1"
                className="visit-reveal" data-rank={rank} />
            </mask>
          ))}
        </defs>
        <g mask={`url(#${prefix}-fade)`}>
          {segments.map(({ path, rank }) => (
            <path key={rank} d={path} mask={`url(#${prefix}-${rank})`} data-rank={rank}
              className={`visit-link${hot === rank || hot === rank - 1 ? ' is-hot' : ''}`} />
          ))}
        </g>
      </svg>
      {visits.map((visit, rank) => {
        const y = centers[rank];
        if (y === null || visits.findIndex(v => v.anchor === visit.anchor) !== rank) return null;
        const group = visits.filter(v => v.anchor === visit.anchor);
        const side = edge(y, height);
        const offset = side ? 14 + arrows[side]++ * 23 : 0;
        const top = side ? (side < 0 ? offset : height - offset) : y;
        const hidden = group.find(item => item.folded);
        const reveal = !!side || !!hidden;
        const tipOffset = Math.min(height / 2, 6 + 10 * group.length);
        return (
          <button key={visit.tab.tabId} className={side ? 'visit-arrow' : 'visit-point'}
            data-rank={rank} data-visit-id={visit.tab.tabId}
            style={{ top, left: x }}
            aria-label={(reveal ? tr("定位") : tr("切换到")) + group.map(describe).join('，')}
            onMouseEnter={() => setHot(rank)} onMouseLeave={() => setHot(null)}
            onFocus={() => setHot(rank)} onBlur={() => setHot(null)}
            onClick={() => {
              setHot(null);
              trackUiEvent('visit_trail_clicked', { reveal });
              if (reveal) void onReveal(hidden ?? visit);
              else void sendMessage({ type: 'ACTIVATE_TAB', tabId: visit.tab.tabId });
            }}>
            {side ? (side < 0 ? <ArrowUp size={13} /> : <ArrowDown size={13} />) : <span className="visit-dot" />}
            {hot === rank && (
              <span className="visit-tip" aria-hidden="true"
                style={{ top: 9 + Math.max(tipOffset, Math.min(height - tipOffset, top)) - top }}>
                {group.map(v => <span key={v.tab.tabId}>{describe(v)}</span>)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
