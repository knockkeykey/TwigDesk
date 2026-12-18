// Build first. Use Chrome for Testing with a throwaway profile and local pages.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchExtension, until, clickElement } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const executable = process.argv[2] || process.env.CHROME_BIN;
const profile = await mkdtemp(join(tmpdir(), 'tabspace-colors-'));
const pages = await dailyPages();
let browser, panel;
async function launch(restart = false) {
  browser = await launchExtension(executable, profile, restart ? ['--restore-last-session'] : []);
  const launcher = await browser.page('options.html');
  await launcher.cdp('Runtime.evaluate', {
    expression: 'chrome.windows.getCurrent().then(w => chrome.sidePanel.open({windowId:w.id}))',
    userGesture: true, awaitPromise: true,
  });
  const dock = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html')), 'docked panel');
  panel = await browser.attach(dock.targetId);
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 336, height: 730, deviceScaleFactor: 2, mobile: false });
  await until(() => panel.run(() => !!document.querySelector('.sp-content')), 'panel');
}
async function command(type, args = {}) {
  const result = await panel.run(msg => chrome.runtime.sendMessage(msg), { type, ...args });
  assert.ok(result?.ok, type + ': ' + result?.error);
  return result;
}
const state = async () => (await command('GET_STATE')).state;
const row = id => '#tab-row-' + id;
const color = id => panel.run(id => document.getElementById('tab-row-' + id)?.closest('[data-tree-color]')?.dataset.treeColor ?? null, id);
const expectColor = (id, expected) => until(async () => await color(id) === expected, 'tab ' + id + ' color ' + expected);
const click = (selector, button = 'left') => clickElement(panel, selector, { button });
const exists = selector => panel.run(sel => !!document.querySelector(sel), selector);
const colorAction = '[role=menuitem][aria-keyshortcuts=G]';
const picker = '[role=dialog][aria-label="树颜色"]';
async function press(key) {
  for (const type of ['keyDown', 'keyUp']) await panel.cdp('Input.dispatchKeyEvent', { type, key });
}
async function checkStandalone(id, more = false) {
  await until(() => exists(row(id)), 'standalone tab');
  await expectColor(id, null);
  if (more) await click(row(id) + ' [aria-label="更多操作"]');
  else await click(row(id), 'right');
  await until(() => exists('.tab-popover[role=menu]'), 'standalone menu');
  assert.equal(await exists(colorAction), false);
  if (more) await screenshot('standalone-menu');
  await press('g');
  assert.equal(await exists('.tab-popover[role=menu]'), true);
  await press('Escape');
  await until(async () => !await exists('.tab-popover[role=menu]'), 'standalone menu dismissed');
}
async function create(name, title, parentTabId, workspaceId = null) {
  const { tabId } = parentTabId ? await command('CREATE_CHILD_TAB', { parentTabId })
    : await command('CREATE_WORKSPACE_TAB', { workspaceId });
  const url = pages.url(name);
  await panel.run((id, url) => chrome.tabs.update(id, { url }), tabId, url);
  await until(async () => {
    const node = (await state()).tabs[tabId];
    return node?.url === url && node.status === 'complete';
  }, name);
  const target = await until(async () => (await browser.targets()).find(t => t.url === url), name);
  await (await browser.attach(target.targetId)).run(title => { document.title = title; }, title);
  return tabId;
}
async function screenshot(name) {
  const dir = process.env.TREE_SCREENSHOTS;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await delay(450);
  const { data } = await panel.cdp('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(dir, name + '.png'), Buffer.from(data, 'base64'));
}
try {
  await launch();
  const initial = await panel.run(async () => (await chrome.tabs.query({})).map(t => t.id));
  const single = await create('one', 'OneTab');
  await panel.run(ids => chrome.tabs.remove(ids), initial);
  await until(async () => Object.keys((await state()).tabs).length === 1, 'fixture ready');
  const a = await create('mail', '收到 2 封新邮件');
  const b = await create('markdown', '应该是颜值最高最流畅的 Markdown 编辑器', a);
  const c = await create('repo', 'Ciao1019/ArcMD: Proof that native apps can be fast · GitHub', b);
  await command('SET_TAB_TAG', { tabId: c, tag: { label: '代码', tone: 'medium' } });
  await create('editor', 'ArcMD · 开源本地 Markdown 编辑器', c);
  await create('community', '有趣的开源社区 - HelloGitHub', a);
  const x = await create('posts', 'X 上的 AI 图像工具讨论', a);
  await create('images', 'GPT Image 2 创作示例', x);
  await create('google', '镜头运动标注分镜图提示词 - Google 搜索', a);
  const d = await create('trending', '实时热门的 GitHub 代码库 – 每日热度排行');
  const e = await create('opensky', 'saadkamal/opensky – GitHub 热门统计与分析', d);
  await create('freefall', 'walidboulanoaur/freefall · OpenAI', d);
  const ws = (await command('CREATE_WORKSPACE', { name: '阅读清单' })).workspace.id;
  const f = await create('reading', '产品设计参考', null, ws);
  await create('design', 'Arc for Students · The Browser Company', f, ws);
  await command('ACTIVATE_TAB', { tabId: b });
  await expectColor(a, 'green');
  await expectColor(d, 'purple');
  await expectColor(f, 'green');
  await checkStandalone(single);
  assert.equal(await color(c), 'green');
  const settings = (await state()).settings;
  await command('UPDATE_SETTINGS', { settings: { ...settings, theme: 'light' } });
  await until(() => panel.run(() => document.documentElement.dataset.theme === 'light'), 'light mode');
  assert.equal(await panel.run(() => !!document.querySelector('.tree-color-rail')), false);
  await screenshot('light');
  await command('UPDATE_SETTINGS', { settings: { ...settings, theme: 'dark' } });
  await until(() => panel.run(() => document.documentElement.dataset.theme === 'dark'), 'dark mode');
  await screenshot('dark');
  await command('UPDATE_SETTINGS', { settings: { ...settings, theme: 'light' } });
  console.log('PASS nested trees, both workspace types, automatic colors');
  await click(row(c), 'right');
  await until(() => panel.run(() => !!document.querySelector('[role=menuitem][aria-keyshortcuts=G]')), 'color action');
  assert.equal(await panel.run(sel => document.querySelector(sel).textContent, colorAction), '树颜色G');
  await screenshot('tree-menu');
  assert.deepEqual(await panel.run(() => [...document.querySelectorAll('.tab-popover [role=menuitem]')]
    .map(el => el.getAttribute('aria-keyshortcuts') ?? el.textContent)), [
      'S', 'C', '在上方插入虚拟父标签页', '替换为虚拟标签页',
      'D', 'L', 'T', 'E', 'G', 'P', 'X', 'Shift+X',
    ]);
  await press('g');
  await until(() => exists(picker), 'tree color picker');
  await click('.color-dot-pick[aria-label="杏橙"]');
  await expectColor(a, 'orange');
  await command('UNDO');
  await expectColor(a, 'green');
  await command('REDO');
  await expectColor(a, 'orange');
  await click(row(a) + ' [aria-label="更多操作"]');
  await click('[role=menuitem][aria-keyshortcuts=G]');
  await screenshot('picker');
  await click('.color-dot-pick[aria-label="天空蓝"]');
  await expectColor(c, 'blue');
  await click(row(a) + ' .tab-chevron');
  await until(() => panel.run(id => !document.getElementById('tab-row-' + id), c), 'collapse');
  await expectColor(a, 'blue');
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'Ciao1019' });
  await expectColor(c, 'blue');
  assert.equal(await color(a), null);
  await click(row(c), 'right');
  await click('[role=menuitem][aria-keyshortcuts=G]');
  await click('.color-dot-pick[aria-label="樱花粉"]');
  await expectColor(c, 'pink');
  assert.equal((await state()).tabs[a].treeColor, 'pink');
  await command('UNDO');
  await expectColor(c, 'blue');
  await click('.sp-search-clear');
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'Git' });
  await until(() => panel.run(() => {
    const part = document.querySelector('[data-tree-color=blue][data-tree-continued]');
    return part && part.getBoundingClientRect().top === part.previousElementSibling.getBoundingClientRect().bottom;
  }), 'adjacent results from one tree form a continuous block');
  await click('.sp-search-clear');
  await click(row(a) + ' .tab-chevron');
  await expectColor(b, 'blue');
  console.log('PASS child context menu, more menu, undo/redo, collapse, filtered search');
  await command('MOVE_TAB', { tabId: a, targetWorkspaceId: null, targetParentTabId: d });
  await expectColor(a, 'purple');
  await command('MOVE_TAB', { tabId: a, targetWorkspaceId: null, targetParentTabId: null });
  await expectColor(a, 'blue');
  const child = await create('child', 'Child', single);
  await until(() => color(single), 'automatic color on first child');
  await click(row(child), 'right');
  await click(colorAction);
  await click('.color-dot-pick[aria-label="樱花粉"]');
  await expectColor(single, 'pink');
  await click(row(single), 'right');
  await click(colorAction);
  await until(() => exists(picker), 'picker open before last child closes');
  await panel.run(id => chrome.tabs.remove(id), child);
  await until(async () => !await exists(picker), 'picker closes with last child');
  await checkStandalone(single, true);
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'OneTab' });
  await until(async () => !await exists(row(a)), 'filtered standalone');
  await checkStandalone(single);
  await click('.sp-search-clear');
  const rejected = await panel.run(tabId => chrome.runtime.sendMessage({ type: 'SET_TREE_COLOR', tabId, color: 'blue' }), single);
  assert.equal(rejected.ok, false);
  assert.equal((await state()).tabs[single].treeColor, 'pink');
  const nextChild = await create('next-child', 'Next child', single);
  await expectColor(nextChild, 'pink');
  assert.equal(await exists(picker), false);
  await command('MOVE_TAB', { tabId: nextChild, targetWorkspaceId: null, targetParentTabId: null });
  await checkStandalone(single);
  console.log('PASS standalone menus, search, stale request, last child closed or moved, color restored on new child');
  await command('SET_TREE_COLOR', { tabId: d, color: 'none' });
  await expectColor(e, null);
  await command('SET_TREE_COLOR', { tabId: d, color: 'auto' });
  await expectColor(e, 'purple');
  console.log('PASS nesting and promoting, remove and restore');
  const options = await browser.page('options.html#tree-colors');
  const setting = selector => clickElement(options, '#tree-colors ' + selector);
  await until(() => options.run(() => !!document.querySelector('#tree-colors')), 'color settings');
  assert.equal(await options.run(() => !!document.querySelector('#tree-colors [aria-label="显示左侧彩色竖线"]')), false);
  const opacity = value => until(() => panel.run(expected =>
    document.querySelector('.tree-list')?.style.getPropertyValue('--tree-card-opacity') === expected, value), value);
  await opacity('33%');
  await setting('input[aria-label="底色浓度"]');
  await opacity('50%');
  await setting('[aria-label="恢复底色浓度默认值"]');
  await opacity('33%');
  await setting('input[aria-label="底色浓度"]');
  await opacity('50%');
  await setting('[aria-label="树间距"] button:nth-child(3)');
  await until(() => panel.run(() => !!document.querySelector('[data-tree-spacing=loose][data-tree-intensity=soft]')), 'appearance');
  await setting('[aria-label="自动分配颜色"]');
  await expectColor(d, null);
  await expectColor(a, 'blue');
  await setting('[aria-label="显示树颜色"]');
  await expectColor(a, null);
  await setting('[aria-label="显示树颜色"]');
  await setting('[aria-label="自动分配颜色"]');
  await expectColor(d, 'purple');
  console.log('PASS all appearance settings');
  await browser.close();
  await launch(true);
  await until(async () => {
    const tabs = Object.values((await state()).tabs);
    const root = name => tabs.find(t => t.url === pages.url(name));
    return root('mail')?.treeColor === 'blue' && root('trending')?.autoTreeColor === 'purple' &&
      root('reading')?.autoTreeColor === 'green' && await color(root('mail').tabId) === 'blue' &&
      await color(root('trending').tabId) === 'purple';
  }, 'colors after Chrome restart', 20000);
  const restored = Object.values((await state()).tabs).find(t => t.url === pages.url('one'));
  assert.equal(restored.treeColor, 'pink');
  await checkStandalone(restored.tabId);
  const restoredChild = await create('after-restart', 'After restart', restored.tabId);
  await expectColor(restoredChild, 'pink');
  await opacity('50%');
  console.log('PASS automatic and manual colors after browser restart');
} finally {
  await browser?.close({ graceful: false });
  await pages.close();
  await rm(profile, { recursive: true, force: true });
}
