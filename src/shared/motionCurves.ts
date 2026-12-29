export const motionActions = [
  'close', 'treeExpand', 'treeCollapse', 'workspaceExpand', 'workspaceCollapse', 'insert', 'reorder', 'drag', 'iconHover',
] as const;
export type MotionAction = typeof motionActions[number];
export const curvePresets = ['original', 'gentle', 'out', 'in', 'smooth', 'linear'] as const;
export type CurvePreset = typeof curvePresets[number];
export type MotionCurves = Partial<Record<MotionAction | 'global', CurvePreset>>;

export function normalizeMotionCurves(input: unknown): MotionCurves {
  const result: MotionCurves = {};
  if (input && typeof input === 'object') {
    for (const key of ['global', ...motionActions] as const) {
      const value = (input as MotionCurves)[key];
      if (value && curvePresets.includes(value)) result[key] = value;
    }
  }
  return result;
}

type Points = readonly [number, number, number, number];
const curves = {
  gentle: [0.42, 0, 0.58, 1],
  out: [0.23, 1, 0.32, 1],
  in: [0.68, 0, 0.77, 0],
  smooth: [0.65, 0, 0.35, 1],
  linear: [1 / 3, 1 / 3, 2 / 3, 2 / 3],
  drawer: [0.32, 0.72, 0, 1],
} as const;

export function curvePoints(action: MotionAction, preset: CurvePreset): Points {
  if (preset === 'original' && action === 'iconHover') return curves.gentle;
  if (preset === 'original') return action === 'treeExpand' || action === 'treeCollapse' ? curves.drawer : curves.smooth;
  return curves[preset];
}

export function motionEasing(settings: MotionCurves | undefined, action: MotionAction, original?: string) {
  const preset = settings?.[action] ?? settings?.global ?? 'original';
  if (preset === 'original' && original) return original;
  return preset === 'linear' ? 'linear' : 'cubic-bezier(' + curvePoints(action, preset).join(', ') + ')';
}

// CSS Bézier curves use x(t) for elapsed time. Speed is dy/dx, not dy/dt.
export function sampleCurve(points: Points, time: number) {
  const [x1, y1, x2, y2] = points;
  const position = (t: number, a: number, b: number) =>
    3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t * t * b + t ** 3;
  const slope = (t: number, a: number, b: number) =>
    3 * ((1 - t) ** 2 * a + 2 * (1 - t) * t * (b - a) + t * t * (1 - b));
  let low = 0, high = 1;
  for (let i = 0; i < 22; i++) {
    const mid = (low + high) / 2;
    if (position(mid, x1, x2) < time) low = mid;
    else high = mid;
  }
  const t = time <= 0 ? 0 : time >= 1 ? 1 : (low + high) / 2;
  return { progress: position(t, y1, y2), speed: slope(t, y1, y2) / slope(t, x1, x2) };
}
