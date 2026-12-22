// Build first. All real browser operations run in a throwaway Chrome profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const extensionRecovery = process.argv.includes('--extension-recovery');
const executable = process.argv[2] || process.env.CHROME_BIN;
const profile = await mkdtemp(join(tmpdir(), 'tabspace-virtual-'));
const pages = await dailyPages();
let browser, panel;
const run = (...args) => panel.run(...args);
const send = (type, args = {}) => run(message => chrome.runtime.sendMessage(message), { type, ...args });
async function ok(type, args) {
  const result = await send(type, args);
  assert.equal(result?.ok, true, type + ' ' + result?.error);
  return result;
}
const state = async () => (await ok('GET_STATE')).state;
const live = () => run(async () => (await chrome.tabs.query({})).map(t => [t.id, t.active]));
const row = id => '#tab-row-' + id;
const click = (sel, options) => clickElement(panel, sel, options);
const right = sel => click(sel, { button: 'right' });
const key = key => panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key });
async function created(workspaceId) {
  const id = await until(async () => Object.values((await state()).tabs)
    .find(t => t.virtual && t.workspaceId === workspaceId && !t.title)?.tabId, 'immediate empty block');
  await until(() => run(sel => document.querySelector(sel + ' .tab-title')?.textContent === '' &&
    !document.querySelector('.tab-title-editor'), row(id)), 'empty title without fallback or input');
  return id;
}
async function edit(id) {
  await delay(300);
  const point = await run(sel => {
    const {x,y,width,height} = document.querySelector(sel + ' .tab-title').getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  }, row(id));
  await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) {
    await panel.cdp('Input.dispatchMouseEvent', { type, ...point, button: 'left',
      buttons: type === 'mousePressed' ? 1 : 0, clickCount });
  }
  await until(() => run(sel => !!document.activeElement.closest(sel), row(id) + ' .tab-title-editor'), 'double click to edit');
}
async function name(id, title) {
  await until(() => run(() => document.activeElement?.ariaLabel === '虚拟标签页名称'), 'name input');
  if (title) await panel.cdp('Input.insertText', { text: title });
  else await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
  assert.equal(await run(() => document.activeElement.value), title);
  await key('Enter');
  await until(async () => (await state()).tabs[id]?.title === title, 'save name ' + title);
}
async function menu(text) {
  await until(() => run(text => {
    const item = [...document.querySelectorAll('.popover-item')].find(el => el.textContent.includes(text));
    if (item) item.dataset.testItem = 'yes';
    return !!item;
  }, text), text);
  await click('[data-test-item=yes]');
}
const insertParent = '在上方插入虚拟父标签页';
async function insert(ids) {
  const original = (await state()).tabs[ids[0]].parentTabId;
  await menu(insertParent);
  const id = await until(async () => {
    const tabs = (await state()).tabs;
    const parent = tabs[ids[0]].parentTabId;
    return parent !== original && tabs[parent]?.virtual && tabs[parent].title === '' && parent;
  }, 'immediate unnamed parent');
  await until(() => run((ids, sel) => {
    const header = document.querySelector(sel);
    if (!header?.querySelector('.tab-chevron')) return false;
    const children = header.nextElementSibling;
    if (!children?.matches('.tree-children')) return false;
    const rect = header.getBoundingClientRect();
    const items = [...children.querySelectorAll(':scope > .tree-branch > .tab-row')];
    return items.length === ids.length && items.every((el, i) => {
      const child = el.getBoundingClientRect();
      const line = getComputedStyle(el, '::before');
      return el.id === 'tab-row-' + ids[i] && child.left > rect.left && child.top >= rect.bottom - 0.5 &&
        line.borderLeftStyle === 'solid' && parseFloat(line.borderLeftWidth) > 0;
    });
  }, ids, row(id)), 'indented children and visible guides in visual order');
  return id;
}
async function drag(from, to) {
  const point = sel => run(sel => {
    const rect = document.querySelector(sel).getBoundingClientRect();
    return { x: rect.x + 54, y: rect.y + rect.height / 2 };
  }, sel);
  await delay(300);
  const a = await point(row(from));
  const mouse = (type, p) => panel.cdp('Input.dispatchMouseEvent', {
    type, ...p, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  await mouse('mousePressed', a);
  await mouse('mouseMoved', { ...a, x: a.x + 10 });
  await delay(260);
  const b = await point(row(to));
  await mouse('mouseMoved', b);
  await until(() => run(sel => document.querySelector(sel)?.classList.contains('drag-over-tab'), row(to)), 'nest preview');
  await mouse('mouseReleased', b);
  await until(async () => (await state()).tabs[from]?.parentTabId === to, 'dropped');
}
try {
  browser = await launchExtension(executable, profile, ['--window-size=1280,960']);
  const launcher = await browser.page('options.html');
  const opened = await launcher.cdp('Runtime.evaluate', {
    expression: 'chrome.windows.getCurrent().then(w => chrome.sidePanel.open({windowId:w.id}))',
    userGesture: true, awaitPromise: true,
  });
  assert.equal(opened.exceptionDetails, undefined);
  const target = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html')), 'docked panel');
  panel = await browser.attach(target.targetId);
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 355, height: 840, deviceScaleFactor: 2, mobile: false });
  const { workspace: ws } = await ok('CREATE_WORKSPACE', { name: '研究资料', color: 'blue' });
  const workspaceId = ws.id;
  const card = '#ws-card-' + workspaceId;
  const plus = '[title="在未分组中新建标签页"]';
  const before = await live();
  await right(plus);
  const loose = await created(null);
  const menuVisible = () => run(() => !!document.querySelector('.tab-popover[role="menu"]'));
  const more = row(loose) + ' [aria-label="更多操作"]';
  for (const [action, dismiss] of [
    ['second right-click on same row', () => right(row(loose))],
    ['right-click inside menu', () => right('.tab-popover [role="menuitem"]')],
    ['outside search input', () => click('.sp-search-input')],
    ['same row', () => click(row(loose) + ' .tab-title')],
    ['same More button', () => click(more)],
    ['Escape', () => key('Escape')],
    ['panel blur', () => run(() => window.dispatchEvent(new Event('blur')))],
  ]) {
    await right(row(loose));
    await until(menuVisible, 'context menu');
    await dismiss();
    await until(async () => !await menuVisible(), 'dismiss via ' + action, 1000);
  }
  await click(more);
  await until(menuVisible, 'More button opens menu');
  await click(more);
  await until(async () => !await menuVisible(), 'More button toggles menu closed');
  await click(more);
  await until(menuVisible, 'More button reopens menu');
  await right(row(loose));
  await until(async () => !await menuVisible(), 'right-click dismisses More menu');
  assert.deepEqual(await live(), before);
  console.log('Context menu dismissal and More button toggle passed');
  await right(row(loose));
  await menu('树颜色');
  await click('[aria-label="天空蓝"]');
  await until(async () => (await state()).tabs[loose].treeColor === 'blue', 'empty block color');
  await edit(loose);
  await name(loose, '待阅读文章');
  await edit(loose);
  await panel.cdp('Input.insertText', { text: '取消' });
  await key('Escape');
  await until(() => run(() => !document.querySelector('.tab-title-editor')), 'cancel rename');
  assert.equal((await state()).tabs[loose].title, '待阅读文章');
  await edit(loose);
  await name(loose, '');
  await click(card + ' .ws-header-right [aria-label="更多操作"]');
  await menu('新建虚拟标签页');
  const root = await created(workspaceId);
  await edit(root);
  await name(root, '开源项目研究');
  assert.deepEqual(await live(), before);
  assert.equal((await state()).windows[0].tabCount, before.length);
  await until(() => run(sel => !!document.querySelector(sel), row(root)), "virtual root rendered");
  for (const id of [root, loose]) {
    assert.deepEqual(await run(sel => {
      const header = getComputedStyle(document.querySelector(sel), '::after');
      return [header.borderStyle, header.borderWidth];
    }, row(id)), ['dashed', '1px']);
  }
  console.log('Create, cancel, counts and row styling passed');
  const addPage = async (parent, slug) => {
    const previous = new Set((await live()).map(([id]) => id));
    await click(row(parent) + ' [aria-label="新建子标签页"]');
    const tabId = await until(async () => (await live()).find(([id]) => !previous.has(id))?.[0], 'new browser tab');
    const childRow = row(parent) + ' + .tree-children > .tree-branch > ' + row(tabId);
    await until(() => run(sel => !!document.querySelector(sel), childRow), 'new tab under virtual parent');
    await run((id, url) => chrome.tabs.update(id, { url }), tabId, pages.url(slug));
    await until(async () => (await state()).tabs[tabId]?.title === 'Daily ' + slug, slug);
    return tabId;
  };
  await right(row(root));
  await until(menuVisible, 'menu before row action');
  const a = await addPage(root, 'alpha');
  assert.equal(await menuVisible(), false, 'the + button creates a child and dismisses the menu');
  const b = await addPage(root, 'beta');
  const c = await addPage(loose, 'gamma');
  const openedTabs = await live();
  await delay(350);
  const menuOn = id => run(sel => document.querySelector(sel + ' [aria-haspopup="menu"]')?.ariaExpanded === 'true', row(id));
  await right(row(a));
  await until(() => menuOn(a), 'context menu on real tab');
  await right(row(b) + ' .tab-title');
  await until(() => menuOn(b), 'right-click switches to another tab');
  assert.equal(await menuOn(a), false);
  await right(row(b));
  await until(async () => !await menuVisible(), 'second right-click dismisses real tab menu');
  assert.deepEqual(await live(), openedTabs);
  assert.equal((await state()).tabs[c].parentTabId, loose);
  assert.equal(await run(async id => (await chrome.tabs.get(id)).groupId, c), -1);
  assert.equal(await run(() => document.querySelector('.is-virtual .virtual-count')), null);
  assert.equal(await run(sel => document.querySelector(sel).innerText.trim(), row(loose)), '');
  await right(row(loose));
  await menu('替换为新标签页');
  const newRoot = await until(async () => {
    const { tabs } = await state();
    return !tabs[loose] && tabs[tabs[c]?.parentTabId];
  }, 'new ungrouped parent');
  assert.ok(!newRoot.virtual && newRoot.active);
  assert.equal(newRoot.workspaceId, null);
  assert.equal(newRoot.treeColor, 'blue');
  assert.equal(await run(async id => (await chrome.tabs.get(id)).groupId, newRoot.tabId), -1);
  await ok('UNDO');
  assert.equal((await state()).tabs[c].parentTabId, loose);
  assert.ok(!(await live()).some(([id]) => id === newRoot.tabId));
  await right(row(loose));
  const outer = await insert([loose]);
  assert.equal((await state()).tabs[loose].parentTabId, outer);
  assert.equal((await state()).tabs[c].parentTabId, loose);
  await ok('UNDO');
  await until(() => run(sel => !!document.querySelector('[data-tree-root] > ' + sel), row(loose)), 'restore top-level tree');
  await click(row(root) + ' .tab-title');
  await until(async () => (await state()).tabs[root].collapsed, 'collapse');
  assert.deepEqual(await live(), openedTabs);
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: '开源项目' });
  await until(() => run(sel => !!document.querySelector(sel), row(b)), 'virtual name matches children');
  await click('.sp-search-clear');
  assert.equal((await state()).tabs[root].collapsed, true);
  await delay(400);
  await click(row(root) + ' .tab-chevron');
  await delay(300);
  await click(row(a), { modifiers: 4 });
  await click(row(b), { modifiers: 8 });
  await right(row(b));
  const inner = await insert([b, a]);
  await edit(inner);
  await name(inner, '项目对比');
  assert.equal((await state()).tabs[inner].collapsed, false);
  await ok('SET_TREE_COLOR', { tabId: inner, color: 'purple' });
  await until(() => run(sel => document.querySelector(sel)?.parentElement.dataset.treeColor === 'purple',
    row(inner)), 'nested block color override');
  await ok('SET_TREE_COLOR', { tabId: inner, color: 'auto' });
  await until(() => run((child, parent) => {
    const block = document.querySelector(child);
    const group = document.querySelector(parent);
    return block && group && !block.parentElement.dataset.treeColor &&
      getComputedStyle(block).getPropertyValue('--tree-accent') === getComputedStyle(group).getPropertyValue('--tree-accent');
  }, row(inner), row(root)), 'nested block re-inherits its parent color');
  for (const id of [a,b]) assert.equal((await state()).tabs[id].parentTabId, inner);
  assert.equal((await state()).tabs[inner].parentTabId, root);
  await right(row(inner));
  await menu('重命名虚拟标签页');
  await name(inner, '桌面工具');
  await ok('UNDO');
  assert.equal((await state()).tabs[inner].title, '项目对比');
  await ok('REDO');
  assert.equal((await state()).tabs[inner].title, '桌面工具');
  assert.deepEqual(await live(), openedTabs);
  console.log('Real child pages, collapse, search, selection, rename and history passed');
  await drag(c, inner);
  await drag(inner, loose);
  assert.equal((await state()).tabs[a].workspaceId, null);
  await drag(inner, root);
  assert.equal((await state()).tabs[a].workspaceId, workspaceId);
  assert.equal((await live()).length, openedTabs.length);
  await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 1 });
  await delay(400);
  if (process.env.TABSPACE_SCREENSHOT) {
    const { data } = await panel.cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.TABSPACE_SCREENSHOT, Buffer.from(data, 'base64'));
  }
  console.log('Pointer drag and cross-workspace subtree moves passed');
  await click(row(inner) + ' .tab-quick-close');
  await until(async () => !(await state()).tabs[inner], 'remove node');
  for (const id of [a,b,c]) assert.equal((await state()).tabs[id].parentTabId, root);
  await ok('UNDO');
  assert.equal((await state()).tabs[a].parentTabId, inner);
  await ok('REDO');
  assert.equal((await state()).tabs[a].parentTabId, root);
  await ok('UNDO');
  assert.equal((await live()).length, openedTabs.length);
  assert.equal((await send('MOVE_TAB', { tabId: root, targetWorkspaceId: workspaceId, targetParentTabId: a })).ok, false);
  await delay(350);
  const initial = await run(sel => document.querySelector(sel).getBoundingClientRect().left, row(inner));
  await right(row(inner));
  await until(() => run(() => !!document.querySelector('.tab-popover [role=menuitem]')), 'tab menu');
  assert.deepEqual(await run(() => [...document.querySelectorAll('.tab-popover [role=menuitem]')]
    .map(el => el.textContent).filter(text => text.includes('虚拟') && !text.includes('重命名'))), [insertParent]);
  const parent = await insert([inner]);
  assert.equal((await state()).tabs[parent].parentTabId, root);
  await until(() => run((sel, left) => document.querySelector(sel)?.getBoundingClientRect().left === left,
    row(parent), initial), 'inserted parent settles at the original indentation');
  await ok('UNDO');
  await until(() => run((sel, left) => document.querySelector(sel)?.getBoundingClientRect().left === left,
    row(inner), initial), 'undo restores layout');
  assert.equal((await state()).tabs[inner].parentTabId, root);
  await right(row(a));
  const wrapper = await insert([a]);
  await delay(350);
  if (process.env.TABSPACE_PARENT_PREVIEW) {
    await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
    await delay(500);
    const { data } = await panel.cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(process.env.TABSPACE_PARENT_PREVIEW, Buffer.from(data, 'base64'));
  }
  assert.equal((await state()).tabs[a].parentTabId, wrapper);
  await ok('UNDO');
  assert.equal((await state()).tabs[a].parentTabId, inner);
  assert.equal((await live()).length, openedTabs.length);
  console.log('Immediate parent insertion, saved placement and undo passed');
  await ok('TOGGLE_TAB_COLLAPSE', { tabId: inner });
  const { snapshot } = await ok('CREATE_SNAPSHOT');
  assert.equal(snapshot.tabCount, openedTabs.length);
  const { data } = await ok('EXPORT_SNAPSHOT_BACKUP');
  assert.equal(data.current.tabs[inner].title, '桌面工具');
  assert.equal(data.current.tabs[loose].virtual, true);
  assert.equal(data.current.tabs[loose].title, '');
  assert.equal(data.current.tabs[inner].collapsed, true);
  const restored = await ok('RESTORE_SNAPSHOT', { snapshotId: snapshot.id, workspaceIds: [workspaceId] });
  assert.equal(restored.restored, 3);
  const copy = Object.values((await state()).tabs).filter(t => t.workspaceId === restored.workspaceIds[0]);
  const nestedCopy = copy.find(t => t.title === '桌面工具');
  assert.ok(nestedCopy?.virtual && nestedCopy.collapsed);
  assert.equal(copy.filter(t => t.parentTabId === nestedCopy.tabId).length, 3);
  assert.equal((await live()).length, openedTabs.length + 3);
  await ok('CLOSE_TAB', { tabId: nestedCopy.tabId, includeSubtree: true });
  assert.equal((await live()).length, openedTabs.length);
  console.log('Promotion, cycle prevention, snapshot copy and subtree close passed');
  const { tabId: original } = await ok('CREATE_WORKSPACE_TAB', { workspaceId });
  await run((id, url) => chrome.tabs.update(id, { url }), original, pages.url('replace-parent'));
  await until(async () => (await state()).tabs[original]?.title === 'Daily replace-parent', 'replacement root');
  const { tabId: child } = await ok('CREATE_CHILD_TAB', { parentTabId: original });
  await run((id, url) => chrome.tabs.update(id, { url }), child, pages.url('replace-child'));
  await until(async () => (await state()).tabs[child]?.title === 'Daily replace-child', 'replacement child');
  const groupOf = id => run(async id => (await chrome.tabs.get(id)).groupId, id);
  const nativeGroup = await groupOf(child);
  assert.equal(nativeGroup, (await state()).workspaces.find(w => w.id === workspaceId).chromeGroupId);
  await ok('TOGGLE_TAB_COLLAPSE', { tabId: original });
  const rootIds = async () => (await state()).workspaces.find(w => w.id === workspaceId).rootOrder.map(ref => ref.tabId);
  const beforeIds = await rootIds();
  assert.ok(beforeIds.includes(original));
  await right(row(original));
  await menu('替换为虚拟标签页');
  const replacement = await until(async () => {
    const { tabs } = await state();
    const node = tabs[tabs[child]?.parentTabId];
    return !tabs[original] && node?.virtual && node;
  }, 'replace parent in place');
  assert.equal(replacement.title, 'Daily replace-parent');
  assert.equal(replacement.parentTabId, null);
  assert.deepEqual(await rootIds(), beforeIds.map(id => id === original ? replacement.tabId : id));
  assert.equal(replacement.collapsed, true);
  assert.equal(await groupOf(child), nativeGroup);
  assert.ok(!(await live()).some(([id]) => id === original));
  await ok('UNDO');
  const undone = (await state()).tabs;
  assert.equal(undone[replacement.tabId], undefined);
  const reopened = undone[child].parentTabId;
  assert.equal(undone[reopened].url, pages.url('replace-parent'));
  assert.deepEqual(await rootIds(), beforeIds.map(id => id === original ? reopened : id));
  assert.equal(await groupOf(reopened), nativeGroup);
  await ok('REDO');
  assert.equal((await state()).tabs[child].parentTabId, replacement.tabId);
  assert.ok(!(await live()).some(([id]) => id === reopened));
  await click(row(replacement.tabId) + ' .tab-chevron');
  await click(row(child) + ' [aria-label="更多操作"]');
  await menu('替换为虚拟标签页');
  const leaf = await until(async () => Object.values((await state()).tabs)
    .find(t => t.virtual && t.parentTabId === replacement.tabId), 'replace leaf from more menu');
  assert.equal(leaf.title, 'Daily replace-child');
  assert.equal((await live()).length, openedTabs.length);
  await until(() => run(async id => (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1.tabs[id]?.virtual,
    leaf.tabId), 'replacement persisted');
  console.log('Right-click parent replacement, undo, redo and More menu leaf replacement passed');
  await ok('TOGGLE_TAB_COLLAPSE', { tabId: replacement.tabId });
  await click(row(replacement.tabId) + ' [aria-label="更多操作"]');
  await menu('替换为新标签页');
  const replacedParent = async () => {
    const { tabs } = await state();
    return !tabs[replacement.tabId] && tabs[tabs[leaf.tabId]?.parentTabId];
  };
  const newParent = await until(replacedParent, 'new workspace parent');
  assert.ok(!newParent.virtual && newParent.collapsed && newParent.active);
  assert.equal(newParent.workspaceId, workspaceId);
  assert.equal(await groupOf(newParent.tabId), nativeGroup);
  assert.deepEqual(await rootIds(), beforeIds.map(id => id === original ? newParent.tabId : id));
  assert.equal((await live()).length, openedTabs.length + 1);
  await until(() => run(async (id, child) => {
    const { tabs } = (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1;
    return tabs[id]?.collapsed && tabs[child]?.parentTabId === id;
  }, newParent.tabId, leaf.tabId), 'new parent persisted');
  await ok('UNDO');
  assert.equal((await state()).tabs[replacement.tabId].title, replacement.title);
  assert.equal((await state()).tabs[leaf.tabId].parentTabId, replacement.tabId);
  assert.equal((await live()).length, openedTabs.length);
  await ok('REDO');
  const redone = await replacedParent();
  assert.ok(redone?.collapsed && !redone.virtual);
  assert.equal(await groupOf(redone.tabId), nativeGroup);
  await ok('UNDO');
  assert.equal((await state()).tabs[leaf.tabId].parentTabId, replacement.tabId);
  console.log('Virtual to new tab via both menus, placement, persistence, undo and redo passed');
  await until(() => run(async id => (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1.tabs[id]?.collapsed, inner), 'disk flush');
  await browser.close();
  if (extensionRecovery) await rm(join(profile, 'Default', 'Sessions'), { recursive: true, force: true });
  browser = await launchExtension(executable, profile, extensionRecovery ? [] : ['--restore-last-session']);
  panel = await browser.page('options.html');
  if (extensionRecovery) {
    const current = await state();
    assert.equal(Object.values(current.tabs).filter(t => t.url.startsWith(pages.origin)).length, 0);
    assert.equal(current.workspaces.find(ws => ws.id === workspaceId).recoveryTabs.length, 3);
    assert.equal(current.tabs[inner].virtual, true);
  }
  await until(async () => {
    const { tabs } = await state();
    return tabs[loose]?.virtual && tabs[loose].title === '' && tabs[inner]?.collapsed && tabs[inner].parentTabId === root &&
      Object.values(tabs).filter(t => t.parentTabId === inner && t.url.startsWith(pages.origin)).length === 3;
  }, 'restart restores virtual and real IDs', extensionRecovery ? 100000 : 30000);
  assert.equal(Object.values((await state()).tabs).filter(t => t.url.startsWith(pages.origin)).length, 3);
  assert.equal((await state()).tabs[leaf.tabId]?.parentTabId, replacement.tabId);
  console.log('Chrome restart with nested, collapsed and empty virtual nodes passed');
} finally {
  await browser?.close();
  await pages.close();
  await rm(profile, { recursive: true, force: true });
}
