// Build first. Pass a Chrome for Testing executable to run against isolated profiles.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchExtension, reloadExtension, until } from './helpers/chromeExtension.mjs';

const executable = process.argv[2] || process.env.CHROME_BIN;
assert.ok(executable, 'Provide a Chrome for Testing or Chromium executable');
const launchArgs = JSON.parse(process.env.TABSPACE_BROWSER_ARGS || '[]');
assert.ok(Array.isArray(launchArgs) && launchArgs.every(arg => typeof arg === 'string'), 'TABSPACE_BROWSER_ARGS must be a JSON string array');
const extensionRecovery = process.argv.includes('--extension-recovery');
const upgrade = process.argv.includes('--upgrade');
if (upgrade) assert.ok(process.env.TABSPACE_PREVIOUS_DIST, 'Set TABSPACE_PREVIOUS_DIST to a trusted unpacked release');
const restartOnly = process.argv.includes('--restart-only');
const restartComplete = new Error('restart-only complete');
const temp = await mkdtemp(join(tmpdir(), 'tabspace-persistence-'));
const profile = join(temp, 'original');
// Reuse the same temporary extension path to preserve the ID across builds.
const extension = upgrade ? join(temp, 'extension') : undefined;
const entries = ['manifest.json', 'background.js', 'content.js', 'sidepanel.html', 'options.html'];
async function installBuild(directory) {
  const manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  if (directory === 'dist') assert.equal(manifest.name, 'TwigDesk');
  else assert.ok(['TabSpace', 'TwigDesk'].includes(manifest.name));
  const hash = createHash('sha256');
  for (const file of entries) hash.update(await readFile(join(directory, file)));
  const digest = hash.digest('hex');
  await rm(extension, { recursive: true, force: true });
  await cp(directory, extension, { recursive: true });
  console.log('Testing build', manifest.version, digest);
  return digest;
}

async function verifyBuild(expected) {
  const actual = await panel.run(async files => {
    const parts = await Promise.all(files.map(async file =>
      (await fetch(chrome.runtime.getURL(file), { cache: 'no-store' })).arrayBuffer()));
    const bytes = await new Blob(parts).arrayBuffer();
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(hash, n => n.toString(16).padStart(2, '0')).join('');
  }, entries);
  assert.equal(actual, expected);
}
const freshProfile = join(temp, 'fresh');
const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.end(`<!doctype html><title>${request.url.slice(1).replace(/[^a-z-]/g, '')}</title>`);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = name => `http://127.0.0.1:${server.address().port}/${name}`;
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9X8AAAAASUVORK5CYII=', 'base64');
const marker = { label: 'Keep after restart', tone: 'soft' };
let browser;
let panel;

