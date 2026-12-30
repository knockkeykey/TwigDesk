// 守拙鼠标动效 · 轨迹、倾角、点击和跟随名牌
import { createCubicBezier } from './bezier.js';

const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export const CURSOR_THEMES = {
  shouzhuo: { label: 'Cursor', accentColor: '#2f81f7', outerColor: '#ffffff', tagTextColor: '#ffffff' },
  claude: { label: 'Claude', accentColor: '#d97757', outerColor: '#ffffff', tagTextColor: '#ffffff' },
  github: { label: 'GitHub', accentColor: '#2f81f7', outerColor: '#ffffff', tagTextColor: '#ffffff' },
  deepseek: { label: 'DeepSeek', accentColor: '#4d6bfe', outerColor: '#ffffff', tagTextColor: '#ffffff' },
};

export const CURSOR_TILT_TIERS = {
  subtle: 22,    // 日常短距轻移 / 微调 / Hover（18°~25°）
  approach: 28,  // 画外切入定位（22°~30°）
  strike: 48,    // 移向目标（40°~52°）
  exit: 52,      // 点击后利落甩出画外（45°~58°）
};

export const TAG_SPRING_DEFAULTS = {
  stiffness: 280,
  damping: 26,
  lookbackSec: 0.6,
  subHz: 120,
};

export const CURSOR_CURVES = {
  approach: createCubicBezier(0.18, 0.88, 0.28, 1.0),
  strike: createCubicBezier(0.45, 0.0, 0.22, 1.0),
  exit: createCubicBezier(0.42, 0.0, 1.0, 0.6),
};

/**
 * 计算任意标准曲线的峰值速度归一化时刻 peakU 与最大导数 maxDeriv
 */
export function analyzeCurvePeak(curve, samples = 240) {
  let maxDeriv = 0;
  let peakU = 0.34;
  for (let i = 1; i < samples; i += 1) {
    const u0 = (i - 1) / samples;
    const u1 = (i + 1) / samples;
    const d = (curve.progress(u1) - curve.progress(u0)) / (u1 - u0);
    if (d > maxDeriv) {
      maxDeriv = d;
      peakU = i / samples;
    }
  }
  return { peakU, maxDeriv: Math.max(1e-4, maxDeriv) };
}

/**
 * 采样归一化速度曲线（默认 25 点），供音效或剪辑对齐使用。
 */
export function sampleCurveVelocity(curve, count = 25) {
  const vals = [];
  let maxV = 0;
  const eps = 0.004;
  for (let i = 0; i < count; i += 1) {
    const u = i / Math.max(1, count - 1);
    const u0 = clamp(u - eps, 0, 1);
    const u1 = clamp(u + eps, 0, 1);
    const v = u1 > u0 ? (curve.progress(u1) - curve.progress(u0)) / (u1 - u0) : 0;
    vals.push(v);
    if (v > maxV) maxV = v;
  }
  return vals.map((v) => Number((maxV > 1e-6 ? v / maxV : 0).toFixed(4)));
}

/**
 * 自动生成两点间的二次贝塞尔微弧控制点
 * @param {{ x: number, y: number }} from
 * @param {{ x: number, y: number }} to
 * @param {number} arcBias 法线方向拱高系数（默认 0.16，正负决定偏向哪一侧）
 */
export function makeArcControlPoint(from, to, arcBias = 0.16) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-6) return { x: from.x, y: from.y };
  const nx = -dy / dist;
  const ny = dx / dist;
  return {
    x: (from.x + to.x) * 0.5 + nx * dist * arcBias,
    y: (from.y + to.y) * 0.5 + ny * dist * arcBias,
  };
}

/**
 * 求值二次贝塞尔弧线上的位置与切线导数
 */
export function evalQuadBezier(p0, ctrl, p1, u) {
  const inv = 1 - u;
  const x = inv * inv * p0.x + 2 * inv * u * ctrl.x + u * u * p1.x;
  const y = inv * inv * p0.y + 2 * inv * u * ctrl.y + u * u * p1.y;
  const dxdu = 2 * inv * (ctrl.x - p0.x) + 2 * u * (p1.x - ctrl.x);
  const dydu = 2 * inv * (ctrl.y - p0.y) + 2 * u * (p1.y - ctrl.y);
  return { x, y, dxdu, dydu };
}

