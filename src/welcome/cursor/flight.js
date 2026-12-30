import { CURSOR_HOTSPOTS, CURSOR_VIEWBOX } from './cursors.js';
import { makeArcControlPoint, evalQuadBezier, sampleCurveVelocity } from './cursor-rig.js';

// 从箭尖到 SVG 图形重心的偏移量。
const [hx, hy] = CURSOR_HOTSPOTS.arrow;
const offsetX = 246.75 - hx, offsetY = 255.97 - hy;
export const restAngle = Math.atan2(-offsetY, -offsetX);
export const tipRadius = Math.hypot(offsetX, offsetY) / CURSOR_VIEWBOX;
const clamp = u => Math.max(0, Math.min(1, u));
const smooth = u => clamp(u) ** 2 * (3 - 2 * clamp(u));

// 绕重心转动。绘制前反算箭尖坐标，停稳时精确回到目标。
export function makeFlight({ from, to, size, start, duration, samplePose }) {
  const { x, y } = from, end = { x:to.x, y:to.y };
  const cx = offsetX * size / CURSOR_VIEWBOX, cy = offsetY * size / CURSOR_VIEWBOX;
  function at(tSec) {
    if (!Number.isFinite(tSec)) throw RangeError('采样时间须为秒数');
    if (tSec <= start) return { x, y, size, tiltDeg:0, scale:1 };
    if (tSec >= start + duration) return { ...end, size, tiltDeg:0, scale:1 };
    const u = (tSec - start) / duration;
    const { dx, dy, turn, landing = 1 } = samplePose(u);
    const weight = smooth(u / .22) * smooth((landing - u) / .15);
    const angle = turn * weight, scale = 1 - .2 * weight;
    const c = scale * Math.cos(angle), s = scale * Math.sin(angle);
    return {
      x: x + dx + (1 - c) * cx + s * cy,
      y: y + dy + (1 - c) * cy - s * cx,
      size, tiltDeg:angle * 180 / Math.PI, scale,
    };
  }
  at.motion = 'flight';
  at.centerAt = tSec => {
    if (!Number.isFinite(tSec)) throw RangeError('采样时间须为秒数');
    if (tSec <= start) return { x:x + cx, y:y + cy };
    if (tSec >= start + duration) return { x:end.x + cx, y:end.y + cy };
    const { dx, dy } = samplePose((tSec - start) / duration);
    return { x:x + dx + cx, y:y + dy + cy };
  };
  return at;
}

// 按弧长查找参数，避免在弯道处因参数密度变化而突然加速。
export function byDistance(point) {
  const n = 512, lengths = [0];
  let prev = point(0);
  for (let i = 1; i <= n; i++) {
    const p = point(i / n);
    lengths.push(lengths[i - 1] + Math.hypot(p.x - prev.x, p.y - prev.y));
    prev = p;
  }
  const total = lengths[n];
  const end = point(1), tail = point(1 - 1 / n);
  const k = total / (total - lengths[n - 1]);
  return progress => {
    if (progress > 1) return {
      x:end.x + (progress - 1) * k * (end.x - tail.x),
      y:end.y + (progress - 1) * k * (end.y - tail.y),
    };
    let lo = 0, hi = n;
    const distance = clamp(progress) * total;
    while (hi - lo > 1) {
      const mid = (hi + lo) >> 1;
      if (lengths[mid] < distance) lo = mid;
      else hi = mid;
    }
    return point((lo + (distance - lengths[lo]) / (lengths[hi] - lengths[lo])) / n);
  };
}

// 积分平滑加速、匀速、平滑减速三段速度，再归一化为路程比例。
export function cruise(u, rise = .2, fall = .2) {
  const integral = t => t ** 3 * (1 - t / 2);
  const total = 1 - (rise + fall) / 2;
  if (u < rise) return rise * integral(u / rise) / total;
  if (u > 1 - fall) return 1 - fall * integral((1 - u) / fall) / total;
  return (u - rise / 2) / total;
}

function makePath(from, to, path, arc) {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (path === 's') return u => {
    const wave = Math.sin(2 * Math.PI * u);
    const along = u - 0.024 * wave;
    const normal = -arc * wave * (1 + 0.075 * wave);
    return { x:dx * along - dy * normal, y:dy * along + dx * normal };
  };
  const origin = { x:0, y:0 }, end = { x:dx, y:dy };
  const ctrl = makeArcControlPoint(origin, end, arc);
  return u => evalQuadBezier(origin, ctrl, end, u);
}

export function pathFlight({ from, to, path, arc, size, start, duration, entering, exiting, ease }) {
  const position = byDistance(makePath(from, to, path, arc));
  const dx = to.x - from.x, dy = to.y - from.y;
  const heading = Math.atan2(dy, dx);
  const turn = Math.atan2(Math.sin(heading - restAngle), Math.cos(heading - restAngle));
  const c = Math.cos(heading), s = Math.sin(heading);
  const landing = ease || exiting ? 1 : .85;
  const overshoot = landing === 1 ? 0 : Math.min(.02, .18 * size / Math.hypot(dx, dy));
  function distanceAt(u) {
    if (ease) return ease.progress(u);
    if (u <= landing) return (1 + overshoot) * cruise(u / landing, entering ? .06 : .24, exiting ? .06 : .2);
    const t = (u - landing) / (1 - landing);
    return 1 + overshoot * (1 - smooth(t)) * Math.cos(2 * Math.PI * t);
  }
  const at = makeFlight({ from, to, size, start, duration,
    samplePose(u) {
      const p = distanceAt(u), { x:dx, y:dy } = position(p);
      const a = position(p - .002), b = position(p + .002);
      const vx = b.x - a.x, vy = b.y - a.y;
      const tangent = Math.atan2(vy * c - vx * s, vx * c + vy * s);
      return { dx, dy, turn:turn + tangent, landing };
    },
  });
  at.sfx = { action:'whoosh', at_sec:start, duration_sec:duration,
    direction:dx >= 0 ? 'ltr' : 'rtl',
    velocity_curve:sampleCurveVelocity({progress:distanceAt}) };
  return at;
}
