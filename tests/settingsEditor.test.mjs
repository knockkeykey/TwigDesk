import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './options/settingsEditor'; export { createDefaultSettings } from './shared/storage';",
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)), loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { SettingsEditor, createDefaultSettings } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

function setup(write) {
  const initial = createDefaultSettings();
  const published = [];
  const notices = [];
  const writes = [];
  const editor = new SettingsEditor(initial, async (settings) => {
    await write?.(settings);
    writes.push(structuredClone(settings));
  }, (settings) => published.push(structuredClone(settings)), (message) => notices.push(message));
  return { editor, initial, writes, published, notices };
}

test('edits publish immediately and notify only after the write succeeds', async () => {
  const { editor, initial, writes, published, notices } = setup();
  const next = structuredClone(initial);
  next.theme = 'dark';
  next.dedupEnabled = true;
  next.tagRules.find((rule) => rule.id === 'rule-figma').enabled = false;
  next.tagRules.reverse();
  next.smartGroupRules = [];
  editor.update(next);
  assert.deepEqual(published.at(-1), next);
  assert.deepEqual(notices, []);
  await editor.flush();
  assert.deepEqual(writes, [next]);
  assert.deepEqual(notices, ['设置已保存']);
});

test('rapid edits stay ordered and notify only for the latest saved settings', async () => {
  let release;
  const blocked = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const { editor, writes, notices } = setup(async () => { if (++calls === 1) await blocked; });
  editor.update({ ...editor.current, theme: 'dark' });
  editor.update({ ...editor.current, dedupEnabled: true });
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.deepEqual(notices, []);
  release();
  await editor.flush();
  assert.deepEqual(writes.map((settings) => [settings.theme, settings.dedupEnabled]), [['dark', false], ['dark', true]]);
  assert.deepEqual(notices, ['设置已保存']);
});

test('unchanged settings do not write or notify', async () => {
  const { editor, initial, writes, published, notices } = setup();
  editor.update(structuredClone(initial));
  await editor.flush();
  assert.deepEqual(writes, []);
  assert.deepEqual(published, []);
  assert.deepEqual(notices, []);
});

test('callers cannot mutate pending settings', async () => {
  const { editor, initial, writes } = setup();
  const next = { ...initial, theme: 'dark' };
  editor.update(next);
  next.theme = 'light';
  assert.equal(editor.current.theme, 'dark');
  await editor.flush();
  assert.equal(writes[0].theme, 'dark');
});

test('failed writes restore the last confirmed snapshot without poisoning future edits', async () => {
  let fail = false;
  const { editor, writes, notices } = setup(async () => { if (fail) throw new Error('offline'); });
  editor.update({ ...editor.current, theme: 'dark' });
  await editor.flush();
  fail = true;
  editor.update({ ...editor.current, dedupEnabled: true });
  editor.update({ ...editor.current, todoReminderLeadMinutes: 30 });
  await editor.flush();
  assert.deepEqual(editor.current, writes.at(-1));
  assert.equal(notices.length, 2);
  assert.match(notices.at(-1), /未能生效/);
  fail = false;
  editor.update({ ...editor.current, theme: 'light' });
  await editor.flush();
  assert.equal(writes.at(-1).theme, 'light');
});

test('a later successful full snapshot recovers an earlier failed write', async () => {
  let calls = 0;
  const { editor, writes } = setup(async () => { if (++calls === 1) throw new Error('transient'); });
  editor.update({ ...editor.current, theme: 'dark' });
  editor.update({ ...editor.current, dedupEnabled: true });
  await editor.flush();
  assert.equal(editor.current.theme, 'dark');
  assert.equal(editor.current.dedupEnabled, true);
  assert.deepEqual(writes.at(-1), editor.current);
});

test('restored settings become the new rollback point without a save notification', async () => {
  const { editor, notices } = setup(async () => { throw new Error('offline'); });
  const restored = { ...editor.current, theme: 'light' };
  editor.replace(restored);
  assert.deepEqual(editor.current, restored);
  assert.deepEqual(notices, []);
  editor.update({ ...editor.current, theme: 'dark' });
  await editor.flush();
  assert.deepEqual(editor.current, restored);
  assert.match(notices[0], /未能生效/);
});

test('a stale settings page only changes the AI master switch on explicit edits', async () => {
  const writes = [];
  const editor = new SettingsEditor(createDefaultSettings(),
    async (settings, _, preserve) => { writes.push([settings.aiEnabled, preserve]); }, () => {}, () => {});
  editor.syncAiSettings({ ...editor.current, aiEnabled: false, deepseekApiKey: 'fixture', cleanupUseAi: false });
  assert.equal(editor.current.deepseekApiKey, 'fixture');
  assert.equal(editor.current.cleanupUseAi, false);
  editor.update({ ...editor.current, theme: 'dark' });
  await editor.flush();
  editor.update({ ...editor.current, aiEnabled: true });
  await editor.flush();
  assert.deepEqual(writes, [[false, true], [true, false]]);
});
