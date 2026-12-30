import { CURSOR_PATHS, CURSOR_HOTSPOTS, CURSOR_VIEWBOX, drawPoolCursor } from './cursors.js';
import { pathFlight } from './flight.js';
import { cursorRoute } from './route.js';
import {
  CURSOR_THEMES, CURSOR_CURVES, makeArcControlPoint, evalQuadBezier, computeAdaptiveTiltDeg,
  evalClickScale, analyzeCurvePeak, sampleCurveVelocity,
} from './cursor-rig.js';

// 时长以秒为单位。
const durationSec = { approach: 0.48, strike: 0.56, exit: 0.36 };
const routeDuration = { approach: 19 / 30, strike: 22 / 30, exit: 14 / 30 };

function cursorStyle({
  x, y, height, macro = false, size, kind = 'arrow', theme = 'shouzhuo',
  tiltDeg = 0, scale = 1, shadow = true, clickSec, tSec,
}) {
  if (!Object.hasOwn(CURSOR_THEMES, theme)) throw Error('未知光标主题 ' + theme);
  if (!['arrow','grab','hand'].includes(kind)) throw Error('未知光标形态 ' + kind);
  const px = size ?? height * (macro ? 0.1495 : 0.0921);
  if (![x, y, px, tiltDeg, scale].every(Number.isFinite) || px <= 0 || scale <= 0)
    throw Error('请检查热点坐标、尺寸与缩放');
  if (clickSec != null && ![clickSec,tSec].every(Number.isFinite))
    throw Error('点击需要 clickSec 与 tSec（秒）');
  const press = clickSec == null ? 1 : evalClickScale(tSec - clickSec);
  const { outerColor, accentColor: innerColor } = CURSOR_THEMES[theme];
  return { kind:kind === 'hand' ? 'grab' : kind, x, y, size:px, scale:scale * press,
    tiltDeg, shadow, outerColor, innerColor };
}

export function drawCursor(ctx, options) {
  const style = cursorStyle({ ...options, height:options.height ?? ctx.canvas?.height });
  ctx.save();
  try {
    ctx.globalAlpha = 1;
    drawPoolCursor(ctx, style);
  } finally { ctx.restore(); }
}

// 将变换应用于包含外层和内层路径的同一个 <g>。
export function cursorSvg(options) {
  const { kind, x, y, size, scale, tiltDeg, outerColor, innerColor } = cursorStyle(options);
  const [hx, hy] = CURSOR_HOTSPOTS[kind];
  const k = size * scale / CURSOR_VIEWBOX;
  return {
    transform: `translate(${x} ${y}) rotate(${tiltDeg}) scale(${k}) translate(${-hx} ${-hy})`,
    outer: { d: CURSOR_PATHS[kind].outer, fill: outerColor },
    inner: { d: CURSOR_PATHS[kind].inner, fill: innerColor },
  };
}

