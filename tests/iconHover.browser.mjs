// Build first. CHROME_BIN points at Chrome for Testing, with a disposable profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dailyPages } from './helpers/dailyPages.mjs';
import { clickElement, launchExtension, settledRect, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-icons-'));
const move = (page, x = 2, y = 2) => page.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
const hover = async (page, selector, fraction = .5) => {
  const [x, y] = await page.run((sel, fraction) => {
    const el = document.querySelector(sel);
    el.scrollIntoView({ block: 'nearest' });
    const box = el.getBoundingClientRect();
    return [box.x + fraction * box.width, box.y + box.height / 2];
  }, selector, fraction);
  await move(page, x, y);
};
const tracks = (page, selector, id = 'twigdesk-icon') => page.run((sel, id) =>
  document.querySelector(sel).getAnimations({ subtree: true }).filter(a => a.id === id)
    .map(a => ({ ...a.effect.getTiming(), time: a.currentTime, start: a.startTime })), selector, id);
const started = (page, sel) => until(async () => (await tracks(page, sel))[0], 'icon motion ' + sel, 1500);
const reduced = (page, value) => page.cdp('Emulation.setEmulatedMedia', {
  features: [{ name: 'prefers-reduced-motion', value: value ? 'reduce' : 'no-preference' }],
});
const key = async (page, key, windowsVirtualKeyCode) => {
  for (const type of ['rawKeyDown', 'keyUp']) await page.cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
};
async function verifyMenus(panel, pages) {
  const send = async (type, args = {}) => {
    const result = await panel.run(message => chrome.runtime.sendMessage(message), { type, ...args });
    assert.ok(result.ok, result.error || type);
    return result;
  };
  const { workspace } = await send('CREATE_WORKSPACE', { name: 'Menu', withNewTab: false });
  const workspaceId = workspace.id;
  const add = async (name, parentTabId) => {
    const { tabId } = await (parentTabId ? send('CREATE_CHILD_TAB', { parentTabId }) : send('CREATE_WORKSPACE_TAB', { workspaceId }));
    const url = pages.url(name).replace('127.0.0.1', 'icons.test');
    await panel.run((id, url) => chrome.tabs.update(id, { url }), tabId, url);
    await until(async () => (await send('GET_STATE')).state.tabs[tabId]?.title === 'Daily ' + name, name);
    return tabId;
  };
  const tab = await add('Parent');
  const child = await add('Child', tab);
  const { tabId: virtual } = await send('CREATE_VIRTUAL_TAB', { workspaceId, title: 'Notes', placement: { mode: 'root' } });
  await add('Notes', virtual);
  await panel.cdp('Page.bringToFront');
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 380, height: 610, deviceScaleFactor: 1, mobile: false });
  const row = id => '#tab-row-' + id;
  const menu = '.tab-action-menu';
  const item = menu + ' [role=menuitem]';
  const seen = new Set();
  await until(() => panel.run(id => document.getElementById('tab-row-' + id)?.getBoundingClientRect().height &&
    !document.querySelector('.tree-children[data-state=opening]'), child), 'child visible');
  const check = async (id, more = false) => {
    await clickElement(panel, row(id) + (more ? ' [aria-label="更多操作"]' : ' .tab-title'), { button: more ? 'left' : 'right' });
    // Above the anchor, the menu scales from its bottom edge. Its first
    // item's center can move outside the initial hit target during entry.
    await settledRect(panel, item);
    const entries = await panel.run(s => [...document.querySelectorAll(s)].map((el, i) => {
      el.dataset.motionTest = i;
      return [el.innerText, el.querySelector(':scope > svg')?.dataset.hoverIcon];
    }), item);
    for (const [index, [label, name]] of entries.entries()) {
      assert.ok(name, 'missing animation for ' + label);
      const selector = item + '[data-motion-test="' + index + '"]';
      await move(panel);
      await hover(panel, selector, .58);
      const first = await started(panel, selector + ' svg');
      assert.equal(first.easing, 'cubic-bezier(0.23, 1, 0.32, 1)', label);
      assert.equal(first.iterations, 1);
      assert.ok(await panel.run(s => {
        const button = document.querySelector(s);
        return !button.getAnimations().some(a => a.id === 'twigdesk-icon') && !button.querySelector('kbd')?.getAnimations().length;
      }, selector), 'only the icon animates');
      seen.add(name);
    }
    await move(panel);
    await key(panel, 'End', 35);
    await started(panel, item + ':focus');
    await key(panel, 'Home', 36);
    await started(panel, item + ':focus');
    await key(panel, 'Escape', 27);
    await until(() => panel.run(s => !document.querySelector(s), menu), 'dismiss menu');
    return entries.map(([, name]) => name);
  };
  const primary = await check(tab);
  const more = await check(tab, true);
  assert.deepEqual(more, primary.filter(name => name !== 'emoji'));
  await check(virtual);
  await check(virtual, true);
  await clickElement(panel, row(tab), { modifiers: 4 });
  await clickElement(panel, row(child), { modifiers: 4 });
  const multi = await check(child);
  assert.deepEqual(multi, ['parent', 'link', 'close']);
  assert.deepEqual(await check(child, true), multi);
  assert.deepEqual([...seen].sort(), ['add', 'ai', 'appearance', 'child', 'close', 'copy', 'emoji', 'link', 'parent',
    'pencil', 'replace', 'restore', 'sibling', 'tags']);
  console.log('PASS all 14 tab menu icons via context menu and More, scrolling, keyboard, virtual and multi-select');
}

