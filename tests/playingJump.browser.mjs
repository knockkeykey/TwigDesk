// Build first, then run with CHROME_BIN pointing at Chrome for Testing.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { clickElement, launchExtension, settledRect, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-audio-'));
const fixture = await dailyPages();
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, [
    '--disable-audio-output', '--autoplay-policy=no-user-gesture-required', '--window-size=1280,900',
  ]);
  const options = await browser.page('options.html');
  await options.cdp('Runtime.evaluate', {
    expression: 'chrome.windows.getCurrent().then(w => chrome.sidePanel.open({ windowId: w.id }))',
    userGesture: true, awaitPromise: true,
  });
  const dock = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html')), 'panel');
  const panel = await browser.attach(dock.targetId);
  const button = '.sp-playing-button';
  const visible = sel => until(() => panel.run(s => !!document.querySelector(s), sel), sel);
  const expectToast = (view, name) => until(() => view.run(name =>
    document.querySelector('.sp-toast[data-presence="open"]')?.textContent === `已回到「Daily ${name}」`, name),
    'return confirmation for ' + name);
  const point = sel => panel.run(s => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, sel);
  const mouse = (type, pos) => panel.cdp('Input.dispatchMouseEvent',
    { type, ...pos, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const hold = async (sel = button) => {
    const pos = await point(sel);
    await mouse('mousePressed', pos);
    await visible(sel + '[data-hold="pressing"] .sp-return-ring-fill');
    return pos;
  };
  const play = async (name, otherWindow = false) => {
    const url = fixture.url(name);
    const tab = await options.run(async (url, other) => other
      ? (await chrome.windows.create({ url })).tabs[0] : chrome.tabs.create({ url }), url, otherWindow);
    const target = await until(async () => (await browser.targets()).find(t => t.url === url), name);
    const page = await browser.attach(target.targetId);
    await page.run(async () => {
      const context = window.testAudio = new AudioContext();
      const tone = context.createOscillator();
      tone.frequency.value = 2;
      tone.connect(context.destination);
      tone.start();
      await context.resume();
    });
    return { ...tab, page };
  };
  const info = id => panel.run(id => chrome.tabs.get(id), id);
  const back = async () => {
    await options.cdp('Page.bringToFront');
    await until(() => panel.run(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url.endsWith('/options.html')), 'options active');
  };
  const first = await play('first');
  await back();
  // The options tab can be active before the dock becomes visible. Its
  // visibilitychange would otherwise re-open the group during the collapse.
  await until(() => panel.run(() => !document.hidden && !!document.querySelector('#ungrouped-card .tab-row.is-active')),
    'active row in visible dock');
  await visible(button + '[data-presence="open"]');
  const outside = { x: 5, y: 500 };
  await hold();
  await mouse('mouseMoved', outside);
  await delay(450);
  await mouse('mouseReleased', outside);
  assert.equal((await info(first.id)).active, false);
  assert.equal((await info(first.id)).mutedInfo.muted, false);
  assert.equal(await panel.run(() => !!document.querySelector('.sp-toast')), false);
  await settledRect(panel, '#tab-row-' + first.id);
  const collapsed = await panel.run(windowId => chrome.runtime.sendMessage({
    type: 'SET_UNGROUPED_COLLAPSED', windowId, collapsed: true,
  }), first.windowId);
  assert.ok(collapsed.ok, collapsed.error);
  await until(() => panel.run(id => !document.querySelector('#tab-row-' + id), first.id), 'collapsed source');
  for (const muted of [false, true]) {
    if (muted) {
      await clickElement(panel, button);
      await visible(button + '[aria-pressed="true"]');
      await first.page.run(() => window.testAudio.suspend());
      await until(async () => !(await info(first.id)).audible, 'paused muted source');
    }
    const pos = await hold();
    await until(async () => (await info(first.id)).active, 'jump on hold');
    await mouse('mouseReleased', pos);
    await visible('#tab-row-' + first.id + '.locate-pulse');
    await expectToast(panel, 'first');
    await until(() => panel.run(() => !document.querySelector('.sp-toast')), 'confirmation auto-dismissed');
    await delay(200);
    assert.equal((await info(first.id)).mutedInfo.muted, muted);
    await back();
  }
  console.log('PASS early cancel, collapsed source, muted pause, locate and release without changing mute');
  await first.page.run(() => window.testAudio.resume());
  await until(async () => (await info(first.id)).audible, 'resumed source');
  await clickElement(panel, button);
  await visible(button + '[aria-pressed="false"]');
  const second = await play('second', true);
  await options.cdp('Runtime.evaluate', {
    expression: `chrome.sidePanel.open({ windowId: ${second.windowId} })`,
    userGesture: true, awaitPromise: true,
  });
  const otherDock = await until(async () => (await browser.targets()).find(t =>
    t.url === dock.url && t.targetId !== dock.targetId), 'second window panel');
  const otherPanel = await browser.attach(otherDock.targetId);
  await back();
  await visible('.sp-playing-count');
  const item = id => '[data-recent-tab-id="' + id + '"]';
  const pos = await hold();
  await visible(item(second.id));
  await mouse('mouseReleased', pos);
  await visible(item(first.id));
  assert.equal((await info(first.id)).mutedInfo.muted, false);
  await clickElement(panel, item(first.id));
  await until(async () => (await info(first.id)).active, 'click first');
  await back();
  await clickElement(panel, button);
  await visible(button + '[aria-pressed="true"]');
  await hold();
  await visible(item(second.id));
  await settledRect(panel, item(second.id));
  const target = await point(item(second.id));
  await mouse('mouseMoved', target);
  await visible(item(second.id) + ' .sp-recent-release-cue');
  await mouse('mouseReleased', target);
  await until(() => panel.run(async id => (await chrome.windows.getLastFocused()).id === id, second.windowId), 'second window focused');
  await expectToast(otherPanel, 'second');
  await expectToast(panel, 'second');
  for (const tab of [first, second]) assert.equal((await info(tab.id)).mutedInfo.muted, true);
  console.log('PASS multi-source click, muted drag-to-select across windows, mute preserved');
  await back();
  await hold();
  await visible(item(first.id));
  await mouse('mouseMoved', outside);
  await visible('.sp-recent-hold-hint');
  await mouse('mouseReleased', outside);
  await visible(button + '[aria-expanded="false"]');
  assert.equal((await info(first.id)).active, false);
  await clickElement(panel, button, { button: 'right' });
  await visible(item(first.id));
  await clickElement(panel, item(first.id));
  await until(async () => (await info(first.id)).active, 'context menu jump');
  await back();
  const previous = await hold('.sp-return-button');
  await visible(item(first.id));
  await mouse('mouseReleased', previous);
  await clickElement(panel, item(first.id));
  await until(async () => (await info(first.id)).active, 'recent jump');
  console.log('PASS outside cancel, right-click and recent button regression');
} finally {
  await browser?.close();
  await fixture.close();
  await rm(profile, { recursive: true, force: true });
}
