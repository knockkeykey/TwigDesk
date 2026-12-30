export { cursorMove, drawCursor, cursorSvg } from './pointer.js';
export { CURSOR_VIEWBOX, CURSOR_HOTSPOTS, CURSOR_PATHS } from './cursors.js';
export {
  CURSOR_THEMES, CURSOR_CURVES, CURSOR_TILT_TIERS, TAG_SPRING_DEFAULTS,
  evalClickScale, evaluateLaggedTagAnchor, snapToFps, computeAdaptiveTiltDeg,
  makeArcControlPoint, evalQuadBezier, analyzeCurvePeak, sampleCurveVelocity,
} from './cursor-rig.js';
export { dragSwing } from './drag-swing.mjs';
export { cursorFigureEight } from './figure-eight.js';
export { linkCursorMoves } from './sequence.js';