const pages = await dailyPages();
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, [
    '--no-proxy-server', '--host-resolver-rules=MAP icons.test 127.0.0.1',
    '--disable-audio-output', '--autoplay-policy=no-user-gesture-required',
    '--window-size=1280,950', '--disable-backgrounding-occluded-windows',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  ]);
  const options = await browser.page('options.html#motion');
  await options.cdp('Page.bringToFront');
  const ready = () => until(() => options.run(() => !!document.querySelector('#motion .motion-tools select')).catch(() => false), 'motion settings');
  await ready();
  const select = (sel, value) => options.run((sel, value) => {
    const input = document.querySelector(sel);
    input.value = value;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, sel, value);
  const toggle = '#motion [role=switch]';
  const saved = () => options.run(async () => (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).state.settings);
  await select('#motion .opt-row select', 'linear');
  await select('.motion-tools select', 'iconHover');
  const grid = '.icon-samples';
  await until(() => options.run(() => document.querySelectorAll('.icon-samples button').length === 45), '45 samples');
  await options.run(() => document.querySelector('#motion').scrollIntoView({ block: 'center' }));
  if (process.env.ICON_SCREENSHOT) {
    const clip = await options.run(() => {
      const { x, y, width, height } = document.querySelector('#motion').getBoundingClientRect();
      return { x: x + scrollX - 16, y: y + scrollY - 16, width: width + 32, height: height + 32, scale: 1 };
    });
    const { data } = await options.cdp('Page.captureScreenshot', { captureBeyondViewport: true, clip });
    await writeFile(process.env.ICON_SCREENSHOT, Buffer.from(data, 'base64'));
  }
  const selectors = await options.run(() => [...document.querySelectorAll('.icon-samples [role=group]')].flatMap((group, i) =>
    [...group.querySelectorAll('svg')].map(el => '.icon-samples > div:nth-child(' + (i + 1) + ') [data-hover-icon="' + el.dataset.hoverIcon + '"]')));
  for (const sel of selectors) {
    await hover(options, sel);
    const a = await started(options, sel);
    assert.ok(a.duration >= 700 && a.duration <= 900 && a.iterations === 1 && a.easing === 'linear', sel);
    const check = await options.run(async sel => {
      const svg = document.querySelector(sel);
      const list = svg.getAnimations({ subtree: true }).filter(a => a.id === 'twigdesk-icon');
      for (const anim of list) { anim.pause(); anim.currentTime = anim.effect.getTiming().duration * .35; }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const dot = document.querySelector('.curve-plot circle');
      return [list.some(a => getComputedStyle(a.effect.target).transform !== 'none'),
        dot.cx.baseVal.value, dot.cy.baseVal.value];
    }, sel);
    assert.deepEqual(check, [true, 105, 56], sel);
  }
  console.log('PASS 45 hover samples with synchronized speed markers');
  await clickElement(options, '[data-preset="out"]');
  await until(async () => (await saved()).motionCurves.iconHover === 'out', 'icon override');
  const nav = await options.run(() => [...document.querySelectorAll('.opt-nav-item')].map(el => '#' + el.id));
  assert.equal(nav.length, 9);
  for (const sel of nav) {
    await hover(options, sel, .75);
    assert.equal((await started(options, sel)).easing, 'cubic-bezier(0.23, 1, 0.32, 1)');
  }
  const search = '#opt-tab-general';
  await hover(options, search);
  const before = await options.run(async sel => {
    const a = document.querySelector(sel).getAnimations({ subtree: true }).find(a => a.id === 'twigdesk-icon');
    await a.ready;
    return a.startTime;
  }, search);
  await hover(options, search + ' svg');
  assert.equal((await started(options, search)).start, before);
  await move(options);
  assert.equal((await tracks(options, search, 'twigdesk-icon-return'))[0].duration, 150);
  await hover(options, search);
  assert.equal((await tracks(options, search, 'twigdesk-icon-return')).length, 0);
  await started(options, search);
  await until(async () => !(await tracks(options, search)).length, 'one-shot finished');
  await move(options);
  await options.run(() => document.querySelector('#opt-tab-appearance').focus());
  await key(options, 'ArrowUp', 38);
  await started(options, search);
  await key(options, 'ArrowDown', 40);
  await started(options, '#opt-tab-appearance');
  console.log('PASS navigation, text-to-icon continuity, single play, 150ms exit, quick reentry and keyboard navigation');
  const panel = await browser.page('sidepanel.html');
  await panel.cdp('Page.bringToFront');
  await until(() => panel.run(() => !!document.querySelector('.sp-quests-ring')), 'quest progress');
  for (const sel of ['.sp-search-input', '.sp-actions [data-toolbar-key=collapse]', '.sp-actions [data-toolbar-key=locate]',
    '.sp-add-wrap button', '.sp-footer .sp-quests', '.sp-footer .sp-feedback', '.sp-footer .sp-settings']) {
    await hover(panel, sel);
    const scope = sel === '.sp-search-input' ? '.sp-search-bar' : sel;
    assert.equal((await started(panel, scope)).easing, 'cubic-bezier(0.23, 1, 0.32, 1)');
  }
  const disabled = '.sp-actions button:disabled';
  await hover(panel, disabled);
  assert.deepEqual(await tracks(panel, disabled), []);
  const activeTool = async sel => {
    await until(() => panel.run(s => !!document.querySelector(s + ':enabled'), sel), sel + ' enabled');
    await move(panel);
    await hover(panel, sel);
    await started(panel, sel);
  };
  await panel.run(() => chrome.runtime.sendMessage({ type: 'CREATE_WORKSPACE', name: 'Icon motions', withNewTab: false }));
  await activeTool('[data-toolbar-key=undo]');
  await clickElement(panel, '[data-toolbar-key=undo]');
  await activeTool('[data-toolbar-key=redo]');
  await clickElement(panel, '[data-toolbar-key=redo]');
  await activeTool('[data-toolbar-key=collapse]');
  await clickElement(panel, '[data-toolbar-key=collapse]');
  await until(() => panel.run(() => !!document.querySelector('.sp-actions [data-hover-icon="expand"]')), 'expand state');
  await activeTool('[data-toolbar-key=collapse]');
  await activeTool('.sp-return-button');
  await options.run(async () => {
    const context = window.soundTest = new AudioContext();
    const tone = context.createOscillator();
    tone.frequency.value = 2;
    tone.connect(context.destination);
    tone.start();
    await context.resume();
  });
  await until(() => panel.run(() => !!document.querySelector('.sp-playing-button[data-presence="open"]')), 'audio controls');
  await activeTool('.sp-playing-button');
  await clickElement(panel, '.sp-playing-button');
  await until(() => panel.run(() => !!document.querySelector('.sp-playing-button [data-hover-icon=muted]')), 'mute state');
  await activeTool('.sp-playing-button');
  await options.run(() => window.soundTest.close());
  console.log('PASS undo, redo, both collapse states, recent, playing and muted icons');
  await hover(panel, '.sp-search-input');
  await started(panel, '.sp-search-bar');
  await panel.run(() => {
    window.searchAnimation = document.querySelector('.sp-search-icon circle').getAnimations()[0];
  });
  await clickElement(panel, '.sp-search-input');
  assert.equal(await panel.run(() => document.querySelector('.sp-search-icon circle').getAnimations()[0] === window.searchAnimation),
    true, 'click must not restart the hover gesture');
  await panel.cdp('Input.insertText', { text: 'test' });
  await hover(panel, '.sp-search-clear');
  assert.deepEqual(await tracks(panel, '.sp-search-bar'), []);
  await clickElement(panel, '.sp-search-clear');
  await move(panel);
  await hover(panel, '.sp-search-input');
  await started(panel, '.sp-search-bar');
  await reduced(panel, true);
  await until(async () => !(await tracks(panel, '.sp-search-bar')).length, 'stop on reduced motion');
  await hover(panel, '.sp-settings');
  assert.deepEqual(await tracks(panel, '.sp-settings'), []);
  await reduced(panel, false);
  await verifyMenus(panel, pages);
  await options.cdp('Page.bringToFront');
  await clickElement(options, toggle);
  await until(async () => (await saved()).iconHoverEnabled === false, 'saved opt out');
  await options.cdp('Page.reload');
  await ready();
  assert.equal(await options.run(sel => document.querySelector(sel).getAttribute('aria-checked'), toggle), 'false');
  await hover(options, search);
  assert.deepEqual(await tracks(options, search), []);
  await panel.cdp('Page.bringToFront');
  await hover(panel, '.sp-feedback');
  assert.deepEqual(await tracks(panel, '.sp-feedback'), []);
  console.log('PASS live panel toolbar and footer, disabled controls, reduced motion, switch sync and persistence');
} finally {
  await browser?.close();
  await pages.close();
  await rm(profile, { recursive: true, force: true });
}
