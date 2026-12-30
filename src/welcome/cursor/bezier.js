// 由归一化时间求三次贝塞尔曲线的进度和斜率。
const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export function createCubicBezier(x1, y1, x2, y2) {
  const ax = 1 - 3 * x2 + 3 * x1;
  const bx = 3 * x2 - 6 * x1;
  const cx = 3 * x1;
  const ay = 1 - 3 * y2 + 3 * y1;
  const by = 3 * y2 - 6 * y1;
  const cy = 3 * y1;

  const sampleX = (t) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t) => ((ay * t + by) * t + cy) * t;
  const sampleDX = (t) => (3 * ax * t + 2 * bx) * t + cx;
  const sampleDY = (t) => (3 * ay * t + 2 * by) * t + cy;

  function solveT(u) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let t = u;
    for (let i = 0; i < 8; i += 1) {
      const err = sampleX(t) - u;
      if (Math.abs(err) < 1e-7) return t;
      const dx = sampleDX(t);
      if (Math.abs(dx) < 1e-6) break;
      t = Math.min(1, Math.max(0, t - err / dx));
    }
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 32; i += 1) {
      const m = (lo + hi) * 0.5;
      if (sampleX(m) < u) lo = m;
      else hi = m;
    }
    return (lo + hi) * 0.5;
  }

  return {
    progress(u) {
      if (u <= 0) return 0;
      if (u >= 1) return 1;
      return sampleY(solveT(u));
    },
    speed(u) {
      const t = solveT(clamp(u, 0, 1));
      const dx = sampleDX(t);
      const dy = sampleDY(t);
      if (dx < 1e-5) return dy > 0 ? 30 : 0;
      return Math.max(0, dy / dx);
    },
  };
}
