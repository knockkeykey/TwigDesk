import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['src/shared/storage.ts'], bundle: true,
  write: false, platform: 'node', format: 'iife', globalName: 'storage' });

test('state writes are captured immediately and serialized so older layouts cannot overwrite newer moves', async () => {
  const writes = [], releases = [];
  const context = vm.createContext({ URL, chrome: { storage: { local: {
    set(value) { writes.push(JSON.parse(JSON.stringify(value.tabspace_state_v1)));
      return new Promise(resolve => releases.push(resolve)); },
  } } } });
  vm.runInContext(outputFiles[0].text, context);
  const state = context.storage.createInitialState();
  state.tabs = { 1: { tabId: 1, workspaceId: 'video' } };
  const first = context.storage.saveAppState(state);
  state.tabs[1].workspaceId = 'work';
  const second = context.storage.saveAppState(state);
  delete state.tabs[1];
  const third = context.storage.saveAppState(state);
  await Promise.resolve();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].tabs[1].workspaceId, 'video');
  releases.shift()(); await first; await Promise.resolve();
  assert.equal(writes.length, 2);
  assert.equal(writes[1].tabs[1].workspaceId, 'work');
  releases.shift()(); await second; await Promise.resolve();
  assert.equal(writes.length, 3);
  assert.deepEqual(writes[2].tabs, {});
  releases.shift()(); await third;
});

test('a failed save does not block the next valid state from being written', async () => {
  let count = 0;
  const context = vm.createContext({ URL, chrome: { storage: { local: {
    async set() { if (++count === 1) throw new Error('quota'); },
  } } } });
  vm.runInContext(outputFiles[0].text, context);
  const state = context.storage.createInitialState();
  await assert.rejects(context.storage.saveAppState(state), /quota/);
  await context.storage.saveAppState(state);
  assert.equal(count, 2);
});


test('old panel layouts keep ungrouped last; empty ungrouped retains a saved middle position', async () => {
  const saved = { workspaces: [{ id: 'a' }, { id: 'b' }], widgets: [], tabs: {},
    panelOrder: [{ kind: 'workspace', id: 'a' }, { kind: 'workspace', id: 'b' }] };
  const context = vm.createContext({ URL, chrome: { storage: { local: {
    get: async () => ({ tabspace_state_v1: saved }),
    set: async value => Object.assign(saved, value.tabspace_state_v1),
  } } } });
  vm.runInContext(outputFiles[0].text, context);
  const copy = value => JSON.parse(JSON.stringify(value));
  const migrated = await context.storage.loadAppState();
  const ungrouped = { kind: 'ungrouped', id: 'ungrouped' };
  assert.deepEqual(copy(migrated.panelOrder), [...saved.panelOrder, ungrouped]);
  migrated.panelOrder = [saved.panelOrder[0], ungrouped, saved.panelOrder[1], ungrouped,
    { kind: 'workspace', id: 'deleted' }, { kind: 'ungrouped', id: 'invalid' }];
  await context.storage.saveAppState(migrated);
  const reloaded = await context.storage.loadAppState();
  assert.deepEqual(copy(reloaded.panelOrder), [
    { kind: 'workspace', id: 'a' }, ungrouped, { kind: 'workspace', id: 'b' },
  ]);
});

test('retired position-lock metadata is removed when loading saved tabs', async () => {
  const saved = {
    workspaces: [{ id: 'w', todos: [], dividers: [], rootOrder: [], recoveryTabs: [{ tabId: -1, positionPinned: true }] }],
    tabs: { 1: { tabId: 1, positionPinned: true } },
    ungroupedRecoveryTabs: [{ tabId: -2, positionPinned: true }],
  };
  const context = vm.createContext({ URL, chrome: { storage: { local: {
    get: async () => ({ tabspace_state_v1: saved }),
  } } } });
  vm.runInContext(outputFiles[0].text, context);
  const state = await context.storage.loadAppState();
  assert.equal('positionPinned' in state.tabs[1], false);
  assert.equal('positionPinned' in state.workspaces[0].recoveryTabs[0], false);
  assert.equal('positionPinned' in state.ungroupedRecoveryTabs[0], false);
});

test('toolbar migration preserves explicit empty layouts and filters stale or duplicate actions', () => {
  const context = vm.createContext({ URL });
  vm.runInContext(outputFiles[0].text, context);
  const layout = toolbarOrder => [...context.storage.migrateSettings({ toolbarOrder }).toolbarOrder];
  const defaults = ['undo', 'redo', 'collapse', 'playing', 'locate', 'recent', 'add'];
  assert.deepEqual(layout(undefined), defaults);
  assert.deepEqual(layout('invalid'), defaults);
  assert.deepEqual(layout([]), []);
  assert.deepEqual(layout(['add', 'settings', 'unknown', 'undo', 'add', null]), ['add', 'undo']);
});

