import { useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { ChevronRight, FileText, Folder, ListChecks, Notebook, RotateCcw, X } from 'lucide-react';
import { IconSamples } from './IconSamples';
import { playIcon } from '../shared/iconMotion';
import { tr } from '../shared/i18n';
import {
  animateTreeChildren, animateWorkspaceContent, prefersReducedMotion, tabRemovalMotion,
  treeMotionDuration, WORKSPACE_DURATION,
} from '../shared/motion';
import { curvePoints, sampleCurve, type MotionAction, type CurvePreset } from '../shared/motionCurves';

type PlotProps = { action: MotionAction; preset: CurvePreset; speedGraph: boolean };
type Marker = RefObject<SVGCircleElement>;
type PreviewProps = PlotProps & {
  iconHoverEnabled: boolean; speed: number; dragging: boolean; easing: string; revision: number; label: string;
};

export function CurvePlot({ action, preset, speedGraph, mini, primary, gap }: PlotProps & {
  mini?: boolean; primary?: Marker; gap?: Marker;
}) {
  const points = curvePoints(action, preset);
  const samples = useMemo(() => Array.from({ length: 161 }, (_, i) => sampleCurve(points, i / 160)), [points]);
  const width = mini ? 72 : 300;
  const height = mini ? 32 : 112;
  const ceiling = speedGraph ? Math.max(2, Math.ceil(Math.max(...samples.map(p => p.speed)))) : 1;
  const path = useMemo(() => samples.map((p, i) => {
    const y = (1 - (speedGraph ? p.speed : p.progress) / ceiling) * height;
    return (i ? 'L' : 'M') + width * i / 160 + ' ' + y.toFixed(2);
  }).join(''), [samples, width, height, speedGraph, ceiling]);
  const line = <path d={path} stroke="currentColor" fill="none" strokeWidth={mini ? 2 : 2.5} strokeLinecap="round" />;
  if (mini) return <svg className="curve-mini" viewBox="-3 -3 78 38" aria-hidden="true">{line}</svg>;

  return (
    <svg className="curve-plot" viewBox="-43 -15 360 158" role="img" aria-label={speedGraph ? tr("速度图") : tr("进度图")}
      data-ceiling={ceiling} data-graph={speedGraph ? 'speed' : 'progress'}>
      <path d="M0 0H300M0 56H300M0 112H300M0 0V112M75 0V112M150 0V112M225 0V112M300 0V112"
        fill="none" stroke="var(--border-hairline)" />
      <g fill="var(--text-secondary)" fontSize="11">
        <text x="-9" y="4" textAnchor="end">{speedGraph ? ceiling + '×' : '100%'}</text>
        <text x="-9" y="60" textAnchor="end">{speedGraph ? ceiling / 2 + '×' : '50%'}</text>
        <text x="-9" y="115" textAnchor="end">0</text>
        <text y="132">0%</text>
        <text x="150" y="132" textAnchor="middle">{tr("时间")}</text>
        <text x="300" y="132" textAnchor="end">100%</text>
      </g>
      <path d={path + 'L300 112H0Z'} fill="currentColor" opacity=".07" />
      {line}
      <circle ref={primary} r="5" fill="currentColor" visibility="hidden" />
      {action === 'close' && <circle ref={gap} r="5" fill="var(--gap-color)" visibility="hidden" />}
    </svg>
  );
}

type Run = { speed: number; animations: Animation[]; timer?: number; frame?: number };

export function MotionPreview(props: PreviewProps) {
  const { action, label, easing, speed, dragging, revision, preset, speedGraph, iconHoverEnabled } = props;
  const icons = action === 'iconHover';
  const samples = useRef<HTMLDivElement>(null);
  const selectedIcon = useRef<SVGSVGElement | null>(null);
  const first = useRef<HTMLDivElement>(null);
  const second = useRef<HTMLDivElement>(null);
  const arrow = useRef<SVGSVGElement>(null);
  const primary = useRef<SVGCircleElement>(null);
  const gap = useRef<SVGCircleElement>(null);
  const playing = useRef<Run | null>(null);
  const opening = action === 'treeExpand' || action === 'workspaceExpand';
  const workspace = action === 'workspaceExpand' || action === 'workspaceCollapse';
  const branch = workspace || action === 'treeExpand' || action === 'treeCollapse';
  const close = action === 'close';
  const previous = useRef({ speed, dragging, revision: 0, easing });

  function reset() {
    const run = playing.current;
    if (!run) return;
    playing.current = null;
    window.clearTimeout(run.timer);
    if (run.frame !== undefined) cancelAnimationFrame(run.frame);
    for (const animation of run.animations) animation.cancel();
    for (const dot of [primary, gap]) dot.current?.setAttribute('visibility', 'hidden');
  }

  function play(): Animation[] {
    if (icons) {
      const svg = selectedIcon.current?.isConnected ? selectedIcon.current :
        samples.current?.querySelector<SVGSVGElement>('svg[data-hover-icon]');
      return svg && iconHoverEnabled ? playIcon(svg, easing) : [];
    }
    const row = first.current!;
    if (close) {
      const { exit, gapTiming, reduced } = tabRemovalMotion(speed, easing);
      const slide = exit(row, '1');
      if (reduced) return [slide];
      const move = second.current!.animate(
        [{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }],
        { ...gapTiming, fill: 'both' }
      );
      return [slide, move];
    }
    if (prefersReducedMotion()) return [row.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 120 })];
    const timing = { easing, fill: 'both' } as const;
    if (branch) {
      const height = row.scrollHeight;
      const duration = workspace ? WORKSPACE_DURATION : treeMotionDuration(speed);
      const start = opening ? 0 : height, end = opening ? height : 0;
      const rotate = arrow.current!.animate(
        [{ transform: opening ? 'none' : 'rotate(90deg)' }, { transform: opening ? 'rotate(90deg)' : 'none' }],
        { duration, ...timing }
      );
      if (workspace) return [
        row.animate([{ height: start + 'px' }, { height: end + 'px' }], { duration, ...timing }),
        animateWorkspaceContent(second.current!, opening, duration, easing), rotate,
      ];
      const { heightAnimation, opacityAnimation } = animateTreeChildren(row, opening, duration, start, end, undefined, easing);
      return [heightAnimation, opacityAnimation, rotate];
    }
    if (action === 'insert') return [
      row.animate([{ opacity: 0.01, transform: 'translateY(-5px) scale(0.98)' }, { opacity: 1, transform: 'none' }],
        { ...timing, duration: 360 }),
      second.current!.animate([{ transform: 'translateY(-100%)' }, { transform: 'none' }], { ...timing, duration: 420 }),
    ];
    const duration = action === 'drag' ? 360 : 420;
    const move = second.current!.animate([{ transform: 'none' }, { transform: 'translateY(-100%)' }], { ...timing, duration });
    const destination = action === 'drag' ? 'translate(14px, 100%) rotate(-3deg)' : 'translateY(100%)';
    const lifted = row.animate([{ transform: 'none' }, { transform: destination }], { ...timing, duration });
    return [move, lifted];
  }

  function replay() {
    reset();
    follow(play());
  }

  function follow(animations: Animation[]) {
    if (!animations.length) return;
    const run: Run = { speed, animations };
    playing.current = run;
    // Read the WAAPI timeline directly so delays and live playback-rate changes stay aligned.
    const mark = (dot: SVGCircleElement | null, animation: Animation) => {
      if (!dot || !animation?.effect) return;
      const { delay = 0, duration } = animation.effect.getTiming();
      const t = (Number(animation.currentTime) - delay) / Number(duration);
      if (t < 0) return;
      const x = Math.min(t, 1);
      const graph = dot.ownerSVGElement!;
      const values = sampleCurve(curvePoints(action, preset), x);
      const value = graph.dataset.graph === 'speed' ? values.speed : values.progress;
      dot.setAttribute('cx', String(300 * x));
      dot.setAttribute('cy', String(112 * (1 - value / Number(graph.dataset.ceiling))));
      dot.setAttribute('visibility', 'visible');
    };
    function tick() {
      if (playing.current !== run) return;
      if (icons && run.animations[0].playState === 'idle') return reset();
      mark(primary.current, run.animations[0]);
      if (close) mark(gap.current, run.animations[1]);
      if (run.animations.some(a => a.playState === 'running')) run.frame = requestAnimationFrame(tick);
      else run.timer = window.setTimeout(reset, 450);
    }
    if (prefersReducedMotion()) run.timer = window.setTimeout(reset, 250);
    else tick();
  }

  useLayoutEffect(() => {
    if (icons && !iconHoverEnabled) return reset();
    const prev = previous.current;
    previous.current = { speed, dragging, revision, easing };
    const run = playing.current;
    if (revision === prev.revision && speed === prev.speed && easing === prev.easing && !(prev.dragging && !dragging)) return;
    if (prefersReducedMotion()) return reset();
    if (dragging && run && run.animations.some(a => a.playState === 'running')) {
      for (const animation of run.animations) {
        if (animation.playState === 'running') animation.updatePlaybackRate(speed / run.speed);
      }
    } else replay();
  }, [speed, dragging, revision, easing, icons, iconHoverEnabled]);
  useLayoutEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    preference.addEventListener('change', reset);
    return () => {
      preference.removeEventListener('change', reset);
      reset();
    };
  }, []);

  return (
    <div className="motion-preview" data-action={action}>
      <div className="motion-chart">
        <CurvePlot {...{ action, preset, speedGraph, primary, gap }} />
        <div className="curve-caption">{speedGraph ? tr("1× 为平均速度") : tr("完成进度")}</div>
      </div>
      <div className="motion-demo" ref={samples}>
        {icons ? <IconSamples preset={preset} enabled={iconHoverEnabled} onPlay={(svg, animations) => {
          selectedIcon.current = svg;
          reset();
          follow(animations);
        }} /> : branch ? (
          <div className="motion-sample tree-sample" data-opening={opening} aria-hidden="true">
            <div className="sample-row"><ChevronRight ref={arrow} size={13} /><Folder size={15} />{workspace ? tr("工作区") : tr("项目资料")}</div>
            <div ref={first} className="sample-children">
              <div ref={second}>
                <div className="sample-row"><FileText size={15} />{tr("项目文档")}</div>
                <div className="sample-row"><ListChecks size={15} />{tr("待办清单")}</div>
              </div>
            </div>
            <div className="sample-row"><Notebook size={15} />{tr("工作笔记")}</div>
            <div className="sample-row"><FileText size={15} />{tr("会议记录")}</div>
          </div>
        ) : (
          <div className="motion-sample removal-sample" aria-hidden="true">
            <div ref={first}><FileText size={15} />{tr("项目文档")}{close && <X size={13} />}</div>
            <div ref={second}><ListChecks size={15} />{tr("待办清单")}</div>
          </div>
        )}
        {close && <div className="motion-legend"><span>{tr("滑出")}</span><span>{tr("补位")}</span></div>}
        <button type="button" disabled={icons && !iconHoverEnabled} onClick={replay} aria-label={tr("重播{0}动画", label)}>
          <RotateCcw size={13} />{tr("重播")}
        </button>
      </div>
    </div>
  );
}
