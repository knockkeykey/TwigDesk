import { useEffect, useRef } from 'react';
import { cursorMove, cursorSvg } from './cursor/index.js';
import type { PanelSide } from '../shared/panelPlacement';

export default function SideDiagram({ side, animate }: { side: PanelSide; animate: boolean }) {
  const stripe = useRef<SVGGElement>(null),
    paper = useRef<SVGGElement>(null),
    pointer = useRef<SVGGElement>(null);
  useEffect(() => {
    const panel = stripe.current!,
      lines = paper.current!,
      arrow = pointer.current!;
    const end = side === 'left' ? 0 : 83,
      start = 83 - end;
    const move = cursorMove({
      from: { x: 61 + start, y: 48 },
      to: { x: 61 + end, y: 44 },
      viewport: { width: 198, height: 70 },
      size: 29,
      start: 0.24,
      duration: 0.56,
      arc: 0.2,
    });
    const begin = performance.now();
    const motion = animate && !matchMedia('(prefers-reduced-motion:reduce)').matches;
    let id = 0;
    function frame(now: number) {
      const t = motion ? (now - begin) / 1000 : 2;
      const u = Math.max(0, Math.min(1, (t - 0.97) / 0.54));
      const x = start + (end - start) * u * u * (3 - 2 * u);
      panel.setAttribute('transform', 'translate(' + x + ' 0)');
      lines.setAttribute('transform', 'translate(' + 36 * (1 - x / 83) + ' 0)');
      arrow.style.opacity = String(Math.max(0, Math.min(1, (t - 0.17) / 0.2, (1.86 - t) / 0.27)));
      const svg = cursorSvg({ ...move(t), clickSec: 0.97, tSec: t });
      arrow.setAttribute('transform', svg.transform);
      if (t < 1.86) id = requestAnimationFrame(frame);
    }
    frame(begin);
    return () => cancelAnimationFrame(id);
  }, [side, animate]);
  const icon = cursorSvg({ x: 0, y: 0, size: 29 });
  return (
    <div className="guide-diagram" aria-hidden="true">
      <svg viewBox="0 0 198 70">
        <rect x="38" y="5" width="122" height="60" rx="7" fill="white" stroke="#bfb3a7" strokeWidth="1.5" />
        <path d="M38 19H160" stroke="#d8d0c6" />
        <path d="M46 12h1m5 0h1m5 0h1" stroke="#c3b7ab" strokeLinecap="round" strokeWidth="3" />
        <g ref={paper} stroke="#d2cfca" strokeLinecap="round" strokeWidth="3">
          <path d="M48 31h40M48 40h62M48 49h55" />
        </g>
        <g ref={stripe}>
          <rect x="42" y="23" width="31" height="38" rx="4" fill="#ffd7b2" />
          <rect x="46" y="28" width="23" height="6" rx="2" fill="#ee790b" />
          <path d="M48 40h16m-16 6h12m-12 6h16" stroke="#c86000" strokeWidth="2.4" strokeLinecap="round" />
        </g>
        <g ref={pointer} opacity="0">
          <path {...icon.outer} />
          <path {...icon.inner} />
        </g>
      </svg>
    </div>
  );
}