/**
 * 方向自适应 + 动作分级上限的动态倾角计算
 *
 * @param {{
 *   vx: number,
 *   vy: number,
 *   refSpeed: number,
 *   tier?: 'subtle' | 'approach' | 'strike' | 'exit',
 *   maxTiltDeg?: number,
 *   coordSystem?: 'threejs' | 'canvas2d',
 *   speedExponent?: number,
 * }} opts
 * @returns {number} 对应坐标系下的旋转角度（度）
 *   - coordSystem = 'threejs'（Y 向上，逆时针为正）：向左飞为 +deg，向右飞为 -deg
 *   - coordSystem = 'canvas2d'（Y 向下，顺时针为正）：向右飞为 +deg，向左飞为 -deg
 */
export function computeAdaptiveTiltDeg({
  vx,
  vy,
  refSpeed,
  tier = 'strike',
  maxTiltDeg = null,
  coordSystem = 'threejs',
  speedExponent = 0.85,
}) {
  const speed = Math.hypot(vx, vy);
  if (speed < 1e-5 || refSpeed <= 1e-5) return 0;

  const cap = maxTiltDeg != null ? maxTiltDeg : (CURSOR_TILT_TIERS[tier] ?? CURSOR_TILT_TIERS.strike);
  const speedNorm = clamp(speed / refSpeed, 0, 1);

  const dirX = Math.tanh(vx / (0.35 * refSpeed));
  const vyDown = coordSystem === 'threejs' ? -vy : vy;
  const dirFallback = (1 - Math.abs(dirX)) * Math.tanh(vyDown / (1.2 * refSpeed)) * 0.25;
  const dirFactor = clamp(dirX + dirFallback, -1, 1);

  const cwDeg = cap * Math.pow(speedNorm, speedExponent) * dirFactor;
  return coordSystem === 'threejs' ? -cwDeg : cwDeg;
}

/**
 * 点击按压回弹缩放（4 帧 @ 30fps = 0.1333s，最低压到 0.82，零过冲）
 */
export function evalClickScale(elapsedSec, clickDurSec = 4 / 30) {
  if (elapsedSec <= 0 || elapsedSec >= clickDurSec) return 1;
  const u = clamp(elapsedSec / clickDurSec, 0, 1);
  return 1 - 0.18 * Math.sin(Math.PI * Math.pow(u, 0.75));
}

/**
 * 跟随矩形轻微二阶弹簧惯性滞后求解器（按绝对时间回溯积分，支持反向采样）
 *
 * @param {(tSec: number) => { x: number, y: number }} targetAnchorAt 给定时刻 t 的无滞后目标锚点（光标热点 + 固定偏移）
 * @param {number} tSec 当前采样时间（秒）
 * @param {{
 *   startSec?: number,
 *   stiffness?: number,
 *   damping?: number,
 *   lookbackSec?: number,
 *   subHz?: number,
 * }} opts
 * @returns {{ x: number, y: number, rotationDeg: 0 }}
 */
export function evaluateLaggedTagAnchor(targetAnchorAt, tSec, {
  startSec = 0,
  stiffness = TAG_SPRING_DEFAULTS.stiffness,
  damping = TAG_SPRING_DEFAULTS.damping,
  lookbackSec = TAG_SPRING_DEFAULTS.lookbackSec,
  subHz = TAG_SPRING_DEFAULTS.subHz,
} = {}) {
  const tStart = Math.max(startSec, tSec - lookbackSec);
  const span = Math.max(0, tSec - tStart);
  const initPos = targetAnchorAt(tStart);
  if (span < 1e-5) {
    return { x: initPos.x, y: initPos.y, rotationDeg: 0 };
  }

  const eps = 1 / subHz;
  const pNext = targetAnchorAt(tStart + eps);
  let x = initPos.x;
  let y = initPos.y;
  let vx = (pNext.x - initPos.x) / eps;
  let vy = (pNext.y - initPos.y) / eps;

  const steps = Math.max(1, Math.round(span * subHz));
  const dt = span / steps;

  for (let i = 1; i <= steps; i += 1) {
    const t = tStart + i * dt;
    const target = targetAnchorAt(t);
    const ax = stiffness * (target.x - x) - damping * vx;
    const ay = stiffness * (target.y - y) - damping * vy;
    vx += ax * dt;
    vy += ay * dt;
    x += vx * dt;
    y += vy * dt;
  }

  return { x, y, rotationDeg: 0 };
}

/**
 * 按 30fps 帧栅格对齐时间点
 */
export function snapToFps(tSec, fps = 30) {
  return Math.round(tSec * fps) / fps;
}
