export const ANIMATION_SPEED = { min: 25, max: 300, defaultValue: 100 } as const;

export function animationSpeed(value: unknown): number {
  const { min, max, defaultValue } = ANIMATION_SPEED;
  if (typeof value !== 'number' || !Number.isFinite(value)) return defaultValue;
  return Math.max(min, Math.min(max, Math.round(value)));
}
