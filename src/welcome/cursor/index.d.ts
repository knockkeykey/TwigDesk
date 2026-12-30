type Point = { x: number; y: number };
type Pose = Point & { tiltDeg?: number; size?: number };
export function cursorMove(options: {
  from: Point; to: Point; viewport: { width: number; height: number };
  size: number; start: number; duration?: number; arc?: number; maxTiltDeg?: number;
  curve?: 'strike' | 'approach' | 'exit';
}): (seconds: number) => Pose;
export function dragSwing(options: {
  from: Point; to: Point; pin: Point; at: number; duration: number;
  arc: number; swing: number; settle: number; tilt: number;
}): {end: number; sample(seconds: number): Pose & {body: Point & {angle: number}; released: boolean}};
export function evalClickScale(seconds: number): number;
type Path = { d: string; fill: string };
export function cursorSvg(pose: Pose & {kind?: 'arrow' | 'grab'; tSec?: number; clickSec?: number}):
  {transform: string; outer: Path; inner: Path};