test('toolbar search width preserves endpoints and normalizes malformed backups', () => {
  const context = vm.createContext({ URL });
  vm.runInContext(outputFiles[0].text, context);
  const width = toolbarSearchWidth => context.storage.migrateSettings({ toolbarSearchWidth }).toolbarSearchWidth;
  assert.equal(context.storage.createDefaultSettings().toolbarSearchWidth, 100);
  for (const value of [undefined, null, '42', NaN, Infinity, 105]) assert.equal(width(value), 100);
  for (const value of [0, 42, 100]) assert.equal(width(value), value);
  assert.equal(width(-1), 0);
  for (const index of [undefined, -1, 1.25, '3', 2]) {
    assert.equal(context.storage.migrateSettings({ toolbarSearchIndex: index }).toolbarSearchIndex, index === 2 ? 2 : 0);
  }
  for (const value of [undefined, null, 'true', 1, false, true]) {
    const settings = context.storage.migrateSettings({ toolbarSearchHidden: value, toolbarSearchWidth: 42 });
    assert.equal(settings.toolbarSearchHidden, value === true);
    assert.equal(settings.toolbarSearchWidth, 42);
  }
});

test('visit trail and origin rail default on and preserve independent preferences', () => {
  const context = vm.createContext({ URL });
  vm.runInContext(outputFiles[0].text, context);
  const { createDefaultSettings, migrateSettings } = context.storage;
  for (const settings of [createDefaultSettings(), migrateSettings({})]) {
    assert.equal(settings.recentVisitRipples, true);
    assert.equal(settings.originRailEnabled, true);
  }
  const upgraded = migrateSettings({ recentVisitRipples: false, originRailOpacity: 57 });
  assert.equal(upgraded.recentVisitRipples, false);
  assert.equal(upgraded.originRailEnabled, true);
  assert.equal(upgraded.originRailOpacity, 57);
  assert.equal(migrateSettings({ originRailEnabled: false }).originRailEnabled, false);
});

test('child and sibling placement default on and can be disabled independently across upgrades', () => {
  const context = vm.createContext({ URL });
  vm.runInContext(outputFiles[0].text, context);
  const { createDefaultSettings, migrateSettings } = context.storage;
  assert.equal(createDefaultSettings().newChildFirst, true);
  assert.equal(migrateSettings({}).newChildFirst, true);
  assert.equal(migrateSettings({ newChildFirst: false }).newChildFirst, false);
  assert.equal(createDefaultSettings().newSiblingAfterCurrent, true);
  assert.equal(migrateSettings({ newChildFirst: false }).newSiblingAfterCurrent, true);
  const saved = migrateSettings({ newSiblingAfterCurrent: false });
  assert.equal(saved.newSiblingAfterCurrent, false);
  assert.equal(saved.newChildFirst, true);
});

test('workspace expansion settings default to three and only accept positive integers', () => {
  const context = vm.createContext({ URL });
  vm.runInContext(outputFiles[0].text, context);
  const { createDefaultSettings, migrateSettings } = context.storage;
  assert.equal(createDefaultSettings().maxExpandedWorkspaces, 3);
  assert.equal(createDefaultSettings().maxExpandedTrees, 3);
  assert.equal(migrateSettings({}).limitExpandedWorkspaces, true);
  assert.equal(migrateSettings({}).limitExpandedTrees, true);
  for (const value of [null, -1, 0, 1.5, '2', Infinity, NaN]) {
    assert.equal(migrateSettings({ maxExpandedWorkspaces: value }).maxExpandedWorkspaces, 3);
    assert.equal(migrateSettings({ maxExpandedTrees: value }).maxExpandedTrees, 3);
  }
  const saved = migrateSettings({ limitExpandedWorkspaces: false, maxExpandedWorkspaces: 12,
    limitExpandedTrees: false, maxExpandedTrees: 12 });
  assert.equal(saved.limitExpandedWorkspaces, false);
  assert.equal(saved.maxExpandedWorkspaces, 12);
  assert.equal(saved.limitExpandedTrees, false);
  assert.equal(saved.maxExpandedTrees, 12);
});

test('AI feature switches default to true, preserve explicit false, and sanitize malformed values', () => {
  const context = vm.createContext({ URL });
  vm.runInContext(outputFiles[0].text, context);
  const { createDefaultSettings, migrateSettings } = context.storage;
  const aiSwitchKeys = [
    'organizeUseAi',
    'aiOrganizeVirtualFolder',
    'cleanupUseAi',
    'aiAutoNameVirtualTab',
    'aiSemanticSearch',
  ];
  const defaults = createDefaultSettings();
  for (const key of aiSwitchKeys) {
    assert.equal(defaults[key], true);
  }
  for (const value of [undefined, 'true', 1, {}]) {
    const settings = migrateSettings({
      cleanupUseAi: value,
      organizeUseAi: value,
      aiAutoNameVirtualTab: value,
      aiOrganizeVirtualFolder: value,
      aiSemanticSearch: value,
      deepseekApiKey: 1,
    });
    for (const key of aiSwitchKeys) {
      assert.equal(settings[key], true);
    }
    assert.equal(settings.deepseekApiKey, '');
  }
  const disabled = migrateSettings(Object.fromEntries(aiSwitchKeys.map((key) => [key, false])));
  for (const key of aiSwitchKeys) {
    assert.equal(disabled[key], false);
  }
  const saved = migrateSettings({ cleanupUseAi: false, aiReading: 'standard', aiExcludedSites: 'private.test' });
  assert.equal(saved.cleanupUseAi, false);
  assert.equal(saved.organizeUseAi, true);
  assert.equal(saved.aiAutoNameVirtualTab, true);
  assert.equal(saved.aiOrganizeVirtualFolder, true);
  assert.equal(saved.aiSemanticSearch, true);
  assert.equal(saved.aiReading, 'standard');
  assert.equal(saved.aiExcludedSites, 'private.test');
});
