// Run against a build with CHROME_BIN set to Chrome for Testing.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-curves-'));
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, [
    '--window-size=1280,920', '--disable-backgrounding-occluded-windows',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  ]);
  const panel = await browser.page('sidepanel.html');
  const send = async (type, data = {}) => {
    const result = await panel.run(msg => chrome.runtime.sendMessage(msg), { type, ...data });
    assert.ok(result.ok, result.error || type);
    return result;
  };
  const workspaceId = (await send('CREATE_WORKSPACE', { name: 'Curves', withNewTab: false })).workspace.id;
  const add = async title => (await send('CREATE_VIRTUAL_TAB', { workspaceId, title, placement: { mode: 'root' } })).tabId;
  const root = await add('Root');
  await send('CREATE_CHILD_TAB', { parentTabId: root });
  const other = await add('Other');
  const options = await browser.page('options.html#motion');
  const ready = () => until(() => options.run(() =>
    document.querySelectorAll('.motion-presets button svg:not(.lucide)').length === 6).catch(() => false), 'curve presets');
  await ready();
  await options.cdp('Page.bringToFront');
  const choose = (selector, value) => options.run((sel, value) => {
    const select = document.querySelector(sel);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector, value);
  const setAction = action => choose('.motion-tools select', action);
  const setGlobal = preset => choose('#motion .opt-row select', preset);
  const click = selector => clickElement(options, '#motion ' + selector);
  const saved = async () => (await send('GET_STATE')).state.settings.motionCurves;
  const timings = () => options.run(() => document.querySelector('.motion-sample').getAnimations({ subtree: true })
    .map(a => a.effect.getTiming().easing));
  assert.deepEqual(await timings(), []);
  await setGlobal('linear');
  const line = () => options.run(() => document.querySelector('.curve-plot path[stroke="currentColor"]').getAttribute('d'));
  assert.match(await line(), /^M0 56\.00(L[\d.]+ 56\.00)+$/);
  const sync = await options.run(async () => {
    const rows = document.querySelectorAll('.removal-sample > div');
    const [a, b] = Array.from(rows, row => row.getAnimations()[0]);
    for (const animation of [a, b]) { animation.pause(); animation.currentTime = 200; }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return [...document.querySelectorAll('.curve-plot circle')].map(c => [c.cx.baseVal.value, c.cy.baseVal.value]);
  });
  for (const [i, time] of [200 / 360, 90 / 420].entries()) {
    assert.ok(Math.abs(sync[i][0] - 300 * time) < .01);
    assert.equal(sync[i][1], 56);
  }
  await click('.motion-switch button:last-child');
  assert.match(await line(), /^M0 112\.00.*L300 0\.00$/);
  await click('.motion-switch button:first-child');
  await click('[data-preset="original"]');
  await setGlobal('in');
  assert.equal((await timings())[0], 'cubic-bezier(0.65, 0, 0.35, 1)');
  await click('.motion-tools input');
  await until(async () => !(await saved()).close, 'clear override');
  assert.equal((await timings())[0], 'cubic-bezier(0.68, 0, 0.77, 0)');
  await setGlobal('linear');
  const overrides = {
    close: 'gentle', treeExpand: 'out', treeCollapse: 'in', workspaceExpand: 'gentle',
    workspaceCollapse: 'out', insert: 'in', reorder: 'gentle', drag: 'linear',
  };
  const expected = {};
  for (const [action, preset] of Object.entries(overrides)) {
    await setAction(action);
    await until(async () => (await timings())[0] === 'linear', 'global preview ' + action);
    await click('[data-preset="' + preset + '"]');
    const times = await timings();
    assert.ok(times.length && times.every(time => time === times[0]), action);
    expected[action] = times[0];
    assert.equal(await options.run(() => !!document.querySelector('#motion input[type=range]')),
      ['close', 'treeExpand', 'treeCollapse'].includes(action));
    await click('.motion-demo button');
    assert.equal((await timings())[0], expected[action]);
  }
  await setGlobal('smooth');
  await until(async () => (await saved()).global === 'smooth', 'global persisted');
  assert.deepEqual(await saved(), { global: 'smooth', ...overrides });
  await options.cdp('Page.reload');
  await ready();
  assert.equal(await options.run(() => document.querySelector('#motion [data-preset][aria-pressed=true]').dataset.preset), 'gentle');
  assert.equal(await options.run(() => document.querySelector('#motion .opt-row select').value), 'smooth');
  await options.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await setAction('insert');
  assert.deepEqual(await timings(), []);
  console.log('PASS 8 previews, speed and progress plots, synchronized markers, inheritance, reload and reduced motion');

  await panel.cdp('Page.bringToFront');
  const card = '#ws-card-' + workspaceId;
  const settled = () => until(() => panel.run(() => !document.querySelector(
    '.tree-list.is-removing, .collapsible-panel:is([data-state=opening],[data-state=closing]), .tree-children:is([data-state=opening],[data-state=closing])'
  )), 'panel settled');
  const verify = async (action, selector, duration) => {
    const actual = await until(() => panel.run((selector, duration) =>
      [...document.querySelectorAll(selector)].flatMap(el => el.getAnimations())
        .map(a => a.effect.getTiming()).find(t => t.duration === duration)?.easing,
    card + ' ' + selector, duration), action + ' animation');
    assert.equal(actual, expected[action], action);
    console.log('PASS', action, actual);
    await settled();
  };
  await settled();
  for (const collapsed of [true, false]) {
    await send('UPDATE_WORKSPACE', { workspaceId, patch: { collapsed } });
    await verify(collapsed ? 'workspaceCollapse' : 'workspaceExpand', '.workspace-panel', 500);
  }
  for (const action of ['treeCollapse', 'treeExpand']) {
    await send('TOGGLE_TAB_COLLAPSE', { tabId: root });
    await verify(action, '.tree-children', 260);
  }
  const added = await add('Inserted');
  await verify('insert', '#tab-row-' + added, 360);
  await send('MOVE_TAB', { tabId: added, targetWorkspaceId: workspaceId, targetParentTabId: null, referenceTabId: root, position: 'before' });
  await verify('reorder', '[data-tree-motion]', 420);
  await send('CLOSE_TAB', { tabId: added });
  await verify('close', '.tree-removal-ghost', 360);
  const [start, end] = await panel.run((a, b) => [a, b].map(id => {
    const r = document.getElementById('tab-row-' + id).getBoundingClientRect();
    return { x: r.left + 92, y: r.top + r.height / 2 };
  }), other, root);
  const mouse = (type, point) => panel.cdp('Input.dispatchMouseEvent', {
    type, ...point, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  await mouse('mousePressed', start);
  await mouse('mouseMoved', { x: end.x, y: end.y - 11 });
  await verify('drag', '[data-tree-motion]', 360);
  await mouse('mouseReleased', end);
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
