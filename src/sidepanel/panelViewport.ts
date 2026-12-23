import { failureCode, logEvent } from '../shared/diagnostics';

type Viewport = Pick<Window, 'devicePixelRatio' | 'innerWidth' | 'innerHeight' | 'outerWidth' | 'outerHeight'>;

export function isSpaceThumbnail(before: Viewport, now: Viewport): boolean {
  if (before.devicePixelRatio !== now.devicePixelRatio ||
      before.outerWidth !== now.outerWidth || before.outerHeight !== now.outerHeight ||
      before.innerWidth < 240 || before.innerHeight < 320 ||
      now.innerWidth <= 0 || now.innerHeight <= 0 || now.innerWidth >= 240) return false;
  const scale = now.innerWidth / before.innerWidth;
  return scale < 0.55 && Math.abs(now.innerHeight / before.innerHeight - scale) < 0.025;
}

// EGO Lite shows hidden Spaces at thumbnail size before one is selected.
// Keep the panel layout stable, but only refresh the selected native view.
export function watchPanelViewport(windowId: number) {
  const root = document.getElementById('root');
  let pinned: HTMLElement | null = null;
  let before: Viewport | undefined;
  let selection = 0;

  function releaseLayout() {
    if (!pinned || !root) return;
    pinned.style.width = '';
    pinned.style.height = '';
    pinned.style.transformOrigin = '';
    pinned.style.scale = '';
    root.style.overflow = '';
    pinned = null;
  }

  function syncLayout() {
    if (!before || !isSpaceThumbnail(before, window)) {
      releaseLayout();
      return;
    }
    if (!root) return;
    if (!pinned) {
      pinned = root.querySelector<HTMLElement>('.sp-shell');
      if (!pinned) return;
      root.style.overflow = 'clip';
      pinned.style.width = `${before.innerWidth}px`;
      pinned.style.height = `${before.innerHeight}px`;
      pinned.style.transformOrigin = 'top left';
    }
    // EGO can resize the same preview again as Spaces are added. Fit the
    // full layout into each new viewport before the root clips overflow.
    pinned.style.scale = String(Math.min(
      window.innerWidth / before.innerWidth,
      window.innerHeight / before.innerHeight,
    ));
  }

  function onVisibility() {
    selection++;
    if (document.hidden && !(before && isSpaceThumbnail(before, window))) {
      const { devicePixelRatio, innerWidth, innerHeight, outerWidth, outerHeight } = window;
      before = { devicePixelRatio, innerWidth, innerHeight, outerWidth, outerHeight };
    }
    syncLayout();
  }

  async function recover(snapshot: Viewport, request: number) {
    const [host, tab] = await Promise.all([chrome.windows.getLastFocused(), chrome.tabs.getCurrent()]);
    if (tab || host.id !== windowId || !host.focused || host.type !== 'normal' ||
        (host.state !== 'normal' && host.state !== 'maximized') ||
        host.width !== snapshot.outerWidth || host.height !== snapshot.outerHeight ||
        document.hidden || selection !== request || before !== snapshot || !isSpaceThumbnail(snapshot, window)) return;

    // DOM reflow and reload both leave the native view clipped. Queue both
    // bounds changes together so the panel survives and the original width
    // is restored even if the panel is dismissed during the first update.
    before = undefined;
    await Promise.all([
      chrome.windows.update(windowId, { width: host.width - 1 }),
      chrome.windows.update(windowId, { width: host.width }),
    ]);
  }

  function onFocus(id: number) {
    selection++;
    const snapshot = before;
    if (!snapshot || id !== windowId || document.hidden) return;
    if (!isSpaceThumbnail(snapshot, window)) {
      before = undefined;
      releaseLayout();
      return;
    }
    // Window focus precedes the end of the Space animation. Waiting for
    // document focus or a timeout exposes the clipped view during the switch.
    void recover(snapshot, selection).catch(error => {
      logEvent('侧栏尺寸恢复失败', '', true, { source: '侧栏', reason: failureCode(error) });
    });
  }

  window.addEventListener('resize', syncLayout);
  document.addEventListener('visibilitychange', onVisibility);
  chrome.windows.onFocusChanged.addListener(onFocus);
  return () => {
    before = undefined;
    releaseLayout();
    window.removeEventListener('resize', syncLayout);
    document.removeEventListener('visibilitychange', onVisibility);
    chrome.windows.onFocusChanged.removeListener(onFocus);
  };
}
