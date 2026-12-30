import { DEMO_ICONS } from '../demo/demoIcons';
import { startLanguage, tr } from '../shared/i18n';
import { currentSide, openAppearance, guideKey, type GuideRequest } from '../shared/panelPlacement';
import { play } from './animation';

const button = document.querySelector<HTMLButtonElement>('#open')!;
const settings = document.querySelector<HTMLButtonElement>('#placement')!;
const message = document.querySelector<HTMLElement>('#message')!;
const marker = document.querySelector<SVGRectElement>('#marker')!;
const where = document.querySelector<HTMLElement>('#where')!;

async function refreshPlacement() {
  const side = await currentSide();
  marker.style.visibility = side ? 'visible' : 'hidden';
  marker.setAttribute('x', side === 'left' ? '3' : '11');
  where.textContent = side ? tr('当前在{0}侧', side === 'left' ? tr('左') : tr('右')) : tr('侧边栏放在哪一边');
}

function openWelcomePanel(windowId: number, changeSide: boolean) {
  return async () => {
    button.disabled = settings.disabled = true;
    try {
      // Opening the panel must remain inside the button's user gesture.
      await chrome.sidePanel.open({ windowId });
    } catch {
      message.textContent = tr('请点击浏览器工具栏「扩展程序」中的 TwigDesk 打开侧边栏。');
      button.disabled = settings.disabled = false;
      return;
    }
    const initial = await currentSide();
    let failed = false;
    if (changeSide) {
      try {
        await openAppearance(windowId);
      } catch {
        failed = true;
      }
    }
    const request: GuideRequest = { initial, failed, expires: Date.now() + 15000 };
    await chrome.storage.session.set({ [guideKey(windowId)]: request }).catch(() => {});
    window.close();
  };
}

document.querySelector<HTMLButtonElement>('#skip')!.onclick = () => window.close();
window.addEventListener('focus', refreshPlacement);
for (const img of document.querySelectorAll<HTMLImageElement>('[data-icon]')) {
  img.src = DEMO_ICONS[img.dataset.icon as keyof typeof DEMO_ICONS];
}
void startLanguage(() => {
  document.title = tr('欢迎使用 TwigDesk');
  for (const el of document.querySelectorAll<HTMLElement>('[data-text]')) {
    el.textContent = tr(el.dataset.text!);
  }
  void refreshPlacement();
  document.body.dataset.ready = 'true';
  play();
});

function bindWindow(windowId: number) {
  button.onclick = openWelcomePanel(windowId, false);
  settings.onclick = openWelcomePanel(windowId, true);
  button.disabled = settings.disabled = false;
}

// Keep the user gesture synchronous even if this page is dragged to a new window.
void chrome.tabs.getCurrent().then((tab) => {
  if (!tab) return;
  bindWindow(tab.windowId);
  chrome.tabs.onAttached.addListener((id, { newWindowId }) => {
    if (id === tab.id) bindWindow(newWindowId);
  });
});