// 两点指向沿用经典动作。画幅用于判断入场和尺寸，距离不改变动作。
// 只有主动请求途经点、路线姿态或特殊编排时才切换到扩展工具。
export function cursorMove({
  from, to, start = 0, duration, curve, arc,
  viewport, motion, path = 'arc', size,
  via, fromTiltDeg, toTiltDeg, minScale, timing, carry, maxTiltDeg, heading, turnSec,
}) {
  const explicitCurve = curve !== undefined;
  const routeOptions = [via,fromTiltDeg,toTiltDeg,minScale,timing,carry,heading,turnSec]
    .some(value => value !== undefined);
  if (motion === undefined) {
    motion = path === 's' ? 'flight' : routeOptions ? 'route' : 'classic';
  }
  if (explicitCurve && !Object.hasOwn(CURSOR_CURVES, curve)) throw Error('光标曲线可用 approach、strike、exit');
  if (!['auto','classic','flight','route'].includes(motion) || !['arc','s'].includes(path)
      || (['classic','route'].includes(motion) && path === 's')) throw RangeError('请检查光标动作和路径组合');
  if (viewport !== undefined && (![viewport?.width,viewport?.height].every(Number.isFinite)
      || viewport.width <= 0 || viewport.height <= 0)) throw RangeError('需要正数画幅宽高');
  if (maxTiltDeg !== undefined && (!Number.isFinite(maxTiltDeg) || maxTiltDeg < 0))
    throw RangeError('倾角上限须为非负数');
  if (arc === undefined) arc = motion === 'route' && fromTiltDeg === null && toTiltDeg === null ? 0 : 0.16;
  if (![from?.x,from?.y,to?.x,to?.y,start,arc].every(Number.isFinite)
      || (duration != null && (!Number.isFinite(duration) || duration <= 0))
      || (size !== undefined && (!Number.isFinite(size) || size <= 0)))
    throw Error('请检查光标起止坐标、时间与弧度');
  const a = {x:from.x,y:from.y}, b = {x:to.x,y:to.y};
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  const outside = p => !!viewport && (p.x < 0 || p.x >= viewport.width || p.y < 0 || p.y >= viewport.height);
  const entering = outside(a), exiting = outside(b);
  if (viewport) size ??= viewport.height * 0.0921;
  if (motion === 'route') {
    if (!size) throw RangeError('连续路径需要 viewport 或 size');
    const gesture = curve ?? (entering && !exiting ? 'approach' : 'strike');
    duration ??= via?.length ? 1.2 : routeDuration[gesture];
    if (heading === 'travel' && maxTiltDeg !== undefined)
      throw RangeError('跟随路径时由切线控制方向，不能再指定 maxTiltDeg');
    if (turnSec !== undefined && heading !== 'travel')
      throw RangeError("turnSec 仅适用于 heading: 'travel'");
    if (timing === 'keyframes' && (explicitCurve || carry !== undefined))
      throw RangeError('逐点编排不能同时指定缓动曲线或衔接速度');
    return cursorRoute({from:a,to:b,via,fromTiltDeg,toTiltDeg,minScale,
      curve:gesture,arc,timing,carry,maxTiltDeg,heading,turnSec,
      entering,exiting,size,start,duration});
  }
  if (routeOptions)
    throw RangeError("途经点、端点朝向和最小缩放需要 motion: 'route'");
  // 只有显式传入 auto 时才按距离选择动作。
  const flight = motion === 'flight' || (motion === 'auto' && (path === 's' ||
    (!explicitCurve && viewport && (entering || exiting ||
      distance >= 0.4 * Math.hypot(viewport.width, viewport.height)))));
  if (flight && maxTiltDeg !== undefined) throw RangeError('飞行沿切线转向，限制倾角请使用 route 或 classic');
  if (flight && distance > 1e-6) {
    if (!size) throw RangeError('飞行动作需要 viewport 或 size');
    duration ??= path === 's' ? 1.85 : exiting ? 0.65 : entering ? 0.85 : 1.2;
    return pathFlight({from:a,to:b,path,arc,size,start,duration,entering,exiting,ease:CURSOR_CURVES[curve]});
  }
  curve ??= motion === 'classic' && viewport && !entering ? 'strike' : 'approach';
  duration ??= durationSec[curve];
  const ctrl = makeArcControlPoint(a,b,arc);
  const ease = CURSOR_CURVES[curve];
  const refSpeed = distance * analyzeCurvePeak(ease).maxDeriv / duration;
  const style = size === undefined ? {} : {size};
  function at(tSec) {
    if (!Number.isFinite(tSec)) throw Error('采样时间须为秒数');
    if (tSec < start) return {...a,...style,tiltDeg:0};
    if (tSec >= start + duration) return {...b,...style,tiltDeg:0};
    const u = (tSec-start) / duration;
    const { x, y, dxdu, dydu } = evalQuadBezier(a,ctrl,b,ease.progress(u));
    const speed = ease.speed(u) / duration;
    return { x, y, ...style, tiltDeg:computeAdaptiveTiltDeg({
      vx:dxdu*speed, vy:dydu*speed, refSpeed, maxTiltDeg, tier:curve, coordSystem:'canvas2d',
    }) };
  }
  at.motion = 'classic';
  at.sfx = { action:'whoosh', at_sec:start, duration_sec:duration,
    direction:b.x>=a.x?'ltr':'rtl', velocity_curve:sampleCurveVelocity(ease) };
  return at;
}
