import { byDistance, cruise, makeFlight, restAngle } from './flight.js';

// 两个轴的频率比为 1:2，形成宽度为 span 的闭合双环。
export function cursorFigureEight({ origin, span, size = span * .11, start = 0, duration = 2.5 }) {
  if (![origin?.x, origin?.y, span, size, start, duration].every(Number.isFinite)
      || span <= 0 || size <= 0 || duration <= 0)
    throw RangeError('请检查双环回位的起点、跨度、尺寸和时间');
  const position = byDistance(u => {
    const a = 2 * Math.PI * u;
    const x = -.5 * span * Math.sin(a), y = -.2 * span * Math.sin(2 * a);
    const vx = -.5 * Math.cos(a), vy = -.4 * Math.cos(2 * a);
    // 在两环的交叉点保持角度连续。
    const turn = Math.atan2(-vx, vy) - 1.5 * Math.PI - restAngle;
    return { x, y, turn };
  });
  return makeFlight({ from:origin, to:origin, size, start, duration,
    samplePose(u) {
      const { x:dx, y:dy, turn } = position(cruise(u));
      return { dx, dy, turn };
    },
  });
}
