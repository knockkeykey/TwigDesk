// Build first and pass Chrome for Testing. Never use an existing profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-emoji-'));
const pages = await dailyPages();
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile);
  const launcher = await browser.page('options.html');
  await launcher.cdp('Runtime.evaluate', {
    expression: 'chrome.windows.getCurrent().then(w => chrome.sidePanel.open({windowId:w.id}))',
    userGesture: true, awaitPromise: true,
  });
  const dock = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html')), 'panel');
  const panel = await browser.attach(dock.targetId);
  const { run, cdp } = panel;
  const resize = width => cdp('Emulation.setDeviceMetricsOverride', { width, height: 700, deviceScaleFactor: 2, mobile: false });
  const click = (sel, button = 'left') => clickElement(panel, sel, { button });
  const key = key => cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key === 'e' ? 'KeyE' : key });
  const wait = sel => until(() => run(s => !!document.querySelector(s), sel), sel);
  const command = async (type, args = {}) => {
    const result = await run(msg => chrome.runtime.sendMessage(msg), { type, ...args });
    assert.ok(result.ok, type + ' ' + result.error);
    return result;
  };
  const active = () => run(async () => (await chrome.tabs.query({active:true, currentWindow:true}))[0].id);
  await resize(336);
  await wait('.sp-content');
  const workspaceId = (await command('CREATE_WORKSPACE', { name: '常用网页', color: 'purple' })).workspace.id;
  const { tabId: normal } = await command('CREATE_WORKSPACE_TAB', { workspaceId });
  const { tabId: loose } = await command('CREATE_WORKSPACE_TAB', { workspaceId: null });
  for (const id of [normal, loose]) await run((id, url) => chrome.tabs.update(id, { url }), id, pages.url(id === normal ? 'Inbox' : 'Notes'));
  const { tabId: parent } = await command('CREATE_VIRTUAL_TAB', { workspaceId, title: '项目资料', placement: { mode: 'wrap', tabIds: [normal] } });
  await command('SET_TAB_TAG', { tabId: loose, tag: { label: '工作', tone: 'soft' } });
  await wait('#tab-row-' + normal);
  await delay(350);
  const current = await active();
  const picker = '.emoji-picker-popover';
  const menu = '.tab-popover[role=menu]';
  const menuItem = menu + ' [aria-keyshortcuts=E]';
  for (const id of [normal, loose, parent]) {
    const row = '#tab-row-' + id;
    const add = row + ' [aria-label="添加标签表情"]';
    const more = row + ' [aria-label="更多操作"]';
    const selected = row + ' [aria-label^="更换标签表情"]';
    await wait(add);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await delay(200);
    assert.equal(await run(s => getComputedStyle(document.querySelector(s)).visibility, add), 'hidden');
    // Programmatic focus inherits the last input method, which may be a mouse click.
    await key('Escape');
    await run(s => document.querySelector(s).focus(), row);
    assert.ok(await run(s => {
      const button = document.querySelector(s);
      return getComputedStyle(button).visibility === 'visible' && button.querySelector('.lucide-smile') &&
        button.nextElementSibling.ariaLabel === '更多操作';
    }, add));
    await run(() => document.activeElement.blur());
    await delay(200);
    await click(add);
    await wait(picker);
    await key('Escape');
    await until(() => run(s => document.activeElement.matches(s), add), 'focus restored');
    if (id === normal && process.env.EMOJI_SCREENSHOT) {
      await run(() => document.activeElement.blur());
      await delay(200);
      const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
      await writeFile(process.env.EMOJI_SCREENSHOT, Buffer.from(data, 'base64'));
    }
    await click(more);
    await wait(menu);
    assert.equal(await run(s => document.querySelector(s).textContent.includes('标签表情'), menu), false);
    await key('e');
    await wait(picker);
    await key('Escape');
    await click(row + ' .tab-title', 'right');
    await wait(menuItem);
    await key('e');
    await wait(picker);
    await key('Escape');
    await click(add);
    await click('.emoji-picker-grid .emoji-picker-cell');
    await wait(selected);
    assert.equal(await run(s => !!document.querySelector(s), add), false);
    const label = () => run(s => document.querySelector(s).ariaLabel, selected);
    const first = await label();
    await resize(220);
    await click(selected);
    await click('.emoji-picker-grid .emoji-picker-cell:not(.selected)');
    await until(async () => await label() !== first, 'change emoji');
    await resize(336);
    await click(row + ' .tab-title', 'right');
    await click(menuItem);
    await click('.emoji-picker-clear-btn');
    await wait(add);
    assert.equal(await active(), current, 'emoji actions must not switch tabs');
    assert.equal((await command('GET_STATE')).state.tabs[id].tagEmoji, null);
    console.log('PASS emoji actions for', id === normal ? 'workspace tab' : id === loose ? 'ungrouped tagged tab' : 'virtual parent');
  }
} finally {
  await browser?.close();
  await pages.close();
  await rm(profile, { recursive: true, force: true });
}
