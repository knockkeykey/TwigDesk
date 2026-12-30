// EGO Lite also resolves this address, even when it identifies as Google Chrome.
export const appearanceUrl = 'chrome://settings/appearance';
export type PanelSide = 'left' | 'right';

export async function currentSide(): Promise<PanelSide | undefined> {
  // Older Chromium versions don't expose the layout.
  const api = globalThis.chrome?.sidePanel as { getLayout?: () => Promise<{ side: PanelSide }> } | undefined;
  return api?.getLayout?.().then(({ side }) => side).catch(() => undefined);
}

export async function openAppearance(windowId?: number) {
  const scope = windowId == null ? { currentWindow: true } : { windowId };
  const [tab] = await chrome.tabs.query({ ...scope, url: appearanceUrl });
  if (tab?.id != null) await chrome.tabs.update(tab.id, { active: true });
  else await chrome.tabs.create({ windowId, url: appearanceUrl, active: true });
}

// The panel may mount before or after sidePanel.open resolves. The request
// belongs to this window, and stale requests must not appear on later opens.
export const guideKey = (windowId: number) => 'twigdesk_position_guide_' + windowId;
export type GuideRequest = { expires: number; failed: boolean; initial?: PanelSide };
