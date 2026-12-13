import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';
import { build } from 'esbuild';
const { outputFiles } = await build({ stdin: { contents: `
export * from './src/shared/snapshotBackup';
export { createInitialState } from './src/shared/storage';
export { snapshotData } from './src/shared/snapshots';`, resolveDir: process.cwd(), loader: 'ts' },
 bundle: true, write: false, platform: 'node', format: 'iife', globalName: 'api' });
const ctx = vm.createContext({ crypto: webcrypto, TextEncoder }); vm.runInContext(outputFiles[0].text, ctx);
const api = ctx.api, copy = value => JSON.parse(JSON.stringify(value));

test('full backup normalization isolates invalid history, redacts credentials and identifies repeated current data', async () => {
  const state = api.createInitialState(); state.settings.deepseekApiKey = 'secret';
  const data = api.snapshotData(state);
  const raw = { format: 'tabspace-full-backup', version: 1, exportedAt: 123, current: data,
    history: { version: 1, snapshots: [{ id: 'original', createdAt: 1, label: '旧快照', reason: 'manual', data: { ...data, settings: { ...data.settings, deepseekApiKey: 'old-secret' } } }, { id: 'broken', data: null }] } };
  const first = await api.normalizeSnapshotBackup(raw), again = await api.normalizeSnapshotBackup({ ...raw, exportedAt: 234 });
  assert.equal(first.snapshots.length, 2); assert.equal(first.invalid.length, 1);
  assert.equal(first.snapshots[0].importKey, again.snapshots[0].importKey);
  assert.equal(first.snapshots[1].importKey, 'original');
  assert.equal(JSON.stringify(first).includes('secret'), false);
  assert.equal(raw.history.snapshots[0].data.settings.deepseekApiKey, 'old-secret');
});

test('legacy backups become recovery points, preserve live links, and exclude credentials', async () => {
  const legacy = copy(api.createInitialState()); legacy.settings.deepseekApiKey = 'legacy-secret';
  legacy.tabs = { 1: { tabId: 1, workspaceId: null, order: 0, parentTabId: null, url: 'https://example.test/', active: true } };
  const result = await api.normalizeSnapshotBackup(legacy);
  assert.equal(result.snapshots.length, 1); assert.equal(result.snapshots[0].data.tabs[1].url, legacy.tabs[1].url);
  assert.equal(result.snapshots[0].data.tabs[1].active, false);
  assert.equal(JSON.stringify(result).includes('legacy-secret'), false);
  await assert.rejects(api.normalizeSnapshotBackup({ format: 'tabspace-full-backup', version: 2 }), /不支持/);
});

test('an unreadable history root is kept as quarantined raw data for re-export', async () => {
  const raw = { format: 'tabspace-full-backup', version: 1, exportedAt: 1,
    current: api.snapshotData(api.createInitialState()), history: { version: 99, snapshots: 'bad', untouched: [1, 2] } };
  const normalized = await api.normalizeSnapshotBackup(raw);
  assert.deepEqual(copy(normalized.invalid), [raw.history]);
});


test('different legacy files have different identities while re-importing the same content deduplicates', async () => {
  const a = copy(api.createInitialState()), b = copy(a); b.settings.theme = 'dark';
  const first = await api.normalizeSnapshotBackup(a), second = await api.normalizeSnapshotBackup(b), repeated = await api.normalizeSnapshotBackup(a);
  assert.notEqual(first.snapshots[0].importKey, second.snapshots[0].importKey);
  assert.equal(first.snapshots[0].importKey, repeated.snapshots[0].importKey);
});
