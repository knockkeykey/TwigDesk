import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `
      export { createDefaultSettings, migrateSettings } from './shared/storage';
      export { titleConfig } from './shared/tabTitles';
    `,
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});

const { createDefaultSettings, migrateSettings, titleConfig } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`
);

const NEW_SWITCH_KEYS = [
  'newWorkspaceTabFirst',
  'autoLocateOnBackgroundChild',
  'newBlankTabFollowWorkspace',
  'closeTabReturnToPrevious',
  'dragTabToNewWindow',
  'panelAutoMultiColumn',
  'tabHoverDetails',
];

test('high-priority switches default to true in createDefaultSettings', () => {
  const defaults = createDefaultSettings();
  for (const key of NEW_SWITCH_KEYS) {
    assert.equal(defaults[key], true, `${key} should default to true`);
  }
});

test('migrateSettings preserves legacy settings by defaulting missing new switches to true', () => {
  const migrated = migrateSettings({ theme: 'dark', dedupEnabled: true });
  for (const key of NEW_SWITCH_KEYS) {
    assert.equal(migrated[key], true, `${key} should default to true when absent`);
  }
  assert.equal(migrated.theme, 'dark');
  assert.equal(migrated.dedupEnabled, true);
});

test('migrateSettings preserves explicit false values for all new switches', () => {
  const saved = Object.fromEntries(NEW_SWITCH_KEYS.map((key) => [key, false]));
  const migrated = migrateSettings(saved);
  for (const key of NEW_SWITCH_KEYS) {
    assert.equal(migrated[key], false, `${key} should preserve false`);
  }
});

const AI_OVERVIEW_SWITCH_KEYS = [
  'organizeUseAi',
  'aiOrganizeVirtualFolder',
  'cleanupUseAi',
  'aiAutoNameVirtualTab',
  'aiSemanticSearch',
];

test('all 6 AI overview switches default to true and preserve explicit false', () => {
  const defaults = createDefaultSettings();
  for (const key of AI_OVERVIEW_SWITCH_KEYS) {
    assert.equal(defaults[key], true, `${key} should default to true`);
  }
  assert.equal(titleConfig().enabled, true, 'AI title simplification should default to true');
  assert.equal(titleConfig({ enabled: false }).enabled, false, 'AI title simplification should preserve false');

  const migrated = migrateSettings({ theme: 'dark' });
  for (const key of AI_OVERVIEW_SWITCH_KEYS) {
    assert.equal(migrated[key], true, `${key} should default to true when absent`);
  }

  const disabled = migrateSettings(Object.fromEntries(AI_OVERVIEW_SWITCH_KEYS.map((key) => [key, false])));
  for (const key of AI_OVERVIEW_SWITCH_KEYS) {
    assert.equal(disabled[key], false, `${key} should preserve false`);
  }
});