const send = (type, args = {}) => panel.run(message => chrome.runtime.sendMessage(message), { type, ...args });
async function ok(type, args) {
  const result = await send(type, args);
  assert.equal(result?.ok, true, `${type}: ${result?.error}`);
  return result;
}
const state = async () => (await ok('GET_STATE')).state;
const disk = () => panel.run(async () => (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1);
const wsById = (model, id) => model.workspaces.find(item => item.id === id);
const nodeAt = (model, address) => Object.values(model.tabs).filter(tab => tab.url === address);
const textIn = (page, selector, contents) => page.run((sel, txt) =>
  document.querySelector(sel)?.textContent.includes(txt), selector, contents);

async function launch(directory, restore = false) {
  browser = await launchExtension(executable, directory, [...launchArgs, ...(restore ? ['--restore-last-session'] : [])],
    { headless: process.env.TABSPACE_HEADED !== '1', extension });
  console.log('Browser:', JSON.stringify(await browser.cdp('Browser.getVersion')));
  panel = await browser.page('sidepanel.html');
  await state();
}

async function createTab(name, workspaceId, parentTabId) {
  const { tabId } = parentTabId
    ? await ok('CREATE_CHILD_TAB', { parentTabId })
    : await ok('CREATE_WORKSPACE_TAB', { workspaceId });
  await panel.run((id, address) => chrome.tabs.update(id, { url: address, active: false }), tabId, url(name));
  await until(async () => (await state()).tabs[tabId]?.url === url(name), `${name} navigation`);
  return tabId;
}

async function upload(page, selector, path) {
  const { root } = await page.cdp('DOM.getDocument');
  const { nodeId } = await page.cdp('DOM.querySelector', { nodeId: root.nodeId, selector });
  assert.ok(nodeId, selector);
  await page.cdp('DOM.setFileInputFiles', { nodeId, files: [path] });
}

async function imageBytes(id) {
  const bytes = await panel.run(imageId => new Promise((resolve, reject) => {
    const request = indexedDB.open('tabspace-images-v1', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const entry = db.transaction('images').objectStore('images').get(imageId);
      entry.onerror = () => { db.close(); reject(entry.error); };
      entry.onsuccess = async () => {
        db.close();
        if (!entry.result) return reject(new Error('Saved original is missing'));
        try { resolve(Array.from(new Uint8Array(await entry.result.blob.arrayBuffer()))); }
        catch (error) { reject(error); }
      };
    };
  }), id);
  return Buffer.from(bytes);
}

async function point(selector) {
  return until(() => panel.run(sel => {
    const element = document.querySelector(sel);
    if (!element) return null;
    const { x, y, width, height } = element.getBoundingClientRect();
    const point = { x: Math.floor(x + width / 2), y: Math.floor(y + height / 2) };
    return element.contains(document.elementFromPoint(point.x, point.y)) ? point : null;
  }, selector), `visible drag point ${selector}`);
}

async function drag(from, destination, cancel = false) {
  const mouse = (type, point, buttons) => panel.cdp('Input.dispatchMouseEvent', {
    type, ...point, buttons, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', clickCount: 1,
  });
  await mouse('mouseMoved', from, 0);
  await mouse('mousePressed', from, 1);
  await mouse('mouseMoved', { x: from.x + 8, y: from.y }, 1);
  // Lifting the source subtree shifts the destination card. Aim at its live header.
  await until(() => panel.run(isUpgrade => {
    // 1.0.5 shows the preview without lifting rows out of the tree.
    const legacy = isUpgrade && chrome.runtime.getManifest().version === '1.0.5';
    return !!document.querySelector(legacy ? '.tab-drag-preview' : '.is-lifted') &&
      !document.querySelector('.tree-list.is-removing');
  }, upgrade), 'source drag ready');
  const to = await point(destination);
  await mouse('mouseMoved', to, 1);
  if (cancel) {
    await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await panel.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  }
  await mouse('mouseReleased', to, 0);
  await until(() => panel.run(() => !document.querySelector('.tab-drag-preview, .is-lifted, .tree-list.is-removing')), 'drop settled');
}

async function verifyTree(workspaceId, dividerId, names) {
  const [anchorName, rootName, childName] = names;
  const model = await state();
  const workspace = wsById(model, workspaceId);
  const tabs = names.map(name => {
    const matches = nodeAt(model, url(name));
    assert.equal(matches.length, 1, `one model tab for ${name}`);
    return matches[0];
  });
  const [anchor, root, child] = tabs;
  const native = await panel.run(addresses => chrome.tabs.query({}).then(tabs =>
    tabs.filter(tab => addresses.includes(tab.url))), names.map(url));
  assert.deepEqual(native.map(tab => tab.id).sort(), tabs.map(tab => tab.tabId).sort(), 'exact native tab IDs');
  assert.ok(native.every(tab => tab.groupId === workspace.chromeGroupId && tab.windowId === workspace.windowId));
  assert.deepEqual(tabs.map(tab => [tab.workspaceId, tab.windowId, tab.parentTabId]), [
    [workspaceId, workspace.windowId, null], [workspaceId, workspace.windowId, null],
    [workspaceId, workspace.windowId, root.tabId],
  ]);
  assert.deepEqual(workspace.rootOrder, [
    { kind: 'tab', tabId: anchor.tabId }, { kind: 'divider', id: dividerId }, { kind: 'tab', tabId: root.tabId },
  ]);
  assert.equal(workspace.dividers[0].label, 'Validated divider');
  assert.deepEqual(child.manualTag, marker);
  const durable = await disk();
  assert.deepEqual(wsById(durable, workspaceId).rootOrder, workspace.rootOrder);
  for (const tab of tabs) {
    const { tabId, workspaceId, windowId, parentTabId, manualTag } = durable.tabs[tab.tabId];
    assert.deepEqual({ tabId, workspaceId, windowId, parentTabId, manualTag },
      { tabId: tab.tabId, workspaceId: tab.workspaceId, windowId: tab.windowId,
        parentTabId: tab.parentTabId, manualTag: tab.manualTag });
  }
  if (!root.collapsed) {
    const card = `#ws-card-${workspaceId}`;
    await until(() => panel.run((sel, ids) => {
      const rows = [...(document.querySelector(sel)?.querySelectorAll('.tab-row') ?? [])];
      return rows.map(row => row.id).join(',') === ids.map(id => `tab-row-${id}`).join(',');
    }, card, tabs.map(tab => tab.tabId)), `visible rows for ${anchorName}, ${rootName}, ${childName}`);
  }
  return { workspace, anchor, root, child };
}

try {
  const previous = upgrade && await installBuild(process.env.TABSPACE_PREVIOUS_DIST);
  await launch(profile, true);
  const workerUrl = browser.worker.url;
  if (upgrade) await verifyBuild(previous);
  const { workspace: source } = await ok('CREATE_WORKSPACE', { name: 'Source' });
  const { workspace: target } = await ok('CREATE_WORKSPACE', { name: 'Destination' });
  const anchor = await createTab('anchor', target.id);
  await ok('ACTIVATE_TAB', { tabId: anchor });
  const { divider } = await ok('ADD_DIVIDER', { workspaceId: target.id, label: 'Temporary name' });
  await ok('UPDATE_DIVIDER', { workspaceId: target.id, dividerId: divider.id, label: 'Validated divider' });
  const root = await createTab('root', source.id);
  const child = await createTab('child', source.id, root);
  await ok('SET_TAB_TAG', { tabId: child, tag: marker });
  const loose = await createTab('loose', null);
  await ok('SET_TAB_TAG', { tabId: loose, tag: { label: 'Ungrouped', tone: 'deep' } });
  await ok('SET_TAB_POSITION_PINNED', { tabId: loose, pinned: true });

  const begin = `#tab-row-${root} .tab-title`;
  const destination = `#ws-card-${target.id} .ws-header`;
  await panel.cdp('Page.bringToFront');
  const windowsBefore = await panel.run(() => chrome.windows.getAll().then(items => items.map(win => win.id)));
  await drag(await point(begin), destination, true);
  assert.equal((await state()).tabs[root].workspaceId, source.id);
  assert.deepEqual(await panel.run(() => chrome.windows.getAll().then(items => items.map(win => win.id))), windowsBefore);
  await drag(await point(begin), destination);
  await until(async () => (await state()).tabs[root]?.workspaceId === target.id, 'pointer drop moves subtree');
  await verifyTree(target.id, divider.id, ['anchor', 'root', 'child']);
  await ok('UNDO');
  assert.equal((await disk()).tabs[child].workspaceId, source.id);
  await ok('REDO');
  await verifyTree(target.id, divider.id, ['anchor', 'root', 'child']);
  console.log('PASS sidebar pointer drop, Escape cancellation, and durable subtree undo/redo');

  await ok('ADD_TODO', { workspaceId: target.id, title: 'Initial task' });
  const todo = wsById(await state(), target.id).todos[0];
  await ok('UPDATE_TODO', { workspaceId: target.id, todoId: todo.id, patch: { title: 'Updated task', completed: true } });
  const { widget } = await ok('CREATE_WIDGET', { widgetType: 'quickLinks', name: 'Links' });
  const { link } = await ok('QUICK_LINK_ADD', { widgetId: widget.id, link: { title: 'Initial link', url: url('link') } });
  await ok('QUICK_LINK_UPDATE', { widgetId: widget.id, linkId: link.id, patch: { title: 'Updated link' } });
  await ok('IMPORT_STATE', { payload: { domainTagging: { hosts: {
    '127.0.0.1': { tag: { label: 'Local fixture', tone: 'subtle' } },
  } } } });
  await ok('UPDATE_SETTINGS', { settings: { ...(await state()).settings, theme: 'dark' } });
  const imagePath = join(temp, 'fixture.png');
  await writeFile(imagePath, image);
  await ok('UPDATE_WORKSPACE', { workspaceId: target.id, patch: { activeTab: 'todos' } });
  await until(() => panel.run(sel => Boolean(document.querySelector(sel)), `#ws-card-${target.id} .image-stash-file`), 'workspace image input');
  await upload(panel, `#ws-card-${target.id} .image-stash-file`, imagePath);
  const imageId = await until(async () => wsById(await disk(), target.id)?.stashedImages?.[0]?.id, 'durable uploaded image');
  assert.deepEqual(await imageBytes(imageId), image);
  await ok('DELETE_STASH_IMAGE', { workspaceId: target.id, imageId });
  assert.deepEqual(wsById(await disk(), target.id).stashedImages, []);
  await ok('UNDO');
  assert.equal(wsById(await disk(), target.id).stashedImages[0].id, imageId);
  assert.deepEqual(await imageBytes(imageId), image);
  await ok('UPDATE_WORKSPACE', { workspaceId: target.id, patch: { activeTab: 'tree' } });
  await ok('SET_TAB_POSITION_PINNED', { tabId: root, pinned: true });
  const secondWindowId = await panel.run(address => chrome.windows.create({ url: address, focused: false }).then(win => win.id),
    url('second-window'));
  const { workspace: other } = await ok('CREATE_WORKSPACE', { name: 'Other window', windowId: secondWindowId });
  await createTab('other-anchor', other.id);
  const otherLoose = await panel.run((windowId, address) => chrome.tabs.create({ windowId, url: address, active: false }).then(t => t.id),
    secondWindowId, url('loose'));
  await until(async () => (await state()).tabs[otherLoose]?.url === url('loose'), 'same URL in second window');
  await ok('SET_TAB_TAG', { tabId: otherLoose, tag: { label: 'Other window tag', tone: 'subtle' } });
  await panel.run(async () => {
    const current = await chrome.tabs.getCurrent();
    await chrome.windows.update(current.windowId, { focused: true });
    await chrome.tabs.update(current.id, { active: true });
  });
  const { snapshot: beforeRestart } = await ok('CREATE_SNAPSHOT');

  const candidate = upgrade && await installBuild('dist');
  if (upgrade) {
    assert.notEqual(candidate, previous, 'Upgrade test needs two different builds');
    // Chrome can keep the old service worker when two unpacked builds share a version.
    // Explicitly reload in this disposable profile before testing the full restart.
    await reloadExtension(browser);
    panel = await browser.page('sidepanel.html');
    await verifyBuild(candidate);
    const migrated = await state();
    assert.equal(migrated.settings.tagRules[0].matchMode, 'host');
    assert.equal(migrated.settings.tagRules[0].urlPattern, '127.0.0.1');
    assert.equal(migrated.settings.tagRules[0].protectFromCleanup, true);
    assert.equal(migrated.domainTagging, undefined);
    assert.equal(wsById(migrated, target.id).todosEnabled, true);
    assert.equal(migrated.settings.cleanupUseAi, false);
    assert.deepEqual(migrated.tabs[child].manualTag, marker);
  }
  await browser.close({ shutdownTimeout: Number(process.env.TABSPACE_SHUTDOWN_TIMEOUT || 3000),
    terminateGracefully: process.env.TABSPACE_TERMINATE_GRACEFULLY === '1' });
  browser = undefined;
  if (extensionRecovery) {
    // Drop native session files in this temporary profile while preserving extension storage.
    await rm(join(profile, 'Default', 'Sessions'), { recursive: true, force: true });
  }
  await launch(profile, !extensionRecovery);
  if (upgrade) {
    assert.equal(browser.worker.url, workerUrl, 'extension identity changed');
    await verifyBuild(candidate);
  }
  const launched = await state();
  const nativeSessionRestored = nodeAt(launched, url('child')).length > 0;
  console.log('After full relaunch:', JSON.stringify({
    childAlreadyPresent: nodeAt(launched, url('child')).length,
    pendingWorkspaces: launched.workspaces.map(ws => [ws.name, ws.recoveryTabs?.length || 0]),
  }));
  if (extensionRecovery) {
    const pending = await state();
    assert.equal(nodeAt(pending, url('child')).length, 0, 'browser did not restore the pages itself');
    assert.equal(pending.ungroupedRecoveryTabs.filter(t => t.url === url('loose')).length, 2);
    assert.equal(await panel.run(() => document.querySelector('.storage-notice [role="status"]') !== null), false);
    await until(() => panel.run(() => Boolean(document.querySelector('.ws-card .ws-body'))), 'workspace tree');
    assert.equal(await panel.run(() => /等待恢复|立即恢复/.test(document.body.innerText)), false);
    assert.equal(wsById(pending, target.id).recoveryTabs.length, 3);
    assert.equal(wsById(pending, other.id).recoveryTabs.length, 1);
  }
  await until(async () => {
    const current = await state().catch(async error => {
      if (!error.message.includes('Session with given id not found')) throw error;
      panel = await browser.page('sidepanel.html');
      return state();
    });
    return nodeAt(current, url('child')).length === 1 && nodeAt(current, url('loose')).length === 2;
  },
    extensionRecovery ? 'automatic TwigDesk recovery' : 'native Chrome session restore',
    Number(process.env.TABSPACE_RESTORE_TIMEOUT || (extensionRecovery ? 100_000 : 10_000))).catch(async error => {
      console.error(await panel.run(async () => ({
        alarms: await chrome.alarms.getAll(),
        recovery: await chrome.storage.session.get('tabspace_startup_recovery_v1'),
        tabs: (await chrome.tabs.query({})).map(tab => [tab.windowId, tab.url, tab.status, tab.groupId]),
      })).catch(() => null));
    throw error;
  });
  if (upgrade) {
    // The manager tab and second test window can change which window owns the restored panel.
    const targetWindow = wsById(await state(), target.id).windowId;
    if (await panel.run(async () => (await chrome.windows.getCurrent()).id) !== targetWindow) {
      await panel.run(windowId => chrome.tabs.create({
        windowId, url: chrome.runtime.getURL('sidepanel.html#upgrade'),
      }), targetWindow);
      panel = await browser.page('sidepanel.html#upgrade');
    }
    await panel.cdp('Page.bringToFront');
    assert.equal(await panel.run(async () => (await chrome.windows.getCurrent()).id), targetWindow);
  }
  const after = await verifyTree(target.id, divider.id, ['anchor', 'root', 'child']);
  assert.notEqual(after.root.tabId, root);
  assert.equal(after.root.positionPinned, true);
  const restarted = await disk();
  assert.deepEqual(after.workspace.todos.map(item => [item.title, item.completed]), [['Updated task', true]]);
  assert.equal(after.workspace.stashedImages[0].id, imageId);
  assert.deepEqual(await imageBytes(imageId), image);
  assert.equal(restarted.widgets.find(item => item.id === widget.id).links[0].title, 'Updated link');
  assert.equal(restarted.settings.theme, 'dark');
  assert.equal(restarted.settings.tagRules.find(r => r.matchMode === 'host' && r.urlPattern === '127.0.0.1').name, 'Local fixture');
  assert.ok((await ok('LIST_SNAPSHOTS')).snapshots.some(snapshot => snapshot.reason === 'manual'));

  if (upgrade) {
    assert.equal(after.workspace.todosEnabled, true);
    assert.equal(restarted.settings.cleanupUseAi, false);
    assert.equal(restarted.settings.organizeUseAi, false);
    assert.equal(restarted.settings.maxExpandedWorkspaces, 3);
    assert.ok(restarted.settings.toolbarOrder.includes('undo'));
    const { snapshot } = await ok('GET_SNAPSHOT', { snapshotId: beforeRestart.id });
    const old = wsById(snapshot.data, target.id);
    assert.equal(old.stashedImages[0].id, imageId);
    assert.equal(old.todos[0].title, 'Updated task');
    assert.equal(snapshot.data.tabs[child].parentTabId, root);
    assert.deepEqual(snapshot.data.tabs[child].manualTag, marker);
    assert.equal(snapshot.data.tabs[root].positionPinned, true);
    console.log('PASS previous build data, settings migration, snapshot and original image retained');
  }

  if (extensionRecovery) {
    const recovered = await disk();
    assert.equal(nodeAt(recovered, url('other-anchor')).length, 1);
    assert.deepEqual(nodeAt(recovered, url('loose')).map(tab =>
      [tab.manualTag.label, Boolean(tab.positionPinned), tab.workspaceId]).sort(),
    [['Other window tag', false, null], ['Ungrouped', true, null]]);
    assert.equal((await ok('RECOVER_UNGROUPED_TABS')).restored, 0);
    console.log('PASS relaunch without native session restore: TwigDesk automatically reconstructs workspaces and ungrouped tabs');
  } else {
    const usedRecoveryFallback = !nativeSessionRestored && process.env.TABSPACE_ALLOW_RECOVERY_FALLBACK === '1';
    if (usedRecoveryFallback) {
      assert.equal((await ok('RECOVER_UNGROUPED_TABS')).restored, 0, 'repeat recovery opens no duplicates');
      console.log('RESTORE_FALLBACK: browser did not restore its session; TwigDesk automatically restored workspaces and ungrouped tabs');
    }
    const looseAfter = nodeAt(await disk(), url('loose'));
    assert.equal(looseAfter.length, 2);
    const originalLoose = usedRecoveryFallback ? looseAfter.find(tab => tab.manualTag?.label === 'Ungrouped')
      : looseAfter.find(tab => tab.windowId === after.workspace.windowId);
    const secondLoose = usedRecoveryFallback ? looseAfter.find(tab => tab.manualTag?.label === 'Other window tag')
      : looseAfter.find(tab => tab.windowId === wsById(restarted, other.id).windowId);
    if (usedRecoveryFallback) {
      // With one startup window, both records can be restored in that window.
      assert.deepEqual(looseAfter.map(tab => [tab.workspaceId, Boolean(tab.positionPinned), tab.manualTag.label]).sort(),
        [[null, false, 'Other window tag'], [null, true, 'Ungrouped']].sort());
    } else {
      assert.deepEqual([originalLoose.workspaceId, originalLoose.positionPinned, originalLoose.manualTag.label],
        [null, true, 'Ungrouped']);
      assert.deepEqual([secondLoose.workspaceId, Boolean(secondLoose.positionPinned), secondLoose.manualTag.label],
        [null, false, 'Other window tag']);
    }
    console.log('PASS full Chrome relaunch preserves native groups, divider slots, pins, tags and ancillary data');
    if (restartOnly) throw restartComplete;

    let options = await browser.page('options.html');
    const worker = await browser.attach(browser.worker.targetId);
    await worker.run(() => {
      globalThis.testOriginalSet = chrome.storage.local.set;
      chrome.storage.local.set = async entries => {
        if (entries.tabspace_state_v1) throw new Error('TEST_QUOTA');
        return globalThis.testOriginalSet.call(chrome.storage.local, entries);
      };
    });
    const rejected = await send('SET_TAB_TAG', { tabId: after.child.tabId, tag: { ...marker, label: 'Saved on retry' } });
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /尚未保存/);
    assert.deepEqual((await disk()).tabs[after.child.tabId].manualTag, marker);
    const notice = '.storage-notice [role="alert"]';
    await Promise.all([panel, options].map(page =>
      until(() => textIn(page, notice, '本地保存失败'), 'unsaved state warning')));
    await worker.run(() => { chrome.storage.local.set = globalThis.testOriginalSet; });
    await options.run(sel => document.querySelector(`${sel} button`).click(), notice);
    await Promise.all([panel, options].map(page =>
      until(async () => !(await page.run(sel => Boolean(document.querySelector(sel)), notice)), 'retry clears warning')));
    assert.equal((await disk()).tabs[after.child.tabId].manualTag.label, 'Saved on retry');
    console.log('PASS failed Chrome storage write is visible on both pages and retries durably from settings');

    const protectedDelete = await send('DELETE_WORKSPACE', { workspaceId: target.id, closeTabs: true });
    assert.equal(protectedDelete.ok, false);
    assert.match(protectedDelete.error, /固定/);
    await panel.run(windowId => chrome.tabs.create({
      windowId, url: chrome.runtime.getURL('sidepanel.html?control'), active: true,
    }), secondLoose.windowId);
    panel = await browser.page('sidepanel.html?control');
    await panel.run(windowId => chrome.windows.remove(windowId), after.workspace.windowId);
    await until(async () => !wsById(await disk(), target.id), 'closed window workspace removed');
    const point = await until(async () => (await ok('LIST_SNAPSHOTS')).snapshots.find(s => s.label === '关闭窗口前'), 'window safety snapshot');
    const closed = await disk();
    assert.equal(closed.ungroupedRecoveryTabs.filter(t => t.url === url('loose') && t.restoreOnStartup === false).length, 1);
    assert.equal(await panel.run(() => document.querySelector('.storage-notice [role="status"]') !== null), false);
    assert.deepEqual(nodeAt(closed, url('loose')).map(tab => tab.manualTag.label), ['Other window tag']);
    console.log('PASS closing another window preserves its layout without a prompt or reopening its pages');
    options = await browser.page('options.html');
    const downloads = join(temp, 'downloads');
    await mkdir(downloads);
    await browser.cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
    await options.run(() => [...document.querySelectorAll('#backup button')].find(button =>
      button.textContent.trim() === '导出 JSON').click());
    const backupPath = await until(async () => {
      const file = (await readdir(downloads)).find(name => name.endsWith('.json'));
      return file && join(downloads, file);
    }, 'downloaded JSON backup');
    const backup = JSON.parse(await readFile(backupPath, 'utf8'));
    assert.equal(backup.stashedImageData[imageId], `data:image/png;base64,${image.toString('base64')}`);
    assert.equal(backup.current.archives, undefined);
    const savedTabs = Object.values(backup.history.snapshots.find(s => s.id === point.id).data.tabs).filter(tab => tab.workspaceId === target.id);
    assert.equal(savedTabs.length, 3);
    assert.equal(savedTabs.filter(tab => tab.positionPinned).length, 1);
    await browser.close();
    browser = undefined;

    await launch(freshProfile);
    const freshOptions = await browser.page('options.html#settings/backup');
    const existing = await createTab('existing', null);
    const importSelector = '#backup input[type=file]';
    const bad = join(temp, 'broken.json');
    await writeFile(bad, JSON.stringify({ ...backup, stashedImageData: { [imageId]: 'data:image/png;base64,AA==' } }));
    await upload(freshOptions, importSelector, bad);
    await until(() => textIn(freshOptions, 'body', '备份中的图片文件不完整'), 'invalid original rejected in settings');
    assert.equal((await disk()).archives, undefined);
    let importCount;
    for (let index = 0; index < 2; index++) {
      await upload(freshOptions, importSelector, backupPath);
      await until(() => freshOptions.run(selector => !document.querySelector(selector).value &&
        document.body.textContent.includes('备份导入成功'), importSelector), 'JSON import completion');
      const list = await ok('LIST_SNAPSHOTS');
      if (index === 0) importCount = list.snapshots.length;
      else assert.equal(list.snapshots.length, importCount, 'repeated import deduplicates history');
      assert.equal((await disk()).archives, undefined, 'import does not add legacy records');
      assert.equal((await disk()).widgets.length, 0, 'import does not change live widgets');
    }
    const imported = (await ok('LIST_SNAPSHOTS')).snapshots.find(point => point.label === '备份中的当前数据');
    assert.ok(imported);
    const recovery = await ok('RESTORE_SNAPSHOT', { snapshotId: imported.id, workspaceIds: [], includeWidgets: true });
    assert.equal(recovery.workspaceIds.length, 0);
    assert.equal((await disk()).tabs[existing].url, url('existing'));
    assert.equal(nodeAt(await disk(), url('loose')).length, 0);
    assert.equal(nodeAt(await disk(), url('root')).length, 0);
    const restored = await ok('RESTORE_SNAPSHOT', { snapshotId: point.id, workspaceIds: [target.id] });
    const restoredState = await disk();
    const restoredWorkspace = wsById(restoredState, restored.workspaceIds[0]);
    const restoredRoot = nodeAt(restoredState, url('root'))[0];
    const restoredChild = nodeAt(restoredState, url('child'))[0];
    assert.equal(restoredChild.parentTabId, restoredRoot.tabId);
    assert.equal(restoredChild.manualTag.label, 'Saved on retry');
    assert.equal(restoredRoot.positionPinned, true);
    assert.equal(restoredWorkspace.dividers[0].label, 'Validated divider');
    assert.equal(restoredWorkspace.rootOrder[1].kind, 'divider');
    assert.deepEqual(restoredWorkspace.todos.map(item => [item.title, item.completed]), [['Updated task', true]]);
    assert.notEqual(restoredWorkspace.stashedImages[0].id, imageId);
    assert.deepEqual(await imageBytes(restoredWorkspace.stashedImages[0].id), image);
    console.log('PASS settings JSON export/import across profiles preserves image bytes, workspace tree and existing tabs');

    await until(() => freshOptions.run(() => {
      const save = document.querySelector('.snapshot-actions button');
      if (!save || save.disabled) return false;
      save.click();
      return true;
    }), 'snapshot capture button');
    await until(() => textIn(freshOptions, '#snapshots .snapshot-notice', '快照已保存'), 'real snapshot capture');
    assert.equal(await freshOptions.run(() => document.querySelector('.snapshot-row')?.checkVisibility({ visibilityProperty: true })), false);
    await freshOptions.run(() => document.querySelector('.snapshot-history-toggle').click());
    await until(() => freshOptions.run(() => document.querySelector('.snapshot-row button')?.checkVisibility({ visibilityProperty: true }) &&
      !document.querySelector('#snapshot-history').getAnimations().length), 'snapshot preview button');
    await freshOptions.run(() => document.querySelector('.snapshot-row button').click());
    await until(() => freshOptions.run(name => {
      const dialog = document.querySelector('.snapshot-dialog[open]');
      if (!dialog) return false;
      const selected = [...dialog.querySelectorAll('.snapshot-preview-workspace')].find(section =>
        section.querySelector('strong')?.textContent === name);
      if (!selected) return false;
      selected.querySelector('summary').click();
      return true;
    }, restoredWorkspace.name), 'selected workspace preview');
    assert.ok(await textIn(freshOptions, '.snapshot-dialog details[open]', 'Validated divider'));
    assert.ok(await textIn(freshOptions, '.snapshot-dialog details[open]', 'Updated task'));
    await freshOptions.run(name => {
      for (const label of document.querySelectorAll('.snapshot-dialog .snapshot-choice')) {
        const input = label.querySelector('input');
        if (input.checked && label.querySelector('strong')?.textContent !== name) input.click();
      }
      document.querySelector('.snapshot-dialog-foot button').click();
    }, restoredWorkspace.name);
    await until(() => textIn(freshOptions, '.snapshot-dialog .snapshot-notice', '已创建恢复副本'), 'selective snapshot restore');
    const withCopy = await disk();
    const justAdded = withCopy.workspaces.filter(ws => !wsById(restoredState, ws.id));
    assert.equal(justAdded.length, 1);
    const [snapshotCopy] = justAdded;
    assert.match(snapshotCopy.name, /恢复副本/);
    const newTabs = Object.values(withCopy.tabs).filter(tab => tab.workspaceId === snapshotCopy.id);
    assert.deepEqual(newTabs.map(tab => tab.url).sort(), ['anchor', 'child', 'root'].map(url));
    assert.equal(newTabs.find(tab => tab.url === url('child')).parentTabId, newTabs.find(tab => tab.url === url('root')).tabId);
    assert.equal(snapshotCopy.dividers[0].label, 'Validated divider');
    assert.deepEqual(await imageBytes(snapshotCopy.stashedImages[0].id), image);
    assert.deepEqual(wsById(withCopy, restoredWorkspace.id).rootOrder, restoredWorkspace.rootOrder);
    assert.equal(nodeAt(withCopy, url('existing')).length, 1);
    assert.equal(withCopy.widgets.length, restoredState.widgets.length);
    console.log('PASS snapshot UI previews tree data and restores only the selected copy');
  }
} catch (error) {
  if (error !== restartComplete) throw error;
} finally {
  await browser?.close({ graceful: false });
  await new Promise(resolve => server.close(resolve));
  if (process.env.TABSPACE_KEEP_PROFILE === '1') console.log('Retained test profile:', temp);
  else await rm(temp, { recursive: true, force: true });
}
