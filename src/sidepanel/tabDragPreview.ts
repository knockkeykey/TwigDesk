import { tr } from '../shared/i18n';
import type { AnchorPreview } from './pointerDrag';
import { MOTION_EASE_OUT, prefersReducedMotion } from '../shared/motion';

export function createTabDragPreview(row: HTMLElement, content: HTMLElement | null, origin: DOMRect, anchor: AnchorPreview) {
  const initialScroll = content?.scrollTop ?? 0;
  const card = document.createElement('div');
  card.className = 'tab-drag-preview';
  card.inert = true;
  const follow = anchor(card);
  const icon = row.querySelector('.tab-favicon, .tab-favicon-fallback, .tab-status-icon');
  if (icon) card.append(icon.cloneNode(true));
  const title = document.createElement('span');
  title.className = 'tab-title';
  const isVirtual = row.classList.contains('is-virtual');
  title.textContent = row.querySelector('.tab-title')?.textContent || (isVirtual ? '' : tr("新标签页"));
  if (isVirtual) {
    card.classList.add('is-virtual');
    card.style.minHeight = `${origin.height}px`;
    const header = getComputedStyle(row, '::after');
    const fill = header.backgroundColor;
    card.style.border = header.border;
    card.style.background = `linear-gradient(${fill}, ${fill}), var(--bg-surface)`;
  }
  const hint = document.createElement('span');
  hint.className = 'tab-drag-hint';
  hint.textContent = tr("松开以移至新窗口");
  card.append(title, hint);
  (content?.parentElement ?? document.body).append(card);

  const reduce = prefersReducedMotion();
  if (!reduce) {
    card.animate([{ scale: '0.94', opacity: 0.4 }, { scale: '1', opacity: 1 }],
      { duration: 140, easing: MOTION_EASE_OUT });
  }

  // Only send the localized label and relative pointer geometry to the page. Keep tab metadata inside the panel.
  let port: chrome.runtime.Port | undefined;
  let requested = false;
  let lastPoint: PointerEvent | undefined;
  function sendPreview(message: object | 'detach' | null) {
    // A navigation can disconnect the page mid-drag. The drop must still complete.
    try { port?.postMessage(message); } catch { port = undefined; }
  }

  function moveOnPage(event: PointerEvent) {
    const x = event.clientX < 0 ? event.clientX : event.clientX - window.innerWidth;
    sendPreview({ label: tr("↗  新窗口"), x, y: event.clientY, height: window.innerHeight, dpr: window.devicePixelRatio });
  }

  async function connectPage() {
    requested = true;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!lastPoint) {
      requested = false;
      return;
    }
    if (!tab?.id || !/^https?:/.test(tab.url ?? '')) return;
    port = chrome.tabs.connect(tab.id, { name: 'tab-drag-preview', frameId: 0 });
    port.onDisconnect.addListener(() => {
      // A restricted page or a tab opened before the last extension reload may have no content script.
      void chrome.runtime.lastError;
      port = undefined;
    });
    moveOnPage(lastPoint);
  }

  function move(event: PointerEvent, detach: boolean) {
    const { clientX, clientY, screenX } = event;
    card.classList.toggle('is-detaching', detach);
    follow(event);

    const overPage = detach && (clientX < 0 || clientX > window.innerWidth) &&
      clientY >= 0 && clientY < window.innerHeight &&
      screenX >= window.screenX && screenX < window.screenX + window.outerWidth;
    if (overPage) {
      lastPoint = event;
      if (!requested) void connectPage().catch(() => {});
      else moveOnPage(event);
    } else if (lastPoint) {
      lastPoint = undefined;
      sendPreview(null);
    }
  }

  function finish(outcome: 'cancel' | 'drop' | 'detach') {
    lastPoint = undefined;
    if (outcome === 'detach') sendPreview('detach');
    port?.disconnect();
    const slot = outcome === 'drop' ? content?.querySelector('.tab-drop-indicator') : null;
    if ((outcome === 'drop' && !slot) || reduce || !row.isConnected) {
      card.remove();
      return;
    }
    const target = slot?.getBoundingClientRect() ?? origin;
    const from = card.getBoundingClientRect();
    const dx = target.left + target.width / 2 - from.left - from.width / 2;
    const dy = target.top - from.top + (slot ? 0 : initialScroll - (content?.scrollTop ?? 0));
    const exit = outcome === 'detach' ? 'scale(1.06)' : `translate(${dx}px, ${dy}px) scale(.94)`;
    const animation = card.animate([{ transform: 'none', opacity: 1 }, { transform: exit, opacity: 0 }],
      { duration: outcome === 'detach' ? 120 : 180, easing: MOTION_EASE_OUT, fill: 'forwards' });
    animation.onfinish = animation.oncancel = () => card.remove();
  }
  return { move, finish };
}
