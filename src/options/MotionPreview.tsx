import { tr } from '../shared/i18n';
import { useLayoutEffect, useRef } from 'react';
import { ChevronRight, FileText, Folder, ListChecks, Notebook, RotateCcw, X } from 'lucide-react';
import {
  animateTreeChildren, MOTION_EASE_DRAWER, prefersReducedMotion, tabRemovalMotion, treeMotionDuration,
} from '../shared/motion';

type PreviewProps = { speed: number; dragging: boolean };
type Run = { speed: number; animations: Animation[]; timer?: number };

function usePreview({ speed, dragging }: PreviewProps, play: () => Animation[]) {
  const previous = useRef({ speed, dragging });
  const playing = useRef<Run | null>(null);

  function reset() {
    const run = playing.current;
    if (!run) return;
    playing.current = null;
    window.clearTimeout(run.timer);
    for (const animation of run.animations) animation.cancel();
  }

  function replay() {
    reset();
    const run: Run = { speed, animations: play() };
    playing.current = run;
    // The first animation is the longest. Hold its final frame briefly before resetting.
    run.animations[0].onfinish = () => {
      if (playing.current === run) run.timer = window.setTimeout(reset, 450);
    };
  }

  useLayoutEffect(() => {
    const prev = previous.current;
    previous.current = { speed, dragging };
    const run = playing.current;
    if (speed === prev.speed && !(prev.dragging && !dragging)) return;
    // Keep the current frame during a drag, even when the thumb reverses direction.
    if (dragging && run && !prefersReducedMotion() && run.animations[0].playState === 'running') {
      for (const animation of run.animations) {
        if (animation.playState === 'running') animation.updatePlaybackRate(speed / run.speed);
      }
    } else {
      replay();
    }
  }, [speed, dragging]);
  useLayoutEffect(() => reset, []);
  return replay;
}

export function TabRemovalPreview(props: PreviewProps) {
  const first = useRef<HTMLDivElement>(null);
  const second = useRef<HTMLDivElement>(null);
  const replay = usePreview(props, () => {
    const { exit, gapTiming, reduced } = tabRemovalMotion(props.speed);
    const slide = exit(first.current!, '1');
    if (reduced) return [slide];
    const move = second.current!.animate(
      [{ transform: 'translateY(0)' }, { transform: 'translateY(-100%)' }],
      { ...gapTiming, fill: 'both' }
    );
    return [move, slide];
  });

  return (
    <div className="motion-preview">
      <div className="motion-sample removal-sample" aria-hidden="true">
        <div ref={first}><FileText size={15} />{tr("项目文档")}<X size={13} /></div>
        <div ref={second}><ListChecks size={15} />{tr("待办清单")}</div>
      </div>
      <button type="button" onClick={replay} aria-label={tr("重播关闭标签页动画")}>
        <RotateCcw size={13} />{tr("重播")} </button>
    </div>
  );
}

export function TreePreview(props: PreviewProps & { opening: boolean }) {
  const { opening, speed } = props;
  const branch = useRef<HTMLDivElement>(null);
  const arrow = useRef<SVGSVGElement>(null);
  const replay = usePreview(props, () => {
    const element = branch.current!;
    const height = element.scrollHeight;
    const duration = prefersReducedMotion() ? 0 : treeMotionDuration(speed);
    const { heightAnimation, opacityAnimation } = animateTreeChildren(
      element, opening, duration, opening ? 0 : height, opening ? height : 0
    );
    const rotate = arrow.current!.animate(
      [{ transform: opening ? 'none' : 'rotate(90deg)' }, { transform: opening ? 'rotate(90deg)' : 'none' }],
      { duration, easing: MOTION_EASE_DRAWER, fill: 'both' }
    );
    return [heightAnimation, opacityAnimation, rotate];
  });

  return (
    <div className="motion-preview">
      <div className="motion-sample tree-sample" aria-hidden="true" data-opening={opening}>
        <div className="sample-row"><ChevronRight ref={arrow} size={13} /><Folder size={15} />{tr("项目资料")}</div>
        <div ref={branch} className="sample-children">
          <div className="sample-row"><FileText size={15} />{tr("项目文档")}</div>
          <div className="sample-row"><ListChecks size={15} />{tr("待办清单")}</div>
        </div>
        <div className="sample-row"><Notebook size={15} />{tr("工作笔记")}</div>
        <div className="sample-row"><FileText size={15} />{tr("会议记录")}</div>
      </div>
      <button type="button" onClick={replay} aria-label={opening ? tr("重播树展开动画") : tr("重播树收起动画")}>
        <RotateCcw size={13} />{tr("重播")} </button>
    </div>
  );
}
