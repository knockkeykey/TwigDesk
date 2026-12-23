// Build first; uses only isolated Chrome profiles and a copy with simulated store metadata.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchMockStoreExtension, until } from './helpers/chromeExtension.mjs';
const executable = process.argv[2]; assert.ok(executable, 'Provide Chrome for Testing executable');
const temp = await mkdtemp(join(tmpdir(), 'tabspace-snapshots-'));
const profile = join(temp, 'profile');
let browser, panel, options;
const send = (type, args = {}) => panel.run(msg => chrome.runtime.sendMessage(msg), { type, ...args });
async function ok(type, args) { const result = await send(type, args); assert.equal(result.ok, true, `${type}: ${result.error}`); return result; }
const state = async () => (await ok('GET_STATE')).state;
async function launch() {
  browser = await launchMockStoreExtension(executable, profile);
  panel = await browser.page('sidepanel.html'); await state();
  options = await browser.page('options.html#settings/backup');
}
async function imageBytes(id, remove = false) {
  return panel.run((imageId, remove) => new Promise((resolve, reject) => {
    const request = indexedDB.open('tabspace-images-v1', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result, tx = db.transaction('images', remove ? 'readwrite' : 'readonly');
      const record = remove ? tx.objectStore('images').delete(imageId) : tx.objectStore('images').get(imageId);
      record.onsuccess = async () => resolve(remove ? true : Array.from(new Uint8Array(await record.result.blob.arrayBuffer())));
      tx.oncomplete = () => db.close(); tx.onabort = () => reject(tx.error);
    };
  }), id, remove);
}
try {
  await launch(); console.log('Browser:', (await browser.cdp('Browser.getVersion')).product);
  const { workspace } = await ok('CREATE_WORKSPACE', { name: 'Snapshot-only original' });
  await ok('UPDATE_WORKSPACE', { workspaceId: workspace.id, patch: { todosEnabled: true, activeTab: 'todos' } });
  await until(() => panel.run(id => Boolean(document.querySelector(`#ws-card-${id} .image-stash-file`)), workspace.id), 'image upload');
  const { root } = await panel.cdp('DOM.getDocument');
  const { nodeId } = await panel.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: `#ws-card-${workspace.id} .image-stash-file` });
  await panel.cdp('DOM.setFileInputFiles', { nodeId, files: [resolve('public/icons/icon-128.png')] });
  const image = await until(async () => (await state()).workspaces.find(ws => ws.id === workspace.id)?.stashedImages?.[0], 'saved original');
  const unconfirmed = await send('UPDATE_WORKSPACE', { workspaceId: workspace.id, patch: { todosEnabled: false } });
  assert.equal(unconfirmed.ok, false);
  assert.match(unconfirmed.error, /确认/);
  await ok('UPDATE_WORKSPACE', { workspaceId: workspace.id, confirmHideTodos: true, patch: { todosEnabled: false } });
  await browser.close(); browser = undefined;
  await launch();
  const hidden = (await state()).workspaces.find(ws => ws.id === workspace.id);
  assert.equal(hidden.todosEnabled, false);
  assert.equal(hidden.stashedImages[0].id, image.id);
  await ok('UPDATE_WORKSPACE', { workspaceId: workspace.id, patch: { todosEnabled: true, activeTab: 'todos' } });
  const original = await imageBytes(image.id);
  const model = await state();
  await ok('UPDATE_SETTINGS', { settings: { ...model.settings, theme: 'dark', deepseekApiKey: 'TEST_SECRET_EXCLUDED' } });
  const { snapshot } = await ok('CREATE_SNAPSHOT');
  await ok('DELETE_STASH_IMAGE', { workspaceId: workspace.id, imageId: image.id });
  await panel.run(() => chrome.storage.local.set({ tabspace_history_v1: { undo: [], redo: [] } }));
  await browser.close(); browser = undefined;
  await launch();
  const worker = await browser.attach(browser.worker.targetId);
  await worker.run(() => {
    globalThis.metrics = [];
    globalThis.fetch = async (url, init) => {
      if (!url.endsWith('/analytics')) throw new Error('Unexpected network');
      const body = JSON.parse(init.body);
      metrics.push(...body.batch);
      return Response.json({ ok: true, accepted: body.batch.length });
    };
  });
  await ok('CREATE_SNAPSHOT');
  const empty = (await state()).workspaces.find(ws => ws.id === workspace.id);
  assert.equal(empty.stashedImages.length, 0);
  assert.equal(empty.todosEnabled, true);
  assert.deepEqual(await imageBytes(image.id), original, 'snapshot alone retains original through GC and restart');
  console.log('PASS only a historical snapshot retains original image bytes after deletion, history clearing, restart and garbage collection');

  await panel.run(async () => {
    const { tabspace_snapshots_v1: store } = await chrome.storage.local.get('tabspace_snapshots_v1');
    store.snapshots.unshift({ id: 'corrupt', createdAt: 1, label: 'broken', reason: 'manual', data: null });
    await chrome.storage.local.set({ tabspace_snapshots_v1: store });
  });
  assert.equal((await ok('LIST_SNAPSHOTS')).corruptCount, 1);
  await ok('CREATE_SNAPSHOT');
  const raw = (await ok('EXPORT_SNAPSHOT_BACKUP')).data;
  assert.equal(raw.history.invalidSnapshots[0].id, 'corrupt');
  assert.equal(JSON.stringify(raw).includes('TEST_SECRET_EXCLUDED'), false);
  const downloadDir = join(temp, 'downloads'); await mkdir(downloadDir);
  await browser.cdp('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloadDir });
  await options.run(() => [...document.querySelectorAll('#backup button')].find(b => b.textContent.trim() === '导出 JSON').click());
  const path = await until(async () => {
    const file = (await readdir(downloadDir)).find(file => file.endsWith('.json')); return file && join(downloadDir, file);
  }, 'complete backup download');
  const backup = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(backup.stashedImageData[image.id], `data:image/png;base64,${Buffer.from(original).toString('base64')}`);
  assert.equal(backup.history.invalidSnapshots[0].id, 'corrupt');
  assert.equal(backup.current.workspaces.find(ws => ws.id === workspace.id).stashedImages.length, 0);
  console.log('PASS complete backup includes snapshot-only images, quarantined raw records and ordinary settings without API credentials');

  await worker.run(() => {
    globalThis.originalSnapshotSet = chrome.storage.local.set;
    chrome.storage.local.set = async entries => {
      if (entries.tabspace_snapshots_v1) throw new Error('SNAPSHOT_TEST_QUOTA');
      return globalThis.originalSnapshotSet.call(chrome.storage.local, entries);
    };
  });
  assert.equal((await send('CREATE_SNAPSHOT')).ok, false);
  assert.match((await state()).snapshotError, /SNAPSHOT_TEST_QUOTA/);
  await until(() => options.run(() => document.querySelector('.storage-notice')?.textContent.includes('SNAPSHOT_TEST_QUOTA')), 'durable snapshot failure warning');
  const candidate = (await ok('CREATE_WORKSPACE', { name: 'Explicit bypass' })).workspace;
  // Change a saved field so the next safety capture cannot deduplicate an unchanged point.
  await ok('UPDATE_WORKSPACE', { workspaceId: candidate.id, patch: { name: 'Changed before delete' } });
  const blocked = await send('DELETE_WORKSPACE', { workspaceId: candidate.id });
  assert.equal(blocked.snapshotBlocked, true); assert.ok((await state()).workspaces.some(ws => ws.id === candidate.id));
  assert.equal((await send('DELETE_WORKSPACE', { workspaceId: candidate.id, skipSafetySnapshot: true })).ok, true);
  assert.equal((await state()).workspaces.some(ws => ws.id === candidate.id), false);
  await worker.run(() => { chrome.storage.local.set = globalThis.originalSnapshotSet; });
  await ok('CREATE_SNAPSHOT'); assert.equal((await state()).snapshotError, undefined);
  console.log('PASS failed automatic/safety snapshots stay visible, stop mutations, allow explicit one-action bypass and clear after successful retry');

  await imageBytes(image.id, true);
  const check = await ok('CHECK_SNAPSHOT_IMAGES', { snapshotId: snapshot.id, workspaceIds: [workspace.id] });
  assert.deepEqual(check.missingImages, [image.id]);
  const before = (await state()).workspaces.length;
  const refused = await send('RESTORE_SNAPSHOT', { snapshotId: snapshot.id, workspaceIds: [workspace.id] });
  assert.equal(refused.ok, false); assert.equal((await state()).workspaces.length, before);
  const restored = await ok('RESTORE_SNAPSHOT', { snapshotId: snapshot.id, workspaceIds: [workspace.id], allowMissingImages: true, requestId: 'real-missing-image' });
  assert.equal(restored.partial, true); assert.deepEqual(restored.missingImages, [image.id]);
  assert.equal((await state()).workspaces.find(ws => ws.id === restored.workspaceIds[0]).stashedImages.length, 0);
  assert.equal((await ok('GET_SNAPSHOT', { snapshotId: snapshot.id })).snapshot.data.workspaces.find(ws => ws.id === workspace.id).stashedImages[0].id, image.id);
  console.log('PASS missing originals block recovery until explicitly accepted; partial recovery omits broken cards and keeps source metadata');

  await options.cdp('Emulation.setDeviceMetricsOverride', { width: 1300, height: 1000, deviceScaleFactor: 1, mobile: false });
  const snapshotBounds = () => options.run(() => {
    const { left, right } = document.querySelector('#snapshots').getBoundingClientRect();
    return { left, right, scrollable: document.documentElement.scrollHeight > innerHeight };
  });
  const historyVisible = expanded => options.run(open =>
    document.querySelector('.snapshot-history-toggle')?.ariaExpanded === String(open) &&
    document.querySelector('.snapshot-meta-strip')?.checkVisibility({ visibilityProperty: true }) === open &&
    document.querySelector('.snapshot-row')?.checkVisibility({ visibilityProperty: true }) === open &&
    !document.querySelector('#snapshot-history').getAnimations().length, expanded);
  const toggleHistory = () => options.run(() => document.querySelector('.snapshot-history-toggle').click());
  assert.ok(await historyVisible(false));
  assert.ok(await options.run(() => document.querySelector('.snapshot-controls')?.checkVisibility() &&
    document.querySelector('#snapshots .snapshot-error')?.checkVisibility()));
  const collapsed = await snapshotBounds();
  assert.equal(collapsed.scrollable, false);
  await toggleHistory();
  await until(() => historyVisible(true), 'show history with storage details');
  assert.deepEqual(await snapshotBounds(), { ...collapsed, scrollable: true }, 'page scrollbar must not shift the card');
  await toggleHistory();
  await until(() => historyVisible(false), 'collapse history');
  assert.deepEqual(await snapshotBounds(), collapsed);
  await toggleHistory();
  await until(() => historyVisible(true), 'reopen history');
  console.log('PASS snapshot history defaults to collapsed, keeps warnings visible and reopens');
  await options.run(() => { window.prompt = () => 'Renamed in browser'; window.confirm = () => true; });
  await until(() => options.run(() => {
    const row = document.querySelector('.snapshot-row');
    if (!row) return false;
    [...row.querySelectorAll('button')].find(b => b.textContent === '重命名').click(); return true;
  }), 'rename UI');
  await until(async () => (await ok('LIST_SNAPSHOTS')).snapshots.some(s => s.label === 'Renamed in browser'), 'durable rename');
  const renamed = (await ok('LIST_SNAPSHOTS')).snapshots.find(s => s.label === 'Renamed in browser');
  await options.run(() => {
    const row = [...document.querySelectorAll('.snapshot-row')].find(row => row.textContent.includes('Renamed in browser'));
    [...row.querySelectorAll('button')].find(b => b.textContent === '删除').click();
  });
  await until(async () => !(await ok('LIST_SNAPSHOTS')).snapshots.some(s => s.id === renamed.id), 'durable delete');
  assert.equal((await ok('LIST_SNAPSHOTS')).corruptCount, 1);
  const importBefore = (await ok('LIST_SNAPSHOTS')).snapshots.length;
  const oversized = { ...backup, history: { version: 1, snapshots: Array.from({ length: 51 }, (_, i) => ({ ...backup.history.snapshots[0], id: `external_${i}` })) } };
  const oversizedPath = join(temp, 'over-limit.json'); await writeFile(oversizedPath, JSON.stringify(oversized));
  const upload = async () => {
    const { root } = await options.cdp('DOM.getDocument');
    const { nodeId } = await options.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#backup input[type=file]' });
    await options.cdp('DOM.setFileInputFiles', { nodeId, files: [oversizedPath] });
    await until(() => options.run(() => Boolean(document.querySelector('dialog[aria-labelledby="import-points-title"][open]'))), 'over-capacity import chooser');
  };
  await upload();
  assert.equal(await options.run(() => [...document.querySelectorAll('dialog[aria-labelledby="import-points-title"] button')].find(b => b.textContent.includes('导入所选')).disabled), true);
  await options.run(() => [...document.querySelectorAll('dialog[aria-labelledby="import-points-title"] button')].find(b => b.textContent.trim() === '取消').click());
  assert.equal((await ok('LIST_SNAPSHOTS')).snapshots.length, importBefore);
  await upload();
  await options.run(() => {
    const dialog = document.querySelector('dialog[aria-labelledby="import-points-title"]');
    [...dialog.querySelectorAll('input[type=checkbox]')].slice(1).forEach(input => input.click());
  });
  await until(() => options.run(() => {
    const button = [...document.querySelectorAll('dialog[aria-labelledby="import-points-title"] button')].find(b => b.textContent.includes('导入所选'));
    if (!button || button.disabled) return false; button.click(); return true;
  }), 'explicit subset import');
  await until(async () => (await ok('LIST_SNAPSHOTS')).snapshots.length === importBefore + 1, 'only selected point added');
  console.log('PASS oversized import requires an explicit recovery-point selection; cancellation leaves all local history unchanged');
  const metrics = await worker.run(async () => [
    ...globalThis.metrics, ...((await chrome.storage.local.get('twigdesk_analytics_queue_v1')).twigdesk_analytics_queue_v1 ?? []),
  ]);
  for (const name of ['backup_exported', 'backup_imported', 'snapshot_restored']) {
    assert.equal(metrics.filter(e => e.event === name).length, 1, name);
  }
  assert.ok(metrics.find(e => e.event === 'snapshot_restored').properties.partial);
  assert.ok(metrics.some(e => e.event === 'operation_failed' && e.properties.stage === 'snapshot'));
  assert.doesNotMatch(JSON.stringify(metrics), /TEST_SECRET_EXCLUDED|Snapshot-only original|Renamed in browser|real-missing-image/);
  console.log('PASS one download, one import, safety failure and partial recovery metrics');
  const outputDir = process.env.TABSPACE_SNAPSHOT_DIR || 'outputs/snapshot-completeness';
  await mkdir(outputDir, { recursive: true });
  await options.run(() => { window.location.hash = 'snapshots'; });
  await until(() => options.run(() => document.getElementById('snapshots')?.offsetWidth > 0), 'visible snapshot settings');
  const clip = await options.run(() => { const r = document.getElementById('snapshots').getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height, scale: 1 }; });
  await writeFile(join(outputDir, 'settings.png'), Buffer.from((await options.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip })).data, 'base64'));
  console.log('PASS real settings rename/delete controls update selected snapshots while retaining quarantined records');
} finally {
  if (browser) await browser.close();
  await rm(temp, { recursive: true, force: true });
}
