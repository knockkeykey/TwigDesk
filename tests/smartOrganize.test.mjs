import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const { outputFiles } = await build({
  stdin: { contents: source + `\nglobalThis.harness = {
    get state() { return state; },
    setState(next) { state = next; initPromise = Promise.resolve(); },
    initial: createInitialState, message: handleMessage,
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});

function setup({ refuseDelete = false } = {}) {
  const removed = [];
  const ungrouped = [];
  const event = { addListener() {} };
  const api = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? event : async () => undefined });
  const chrome = { runtime: api, windows: api, alarms: api, notifications: api, sidePanel: api,
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { ...api, onCreated: event, onUpdated: event, onRemoved: event,
      onActivated: event, onMoved: event, onAttached: event, onDetached: event,
      move: async () => {},
      query: async () => Object.values(context.harness.state.tabs).filter(tab => !removed.includes(tab.tabId))
        .map(tab => ({ id: tab.tabId, windowId: tab.windowId })),
      remove: async (ids) => {
        if (refuseDelete) throw new Error('Cannot close tabs');
        removed.push(...ids);
      },
      ungroup: async (ids) => {
        if (refuseDelete) throw new Error('Cannot ungroup tabs');
        ungrouped.push(...ids);
        const tabs = context.harness.state.tabs;
        for (const id of Object.keys(tabs)) tabs[id] = { ...tabs[id] };
      },
    },
    tabGroups: { onCreated: event, onUpdated: event, onRemoved: event, onMoved: event,
      update: async () => {}, get: async () => ({}) },
  };
  const context = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(outputFiles[0].text, context);
  const state = context.harness.initial();
  state.workspaces = []; state.widgets = []; state.panelOrder = []; state.tabs = {};
  const tab = (tabId, url, ruleId, windowId = 1) => ({ tabId, windowId, workspaceId: null,
    title: `标签 ${tabId}`, url, parentTabId: null, openedExternally: true,
    autoTag: ruleId ? { label: state.settings.tagRules.find((rule) => rule.id === ruleId).name, ruleId, tone: 'soft' } : null });
  for (const t of [tab(1, 'https://github.com/a', 'rule-gitlab'),
    tab(2, 'https://figma.com/design/a', 'rule-figma'),
    tab(3, 'https://example.com/a'), tab(4, 'https://example.com/b'),
    tab(5, 'https://single.test/'), tab(6, 'https://github.com/b', 'rule-gitlab', 2)]) state.tabs[t.tabId] = t;
  context.harness.setState(state);
  return { api: context.harness, state, removed, ungrouped };
}

function setupDissolve(options) {
  const fixture = setup(options);
  const { state } = fixture;
  for (const [id, tabIds] of [['other', [1]], ['target', [3, 4]]]) {
    state.workspaces.push({ id, name: id, windowId: 1, chromeGroupId: tabIds[0], todos: [], dividers: [],
      rootOrder: tabIds.map(tabId => ({ kind: 'tab', tabId })) });
    for (const tabId of tabIds) state.tabs[tabId].workspaceId = id;
  }
  return fixture;
}

for (const closeTabs of [false, true]) {
  test(`dissolve workspace with closeTabs=${closeTabs} only affects its own tabs`, async () => {
    const { api, state, removed, ungrouped } = setupDissolve();
    const workspaceId = state.tabs[3].workspaceId;
    const result = await api.message({ type: 'DELETE_WORKSPACE', workspaceId, closeTabs });
    assert.equal(result.ok, true);
    assert.ok(!state.workspaces.some((ws) => ws.id === workspaceId));
    for (const id of [3, 4]) {
      if (closeTabs) assert.equal(state.tabs[id], undefined);
      else {
        assert.equal(state.tabs[id].workspaceId, null);
        assert.equal(state.tabs[id].parentTabId, null);
        assert.equal(state.tabs[id].windowId, 1);
      }
    }
    assert.deepEqual(removed, closeTabs ? [3, 4] : []);
    assert.deepEqual(ungrouped, closeTabs ? [] : [3, 4]);
    assert.equal(state.tabs[1].workspaceId, 'other');
    assert.equal(state.tabs[6].windowId, 2);
  });
  test(`failed dissolve with closeTabs=${closeTabs} preserves workspace and tabs`, async () => {
    const { api, state } = setupDissolve({ refuseDelete: true });
    const workspaceId = state.tabs[3].workspaceId;
    const result = await api.message({ type: 'DELETE_WORKSPACE', workspaceId, closeTabs });
    assert.equal(result.ok, false);
    assert.ok(state.workspaces.some((ws) => ws.id === workspaceId));
    assert.equal(state.tabs[3].workspaceId, workspaceId);
    assert.equal(state.tabs[4].workspaceId, workspaceId);
  });
}

test('saving rule switches updates open tabs while preserving manual labels', async () => {
  const { api, state } = setup();
  state.tabs[3].url = 'https://figma.com/design/abc';
  state.tabs[4].url = 'https://figma.com/design/manual';
  state.tabs[4].manualTag = { label: '手动标签', tone: 'deep' };
  const settings = state.settings;
  const design = settings.tagRules.find((rule) => rule.id === 'rule-figma');
  design.enabled = false;
  await api.message({ type: 'UPDATE_SETTINGS', settings });
  assert.equal(state.tabs[3].autoTag, null);
  design.enabled = true;
  await api.message({ type: 'UPDATE_SETTINGS', settings });
  assert.equal(state.tabs[3].autoTag.label, '设计稿');
  assert.equal(state.tabs[4].manualTag.label, '手动标签');
  design.enabled = false;
  await api.message({ type: 'UPDATE_SETTINGS', settings });
  assert.equal(state.tabs[3].autoTag, null);
  assert.equal(state.tabs[4].manualTag.label, '手动标签');
});

test('importing legacy settings drops disabled extras and preserves opt-ins and deletions', async () => {
  const { api, state } = setup();
  const legacy = JSON.parse(JSON.stringify(state.settings));
  legacy.tagRuleCatalogVersion = 2;
  legacy.tagRules.push({ id: 'rule-tech-docs', name: '技术文档', enabled: false, tone: 'soft', urlPattern: 'react.dev' });
  legacy.tagRules.unshift({ id: 'rule-github-pr', name: 'PR', enabled: true, tone: 'soft', urlPattern: '/pull/' });
  await api.message({ type: 'IMPORT_STATE', payload: { settings: legacy } });
  assert.deepEqual(JSON.parse(JSON.stringify(state.settings.tagRules)), legacy.tagRules.slice(0, -1));
  const current = JSON.parse(JSON.stringify(state.settings));
  current.tagRules.find((rule) => rule.id === 'rule-github-pr').enabled = false;
  current.tagRules = current.tagRules.filter((rule) => rule.id !== 'rule-figma');
  await api.message({ type: 'IMPORT_STATE', payload: { settings: current } });
  assert.deepEqual(JSON.parse(JSON.stringify(state.settings.tagRules)), current.tagRules);
});

test('applying AI sections with an unfinished tag rule keeps site labels and untagged pages', async () => {
  const { api, state } = setup();
  const workspaceId = 'ws-ai';
  state.workspaces.push({ id: workspaceId, name: '整理', windowId: 1, chromeGroupId: null, todos: [], dividers: [], rootOrder: [] });
  state.tabs[1].workspaceId = state.tabs[3].workspaceId = workspaceId;
  state.settings.tagRules.unshift({
    id: 'rule_draft', name: '新标签', tone: 'medium', enabled: true, urlPattern: '', domSelector: '', domTextPattern: '',
  });
  await api.message({ type: 'UPDATE_SETTINGS', settings: state.settings });
  const result = await api.message({ type: 'APPLY_AI_ORGANIZE_WORKSPACE', workspaceId,
    sections: [{ title: '资料', tabIds: [3] }, { title: '代码仓库', tabIds: [1] }] });
  assert.equal(result.changed, true, JSON.stringify(result));
  assert.deepEqual([state.tabs[1].autoTag?.label, state.tabs[3].autoTag], ['代码', null]);
});
