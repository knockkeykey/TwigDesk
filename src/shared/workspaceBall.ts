// These are local display preferences, independent of workspace backups and undo.
export const ballKeys = {
  enabled: 'twigdesk_ball_enabled',
  hidden: 'twigdesk_ball_hidden_hosts',
  position: 'twigdesk_ball_position',
};

export interface BallPosition {
  edge: 'left' | 'right';
  fraction: number;
}

export function readBallPosition(value?: Partial<BallPosition>): BallPosition {
  const fraction = value?.fraction ?? 0.5;
  return {
    edge: value?.edge === 'left' ? 'left' : 'right',
    fraction: Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0.5,
  };
}

export async function setBallHidden(host: string, hide: boolean) {
  const saved = await chrome.storage.local.get(ballKeys.hidden);
  const sites = new Set<string>(saved[ballKeys.hidden] ?? []);
  if (hide) sites.add(host);
  else sites.delete(host);
  await chrome.storage.local.set({ [ballKeys.hidden]: [...sites] });
}
