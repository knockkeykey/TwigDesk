// Build first. Run with CHROME_BIN pointing to Chrome for Testing.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-tab-removal-speed-'));
const slider = '#motion input[aria-label="关闭标签页动画速度"]';
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, ['--window-size=1280,920', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling', '--disable-renderer-backgrounding']);
  const panel = await browser.page('sidepanel.html');
  const send = async (type, data = {}) => {
    const result = await panel.run(msg => chrome.runtime.sendMessage(msg), { type, ...data });
    assert.ok(result.ok, result.error || type);
    return result;
  };
  const workspaceId = (await send('CREATE_WORKSPACE', { name: '动效', withNewTab: false })).workspace.id;
  const testIds = [];
  for (let i = 0; i < 6; i++) {
    const { tabId } = await send('CREATE_VIRTUAL_TAB', { workspaceId, title: '测试 ' + i, placement: { mode: 'root' } });
    testIds.push(tabId);
  }
  const native = await send('CREATE_WORKSPACE_TAB', { workspaceId });
  testIds.push(native.tabId);
  const options = await browser.page('options.html#appearance');
  const replay = 'button[aria-label="重播关闭标签页动画"]';
  const preview = () => options.run(() =>
    [...document.querySelectorAll('.removal-sample > div')].flatMap(row =>
      row.getAnimations().map(animation => {
        const { duration, delay, easing } = animation.effect.getTiming();
        return { duration, delay, easing, rate: animation.playbackRate };
      })));
  const checkPreview = async speed => {
    const [exit, gap] = await preview();
    const scale = 100 / speed;
    assert.ok(Math.abs(exit.duration - 360 * scale) < 0.01);
    assert.ok(Math.abs(gap.duration - 420 * scale) < 0.01);
    assert.ok(Math.abs(gap.delay - 110 * scale) < 0.01);
    assert.equal(exit.easing, gap.easing);
    assert.equal(exit.rate, 1);
  };
  const checkValue = async value => {
    await until(() => options.run((sel, value) => document.querySelector(sel)?.valueAsNumber === value,
      slider, value).catch(() => false), 'slider at ' + value);
    await until(() => panel.run(async value => (await chrome.storage.local.get('tabspace_state_v1'))
      .tabspace_state_v1?.settings.tabRemovalSpeed === value, value), 'saved ' + value);
  };
  const setSpeed = async (key, value) => {
    await options.cdp('Page.bringToFront');
    await options.run(sel => document.querySelector(sel).focus(), slider);
    for (const type of ['keyDown', 'keyUp']) {
      await options.cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: key === 'Home' ? 36 : 35 });
    }
    await checkValue(value);
  };
  const closeTop = async (speed, count = 1, reduced = false) => {
    await panel.cdp('Page.bringToFront');
    await until(() => panel.run(() => !document.querySelector('.tree-list.is-removing, .tree-removal-ghost')), 'settled');
    const state = (await send('GET_STATE')).state;
    const tabIds = await panel.run((ids, count) => {
      const rows = [...document.querySelectorAll('[data-tree-motion^="tab:"]')];
      return rows.map(el => Number(el.dataset.treeMotion.slice(4))).filter(id => ids.includes(id)).slice(0, count);
    }, testIds, count);
    assert.equal(tabIds.length, count);
    if (count === 1) await send('CLOSE_TAB', { tabId: tabIds[0] });
    else await send('CLOSE_TABS', { tabIds, workspaceId, windowId: state.tabs[tabIds[0]].windowId });
    const timings = await until(() => panel.run(() => {
      const tree = document.querySelector('.tree-removal-ghost')?.closest('.tree-list');
      if (!tree) return null;
      const times = selector => [...tree.querySelectorAll(selector)].flatMap(el => el.getAnimations())
        .filter(anim => anim.constructor === Animation).map(anim => anim.effect.getTiming());
      return {
        exits: times('.tree-removal-ghost'), moves: times('[data-tree-motion]'),
        height: tree.getAnimations().map(anim => anim.effect.getTiming()),
      };
    }), 'removal animations');
    const scale = 100 / speed;
    assert.equal(timings.exits.length, count);
    assert.equal(timings.exits[0].duration, reduced ? 90 : 360 * scale);
    assert.equal(Math.max(...timings.exits.map(a => a.delay)), (count - 1) * 18 * scale);
    if (reduced) {
      assert.equal(timings.moves.length + timings.height.length, 0);
    } else {
      assert.ok(timings.moves.length && timings.height.length);
      for (const timing of [...timings.moves, ...timings.height]) {
        assert.equal(timing.duration, 420 * scale);
        assert.ok(Math.abs(timing.delay - 110 * scale) < 0.01);
      }
    }
    await until(() => panel.run(() => !document.querySelector('.tree-list.is-removing, .tree-removal-ghost')), 'clean exit');
    console.log('PASS', speed, count, reduced ? 'reduced motion' : 'normal motion');
    return tabIds;
  };
  await checkValue(100);
  await options.cdp('Page.bringToFront');
  assert.deepEqual(await preview(), [], 'no autoplay on page load');
  const { x, y, width } = await options.run(sel => {
    const input = document.querySelector(sel);
    input.scrollIntoView({ block: 'center', behavior: 'instant' });
    const rect = input.getBoundingClientRect();
    return { x: rect.left, y: rect.top + rect.height / 2, width: rect.width };
  }, slider);
  for (const [type, fraction] of [['mousePressed', 0.3], ['mouseMoved', 0.6], ['mouseMoved', 0.2], ['mouseMoved', 0.8]]) {
    await options.cdp('Input.dispatchMouseEvent', { type, x: x + width * fraction, y, button: 'left', buttons: 1, clickCount: 1 });
  }
  const draft = await options.run(sel => document.querySelector(sel).valueAsNumber, slider);
  assert.ok(draft > 200 && draft < 300);
  await until(async () => {
    const [, gap] = await preview();
    return gap && Math.abs(gap.duration / gap.rate - 42000 / draft) < 0.01;
  }, 'live preview follows the thumb before release');
  assert.equal((await send('GET_STATE')).state.settings.tabRemovalSpeed, 100, 'no intermediate writes');
  await options.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x + width * 0.8, y, button: 'left', clickCount: 1 });
  await checkValue(draft);
  await checkPreview(draft);
  await setSpeed('Home', 25);
  await checkPreview(25);
  await clickElement(options, replay);
  await checkPreview(25);
  const afterPreviewTabs = (await send('GET_STATE')).state.tabs;
  assert.ok(testIds.every(id => id in afterPreviewTabs), 'preview leaves all test tabs intact');
  await options.cdp('Page.reload');
  await checkValue(25);
  assert.deepEqual(await closeTop(25), [native.tabId]);
  await setSpeed('End', 300);
  await checkPreview(300);
  await until(async () => !(await preview()).length, 'preview resets after playback');
  await options.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await clickElement(options, replay);
  assert.deepEqual((await preview()).map(a => a.duration), [90], 'reduced motion only fades');
  await options.cdp('Emulation.setEmulatedMedia', { features: [] });
  await closeTop(300, 2);
  await panel.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await closeTop(300, 1, true);
  await panel.cdp('Emulation.setEmulatedMedia', { features: [] });
  await options.cdp('Page.bringToFront');
  await clickElement(options, '[aria-label="恢复关闭标签页动画速度默认值"]');
  await checkValue(100);
  await checkPreview(100);
  await closeTop(100);
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
