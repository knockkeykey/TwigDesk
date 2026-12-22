// Build first, then run with a Chrome for Testing executable. Uses a disposable profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-multi-'));
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile);
  const launcher = await browser.page('options.html');
  const opened = await launcher.cdp('Runtime.evaluate', {
    expression: 'chrome.windows.getCurrent().then(w => chrome.sidePanel.open({windowId:w.id}))',
    userGesture: true, awaitPromise: true,
  });
  assert.equal(opened.exceptionDetails, undefined);
  const target = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html')), 'panel');
  const panel = await browser.attach(target.targetId);
  if (process.env.TWIGDESK_MULTI_PREVIEW) {
    await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 355, height: 556, deviceScaleFactor: 2, mobile: false });
    await panel.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  }
  const run = (...args) => panel.run(...args);
  const send = async (type, args = {}) => {
    const result = await run(msg => chrome.runtime.sendMessage(msg), { type, ...args });
    assert.equal(result?.ok, true, type + ' ' + result?.error);
    return result;
  };
  const state = async () => (await send('GET_STATE')).state;
  const live = () => run(async () => (await chrome.tabs.query({})).map(tab => tab.id));
  const row = id => '#tab-row-' + id;
  const select = (id, modifiers = 4) => clickElement(panel, row(id), { modifiers });
  const right = id => clickElement(panel, row(id), { button: 'right' });
  const menu = () => run(() => document.querySelector('.tab-action-menu')?.innerText || '');
  const multiMenu = n => until(async () => (await menu()).includes('一起删除（' + n + ' 项）'), 'multi menu ' + n);
  const { workspace: ws } = await send('CREATE_WORKSPACE', { name: '空白标签页', color: 'red' });
  const workspaceId = ws.id;
  const ids = [];
  for (let i = 0; i < 4; i++) ids.push((await send('CREATE_WORKSPACE_TAB', { workspaceId })).tabId);
  const [a, b, c, keep] = ids;
  await until(() => run(ids => ids.every(id => document.getElementById('tab-row-' + id)), ids), 'four rows');
  await delay(400);
  const initial = await live();
  await select(a);
  await select(c, 8);
  await right(keep);
  await until(async () => (await menu()).includes('关闭标签'), 'single menu on unselected row');
  assert.doesNotMatch(await menu(), /一起删除/);
  await right(keep);
  await right(c);
  await multiMenu(3);
  if (process.env.TWIGDESK_MULTI_PREVIEW) {
    await delay(350);
    const { data } = await panel.cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.TWIGDESK_MULTI_PREVIEW, Buffer.from(data, 'base64'));
  }
  assert.doesNotMatch(await menu(), /关闭整棵子树|关闭标签/);
  assert.match(await menu(), /在上方插入虚拟父标签页/);
  await right(c);
  await until(async () => !await menu(), 'repeat right click closes menu');
  await clickElement(panel, row(c) + ' [aria-label="更多操作"]');
  await multiMenu(3);
  await clickElement(panel, '.tab-action-menu .danger');
  await until(async () => (await state()).history.undoLabel === '一起删除标签页', 'batch history');
  assert.deepEqual(await live(), initial.filter(id => ![a,b,c].includes(id)));
  await send('UNDO');
  const members = async () => Object.values((await state()).tabs).filter(t => t.workspaceId === workspaceId);
  assert.equal((await members()).length, 4);
  assert.equal((await live()).length, initial.length);
  await send('REDO');
  assert.deepEqual(await live(), initial.filter(id => ![a,b,c].includes(id)));
  await send('UNDO');
  console.log('Three blank pages, single-row scope, repeat right-click, More, undo and redo passed');

  const [parent, other] = (await members()).filter(t => t.tabId !== keep).map(t => t.tabId);
  await send('MOVE_TAB', { tabId: keep, targetWorkspaceId: workspaceId, targetParentTabId: parent });
  await delay(450);
  await select(parent);
  await select(other);
  await right(parent);
  await multiMenu(2);
  await clickElement(panel, '.tab-action-menu .danger', { modifiers: 8 });
  await until(async () => (await members()).length === 2, 'two remaining');
  assert.ok((await live()).includes(keep));
  assert.equal((await state()).tabs[keep].parentTabId, null);
  await send('UNDO');
  const restored = await state();
  assert.ok(restored.tabs[restored.tabs[keep].parentTabId]);
  assert.equal((await members()).length, 4);
  console.log('Non-contiguous selection preserves unselected child, undo restores nesting');

  const { tabId: virtual } = await send('CREATE_VIRTUAL_TAB', {
    workspaceId, title: '分组', placement: { mode: 'wrap', tabIds: [keep] },
  });
  await delay(450);
  const sibling = (await members()).find(t => t.parentTabId === null && !t.virtual &&
    t.tabId !== restored.tabs[keep].parentTabId);
  await select(virtual);
  await select(sibling.tabId);
  await right(virtual);
  await multiMenu(2);
  // Capture the clipboard request locally without touching the system clipboard.
  await run(() => {
    navigator.clipboard.writeText = async text => { globalThis.copied = text; };
  });
  await clickElement(panel, '.tab-action-menu [aria-keyshortcuts="L"]');
  assert.equal(await run(() => globalThis.copied), sibling.url);
  await right(sibling.tabId);
  await multiMenu(2);
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'x', code: 'KeyX' });
  await until(async () => (await members()).length === 3, 'mixed selection removed');
  assert.equal((await state()).tabs[virtual], undefined);
  assert.equal((await state()).tabs[keep].parentTabId, restored.tabs[keep].parentTabId);
  assert.ok(!(await live()).includes(sibling.tabId));
  await send('UNDO');
  assert.equal((await state()).tabs[keep].parentTabId, virtual);
  assert.equal((await members()).length, 5);
  console.log('Mixed virtual and real selection, clipboard payload, X and single undo passed');

  const previous = await live();
  const loose = [];
  for (let i = 0; i < 2; i++) loose.push((await send('CREATE_WORKSPACE_TAB', { workspaceId: null })).tabId);
  const { windowId } = (await state()).tabs[loose[0]];
  await send('SET_UNGROUPED_COLLAPSED', { windowId, collapsed: false });
  await delay(450);
  for (const id of loose) await select(id);
  await right(loose[0]);
  await multiMenu(2);
  await clickElement(panel, '.tab-action-menu .danger');
  await until(async () => (await state()).history.undoLabel === '一起删除标签页', 'ungrouped history');
  assert.deepEqual(await live(), previous);
  console.log('Ungrouped batch close leaves every earlier tab open');
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
