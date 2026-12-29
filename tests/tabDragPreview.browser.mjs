// Build first, then run with node tests/tabDragPreview.browser.mjs <Chrome for Testing executable>.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-preview-'));
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html');
  res.end('<title>Preview fixture</title>');
}).listen(0, '127.0.0.1');
let browser;
try {
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  browser = await launchExtension(process.argv[2], profile, ['--window-size=1220,854']);
  const { targetId } = await browser.cdp('Target.createTarget', { url });
  const page = await browser.attach(targetId);
  const launcher = await browser.page('options.html');
  const tab = await launcher.run(async address => {
    const [source] = await chrome.tabs.query({ url: address });
    const groupId = await chrome.tabs.group({ tabIds: [source.id] });
    await chrome.tabGroups.update(groupId, { title: 'Drag workspace' });
    return source;
  }, url);
  const opened = await launcher.cdp('Runtime.evaluate', {
    expression: `chrome.sidePanel.open({windowId:${tab.windowId}})`, userGesture: true, awaitPromise: true,
  });
  assert.equal(opened.exceptionDetails, undefined);
  // Visit a non-adjacent tab immediately before the dragged one.
  const previousId = await launcher.run(async () => {
    const previous = await chrome.tabs.create({ url: 'chrome://version/', active: true });
    return previous.id;
  });
  await page.cdp('Page.bringToFront');
  const target = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html')), 'docked panel');
  const panel = await browser.attach(target.targetId);
  const mouse = (type, x, y) => panel.cdp('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  const hasOverlay = () => page.run(() => !!document.querySelector('html > div[aria-hidden=true]'));
  const windows = () => launcher.run(() => chrome.windows.getAll().then(list => list.length));
  const original = await windows();
  async function startDrag() {
    const [x, y] = await until(() => panel.run(id => {
      const row = document.querySelector(`.ws-card #tab-row-${id} .tab-title`);
      if (!row || row.textContent !== 'Preview fixture') return null;
      const rect = row.getBoundingClientRect();
      return [Math.floor(rect.left + 20), Math.floor(rect.top + 6)];
    }, tab.id), 'source row');
    await mouse('mousePressed', x, y);
    await mouse('mouseMoved', x + 8, y);
    await until(() => panel.run(() => document.querySelector('.tab-drag-preview .tab-title')?.textContent === 'Preview fixture'), 'floating title');
  }

  async function dragOut() {
    await startDrag();
    await mouse('mouseMoved', -200, 240);
    await until(hasOverlay, 'miniature window on the adjacent page');
    assert.equal(await panel.run(() => !!document.querySelector('.tab-drag-preview.is-detaching')), true);
    assert.equal(await windows(), original, 'no real window until release');
  }

  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 351, height: 800, deviceScaleFactor: 1, mobile: false });
  await startDrag();
  const cardWidth = await panel.run(() => document.querySelector('.ws-card').offsetWidth);
  await mouse('mouseMoved', 2, 200);
  const [x, y] = await until(() => panel.run(() => {
    const dock = document.querySelector('.quick-drop-dock[data-presence="open"]');
    const chip = dock?.querySelector('.quick-drop-chip.is-new');
    if (!chip || dock.getAnimations().length) return null;
    const rect = chip.getBoundingClientRect();
    return [rect.left + rect.width / 2, rect.top + rect.height / 2];
  }), 'new workspace target');
  await mouse('mouseMoved', x, y);
  await until(() => panel.run(() => !!document.querySelector('.quick-drop-chip.is-new.is-over')), 'hover new workspace');
  // A card can still be scaling into view when the dock has finished opening.
  // Compare the same layout and visual widths after that motion settles.
  await until(() => panel.run(() => !document.querySelector('.ws-card').getAnimations()
    .some(a => a.playState === 'running' && a.effect.getTiming().iterations === 1)), 'card motion settles');
  assert.ok(await panel.run(width => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const dock = box('.quick-drop-dock');
    const chips = document.querySelector('.quick-drop-chips');
    return box('.ws-card').width === width && box('.ws-title').width > 0 &&
      chips.scrollWidth === chips.clientWidth &&
      dock.left > innerWidth / 2 && dock.right <= innerWidth &&
      dock.top < box('.ws-card').bottom && box('.tab-drag-preview').right <= dock.left;
  }, cardWidth), 'narrow dock floats on the right without shrinking cards or covering the preview');
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await mouse('mouseReleased', x, y);
  await until(() => panel.run(() => !document.querySelector('.quick-drop-dock, .tab-drag-preview')), 'dock dismissed');
  await panel.cdp('Emulation.clearDeviceMetricsOverride');

  await dragOut();
  await mouse('mouseMoved', -5, 240);
  await until(async () => !await hasOverlay(), 'return to the threshold clears preview');
  await mouse('mouseMoved', -200, 240);
  await until(hasOverlay, 're-enter page');
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await mouse('mouseReleased', -200, 240);
  await until(() => panel.run(() => !document.querySelector('.tab-drag-preview, .is-drag-source')), 'spring back');
  assert.equal(await hasOverlay(), false);
  assert.equal(await windows(), original);
  await dragOut();
  await mouse('mouseReleased', -200, 240);
  await until(async () => await windows() === original + 1, 'detach on release');
  assert.notEqual(await launcher.run(async id => (await chrome.tabs.get(id)).windowId, tab.id), tab.windowId);
  assert.equal(await launcher.run(async id => (await chrome.tabs.get(id)).active, previousId), true,
    'source window returns to the last visited tab even when it is not adjacent');
  await until(() => launcher.run(async id => {
    const { state } = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    return state.tabs[id]?.active;
  }, previousId), 'sidebar highlights the same previous tab');
  await until(async () => !await hasOverlay(), 'page preview dismissed');
  console.log('PASS docked panel drag preview, threshold, Escape and release into a new window');
} finally {
  await browser?.close();
  server.close();
  await rm(profile, { recursive: true, force: true });
}
