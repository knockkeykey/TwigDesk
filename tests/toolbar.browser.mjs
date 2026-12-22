// Build first, then run with Chrome for Testing and an isolated profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-toolbar-'));
const defaults = ['undo', 'redo', 'collapse', 'playing', 'locate', 'recent', 'add'];
const tile = key => `[data-flip-key="${key}"]`;
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, ['--window-size=1440,940']);
  const options = await browser.page('options.html#toolbar');
  await options.cdp('Page.bringToFront');
  await options.cdp('Runtime.evaluate', {
    expression: 'chrome.windows.getCurrent().then(w => chrome.sidePanel.open({windowId:w.id}))',
    userGesture: true, awaitPromise: true,
  });
  const dock = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html')), 'panel');
  const panel = await browser.attach(dock.targetId);
  const click = sel => clickElement(options, sel);
  const check = async (buttons, index = 0) => {
    const expected = [...buttons];
    expected.splice(index, 0, 'search');
    await until(() => options.run(async keys => {
      const active = [...document.querySelectorAll('.toolbar-items [data-flip-key]')].map(el => el.dataset.flipKey);
      const stored = (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1;
      return active.join() === keys.join() && !stored?.settings.toolbarSearchHidden &&
        stored?.settings.toolbarSearchIndex === keys.indexOf('search') &&
        stored?.settings.toolbarOrder?.join() === keys.filter(k => k !== 'search').join();
    }, expected), 'saved ' + expected.join());
    await until(() => panel.run(keys => {
      const actual = [...document.querySelectorAll('.sp-actions [data-toolbar-key]')].map(el => el.dataset.toolbarKey);
      return document.querySelector('.sp-search-input') && actual.join() === keys.join();
    }, expected.filter(k => k !== 'playing')), 'live toolbar');
    await delay(270);
  };
  async function drag(key, sel, fraction = 0.5) {
    const [from, to] = await options.run((source, target, fraction) => {
      document.querySelector('#toolbar').scrollIntoView({ block: 'center' });
      return [source, target].map((selector, i) => {
        const r = document.querySelector(selector).getBoundingClientRect();
        return { x: r.left + r.width * (i ? fraction : 0.5), y: r.top + r.height / 2 };
      });
    }, tile(key) + ' .toolbar-tool', sel, fraction);
    const mouse = (type, pos, buttons) => options.cdp('Input.dispatchMouseEvent',
      { type, ...pos, buttons, button: 'left', clickCount: 1 });
    await mouse('mouseMoved', from, 0);
    await mouse('mousePressed', from, 1);
    for (let i = 1; i <= 12; i++) {
      await mouse('mouseMoved', { x: from.x + (to.x - from.x) * i / 12, y: from.y + (to.y - from.y) * i / 12 }, 1);
    }
    await mouse('mouseMoved', to, 1);
    await mouse('mouseReleased', to, 0);
  }
  async function screenshot(name) {
    if (!process.env.TOOLBAR_SCREENSHOTS) return;
    await options.run(() => document.querySelector('#toolbar').scrollIntoView({ block: 'center' }));
    await options.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    const clip = await options.run(() => {
      const { x, y, width, height } = document.querySelector('#toolbar').getBoundingClientRect();
      const padding = innerWidth < 500 ? 30 : 10;
      return { x: x + scrollX - 10, y: y + scrollY - padding, width: width + 20, height: height + padding + 10, scale: 1 };
    });
    const { data } = await options.cdp('Page.captureScreenshot', { clip, captureBeyondViewport: true });
    await writeFile(join(process.env.TOOLBAR_SCREENSHOTS, name + '.png'), Buffer.from(data, 'base64'));
  }

  const resizePanel = width => panel.cdp('Emulation.setDeviceMetricsOverride',
    { width, height: 670, mobile: false, deviceScaleFactor: 1 });
  const slider = '#toolbar input[type=range]';
  async function resizeSearch(fraction) {
    const { left, y, width } = await options.run(sel => {
      const el = document.querySelector(sel);
      el.scrollIntoView({block:'center'});
      const r = el.getBoundingClientRect();
      return { left: r.left, y: r.top + r.height / 2, width: r.width };
    }, slider);
    const mouse = (type, pos, buttons) => options.cdp('Input.dispatchMouseEvent',
      { type, x: left + width * pos, y, buttons, button: 'left', clickCount: 1 });
    await mouse('mouseMoved', .75, 0);
    await mouse('mousePressed', .75, 1);
    await mouse('mouseMoved', fraction, 1);
    await mouse('mouseReleased', fraction, 0);
    return options.run(sel => document.querySelector(sel).valueAsNumber, slider);
  }
  // Measure final positions after the toolbar finishes moving, including sound button removal.
  const waitForLayout = () => until(() => panel.run(() =>
    [...document.querySelector('.sp-actions').children].every(el =>
      !el.getAnimations().some(animation => animation.playState === 'running'))), 'toolbar layout settled');
  const checkWidth = async value => {
    await until(() => options.run(async (selector, value) => {
      const stored = (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1;
      return document.querySelector(selector).valueAsNumber === value && stored.settings.toolbarSearchWidth === value;
    }, slider, value), 'saved width ' + value);
    await until(() => panel.run(value => +getComputedStyle(document.querySelector('.sp-actions'))
      .getPropertyValue('--search-width') === value / 100, value), 'live width');
    await waitForLayout();
    const { input, offsets } = await panel.run(() => {
      const row = document.querySelector('.sp-actions');
      const { left, width } = row.getBoundingClientRect();
      const search = row.querySelector('.sp-search-bar').getBoundingClientRect();
      const icons = [...row.children].filter(el => !el.matches('.sp-search-bar'));
      const wrapped = search.width === width;
      const slot = (wrapped ? width : width - search.width - 6) / icons.length;
      const offsets = icons.map((el, i) => {
        const r = el.getBoundingClientRect();
        const x = left + slot * (i + .5) + (!wrapped && r.left > search.left ? search.width + 6 : 0);
        return r.left + r.width / 2 - x;
      });
      return { input: search.width, offsets };
    });
    assert.ok(offsets.every(x => Math.abs(x) < 1), JSON.stringify({input, offsets}));
    return input;
  };
  for (const width of [240, 280, 360, 420]) {
    await resizePanel(width);
    await until(() => panel.run(() => {
      const footer = document.querySelector('.sp-footer')?.getBoundingClientRect();
      const rect = selector => document.querySelector('.sp-footer ' + selector)?.getBoundingClientRect();
      const quest = rect('.sp-quests');
      const progress = document.querySelector('.sp-quests .sp-quests-text');
      const ring = document.querySelector('.sp-quests .sp-quests-ring');
      const feedbackEl = document.querySelector('.sp-feedback');
      const feedback = rect('.sp-feedback');
      const settings = rect('[aria-label="设置"]');
      const centered = footer && feedback &&
        Math.abs((feedback.left + feedback.right) / 2 - (footer.left + footer.right) / 2) <= 1.5;
      return progress?.textContent === '新手任务' && progress.scrollWidth <= progress.clientWidth &&
        !!ring && feedbackEl?.textContent === '反馈问题' && centered &&
        quest && feedback && settings && quest.right <= feedback.left && feedback.right <= settings.left &&
        settings.top < feedback.bottom && settings.bottom > feedback.top &&
        innerWidth - settings.right <= 10 && settings.right <= innerWidth &&
        innerHeight - settings.bottom <= 8 && settings.bottom <= innerHeight;
    }), 'settings at bottom right, feedback centered and quest ring clear at ' + width);
  }
  await check(defaults);
  assert.ok(await options.run(() =>
    !document.body.textContent.includes('修改即时生效') &&
    !document.querySelector('[aria-label="撤销设置修改"], [aria-label="重做设置修改"]') &&
    document.querySelector('.opt-status').textContent === ''));
  await screenshot('toolbar-default');
  const wide = await checkWidth(100);
  assert.equal(await options.run(() => !!document.querySelector('.toolbar-resize')), false);
  await drag('search', tile('locate'), .2);
  await check(defaults, 4);
  const ratio = await resizeSearch(.5);
  const middle = await checkWidth(ratio);
  await screenshot('toolbar-resized');
  await options.cdp('Page.reload');
  await until(() => options.run(() => document.readyState === 'complete' && !!document.querySelector('.toolbar-strip'))
    .catch(() => false), 'reload reordered search');
  await check(defaults, 4);
  assert.equal(await checkWidth(ratio), middle);
  await drag('search', tile('add'), .8);
  await check(defaults, defaults.length);
  assert.equal(await checkWidth(ratio), middle);
  await drag('search', tile('undo'), .2);
  await check(defaults);
  console.log('PASS search at middle, end and start, slider, saved position after reload');
  await clickElement(panel, '.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'temporary filter' });
  await drag('search', '.toolbar-stash');
  const checkHidden = async () => {
    await until(() => options.run(async () =>
      !!document.querySelector('.toolbar-stash [data-flip-key=search]') && document.querySelector('#toolbar input[type=range]').disabled &&
      (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1.settings.toolbarSearchHidden),
      'saved hidden search');
    await until(() => panel.run(() => !document.querySelector('.sp-search-bar') &&
      document.querySelector('.sp-actions').offsetWidth === document.querySelector('.sp-header-row').offsetWidth),
      'full-width actions');
    await waitForLayout();
    assert.ok(await panel.run(() => {
      const actions = document.querySelector('.sp-actions');
      const { left, width } = actions.getBoundingClientRect();
      return [...actions.children].every((el,i) => {
        const r = el.getBoundingClientRect();
        return Math.abs(r.left + r.width / 2 - left - width * (i + .5) / actions.children.length) < 1;
      });
    }));
  };
  await checkHidden();
  await screenshot('toolbar-search-stashed');
  await options.cdp('Page.reload');
  await until(() => options.run(() => document.readyState === 'complete' && !!document.querySelector('.toolbar-stash'))
    .catch(() => false), 'reload with search hidden');
  await checkHidden();
  await panel.cdp('Input.dispatchKeyEvent', {type:'keyDown', key:'k', modifiers:2, windowsVirtualKeyCode:75});
  await until(() => panel.run(() => document.activeElement.matches('.sp-search-input') && !document.activeElement.value),
    'shortcut opens temporary search with filter cleared');
  await panel.cdp('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', windowsVirtualKeyCode:27});
  await checkHidden();
  await drag('search', tile('collapse'), .8);
  await check(defaults, 3);
  assert.equal(await checkWidth(ratio), middle);
  await click(tile('search') + ' .toolbar-badge');
  await checkHidden();
  await click(tile('search') + ' .toolbar-tool');
  await check(defaults, defaults.length);
  await drag('search', tile('undo'), .2);
  await check(defaults);
  assert.equal(await checkWidth(ratio), middle);
  console.log('PASS stash search, reload, temporary shortcut, drag and click restore with saved width');
  await resizeSearch(0);
  const narrow = await checkWidth(0);
  assert.ok(narrow >= 80 && narrow < middle && middle < wide, JSON.stringify({narrow, middle, wide}));
  await screenshot('toolbar-compact');
  console.log('PASS width control and equal icon spacing', { narrow, middle, wide });
  await click(tile('locate') + ' .toolbar-badge');
  await check(defaults.filter(k => k !== 'locate'));
  await until(() => options.run(() => {
    const toast = document.querySelector('.opt-status');
    const rect = toast.getBoundingClientRect();
    return toast.textContent === '设置已保存' && rect.height > 0 && rect.bottom <= innerHeight &&
      rect.top >= 0 && getComputedStyle(toast).pointerEvents === 'none';
  }), 'visible save notification');
  await screenshot('toolbar-removed');
  await checkWidth(0);
  await drag('locate', tile('undo'), .2);
  const first = ['locate', ...defaults.filter(k => k !== 'locate')];
  await check(first);
  await drag('add', tile('locate'), .2);
  const moved = ['add', ...first.slice(0, -1)];
  await check(moved);
  console.log('PASS remove, drag from stash, reorder, live sync');
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 240, height: 670, mobile: false, deviceScaleFactor: 1 });
  await clickElement(panel, '.sp-add-wrap > button');
  await until(() => panel.run(() => {
    const menu = document.querySelector('.sp-add-menu[data-presence="open"]');
    const rect = menu?.getBoundingClientRect();
    return rect && rect.left >= 0 && rect.right <= innerWidth;
  }), 'New menu inside narrow panel');
  assert.ok(await options.run(() => [
    { key: 'z', metaKey: true }, { key: 'z', metaKey: true, shiftKey: true },
    { key: 'z', ctrlKey: true }, { key: 'y', ctrlKey: true },
  ].every(keys => document.body.dispatchEvent(new KeyboardEvent('keydown', { ...keys, bubbles: true, cancelable: true })))));
  await until(() => options.run(() => !document.querySelector('.opt-status').textContent), 'save notification clears', 4000);
  await check(moved);
  await options.cdp('Page.reload');
  await until(() => options.run(() => document.readyState === 'complete' && !!document.querySelector('.toolbar-strip'))
    .catch(() => false), 'reload');
  await check(moved);
  await checkWidth(0);
  await drag('redo', '.toolbar-stash');
  await check(moved.filter(k => k !== 'redo'));
  await click(tile('redo') + ' .toolbar-tool');
  await check([...moved.filter(k => k !== 'redo'), 'redo']);
  console.log('PASS narrow panel menu, transient save notice, no settings shortcuts, reload, drag to stash and click to add');
  await resizePanel(420);
  await drag('search', tile('playing'), .8);
  await check([...moved.filter(k => k !== 'redo'), 'redo'], 5);
  // Mute a silent fixture in this profile to test the conditional restore button.
  const silentTab = await options.run(async () => {
    const tab = await chrome.tabs.create({ url: 'chrome://version/', active: false });
    await chrome.tabs.update(tab.id, { muted: true });
    return tab.id;
  });
  const sound = '.sp-playing-button[aria-pressed="true"]';
  await until(() => panel.run(sel => !!document.querySelector(sel), sound), 'sound restore');
  await checkWidth(0);
  assert.ok(await panel.run(() => !!document.querySelector('.sp-playing-button + .sp-search-bar')));
  await click(tile('playing') + ' button.toolbar-badge');
  await until(() => panel.run(sel => !document.querySelector(sel), sound), 'hide sound restore');
  await delay(270);
  await drag('playing', tile('add'), .2);
  await until(() => panel.run(sel => document.querySelector('.sp-actions > :first-child')?.matches(sel), sound),
    'restore at custom position');
  await checkWidth(0);
  await clickElement(panel, sound);
  await until(() => options.run(async id => !(await chrome.tabs.get(id)).mutedInfo.muted, silentTab), 'restore sound');
  await until(() => panel.run(() => !!document.querySelector('[data-toolbar-key=collapse] + .sp-search-bar')), 'preserve search slot after sound exits');
  await checkWidth(0);
  console.log('PASS conditional sound button, hide, reinsert and unmute');
  await options.cdp('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' },
  ] });
  for (const key of defaults) await click(tile(key) + ' button.toolbar-badge');
  await check([]);
  await screenshot('toolbar-empty');
  await drag('locate', '.toolbar-strip');
  await check(['locate']);
  await click(tile('search') + ' .toolbar-badge');
  await checkHidden();
  await click('.toolbar-reset');
  await check(defaults);
  assert.equal(await options.run(() => getComputedStyle(document.querySelector('.toolbar-strip .toolbar-badge')).animationName), 'none');
  await resizePanel(420);
  assert.equal(await checkWidth(100), wide);
  await screenshot('toolbar-dark');
  await options.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 800, mobile: false, deviceScaleFactor: 1 });
  await delay(250);
  const wrappedRatio = await resizeSearch(.5);
  assert.ok(wrappedRatio > 0 && wrappedRatio < 100);
  await checkWidth(wrappedRatio);
  await screenshot('toolbar-narrow');
  assert.ok(await options.run(() => [...document.querySelectorAll('.toolbar-tile')].every(tile => {
    const r = tile.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth;
  })));
  await drag('search', tile('recent'), .2);
  await check(defaults, 5);
  await options.run(() => document.querySelector('.toolbar-search .toolbar-tool').focus());
  await options.cdp('Input.dispatchKeyEvent', {type:'keyDown', key:'ArrowRight'});
  await check(defaults, 6);
  await drag('search', tile('undo'), .2);
  await check(defaults);
  await drag('undo', tile('add'), .8);
  await check([...defaults.slice(1), 'undo']);
  await options.run(() => document.querySelector('[data-flip-key="undo"] .toolbar-tool').focus());
  for (const key of ['ArrowLeft', 'ArrowRight', 'Delete']) {
    for (const type of ['keyDown', 'keyUp']) await options.cdp('Input.dispatchKeyEvent', { type, key });
    await delay(100);
    if (key === 'ArrowLeft') await check([...defaults.slice(1, -1), 'undo', 'add']);
    if (key === 'ArrowRight') await check([...defaults.slice(1), 'undo']);
  }
  await check(defaults.slice(1));
  console.log('PASS wrapped layout, drag to last slot and keyboard controls');
  console.log('PASS empty toolbar, restore, reduced motion');
} finally {
  try { await browser?.close(); }
  finally { await rm(profile, { recursive: true, force: true }); }
}
