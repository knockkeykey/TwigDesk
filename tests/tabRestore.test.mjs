import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const source = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const { outputFiles } = await build({
  stdin: { contents: source + `\nglobalThis.harness = {
    initial: createInitialState, initialize: ensureInitialized, message: handleMessage, sync: syncWithBrowser,
    get state() { return state; }, rows: buildWorkspaceRootRows,
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});
const copy = value => JSON.parse(JSON.stringify(value));
function setup({ saved, tabs = [], groups = [], windows = [{ id: 10, type: 'normal' }], session = {},
  stored = {}, eventTiming = 'before' } = {}) {
  const listeners = {};
  const event = name => ({ addListener(fn) { listeners[name] = fn; } });
  const inert = new Proxy({}, { get: (_, name) => String(name).startsWith('on')
    ? event(String(name)) : async () => {} });
  const browser = { tabs, groups, windows };
  const storage = { ...stored, tabspace_state_v1: saved };
  const timers = new Map();
  let timerId = 0;
  let nextTabId = Math.max(99, ...tabs.map(tab => tab.id)) + 1;
  let nextGroupId = 200;
  const createdTabs = [];
  const lateEvents = [];
  const alarms = new Map();
  const chrome = {
    runtime: { ...inert, id: 'test-extension', onMessage: event('onMessage'),
      onInstalled: event('onInstalled'), onStartup: event('onStartup'), sendMessage: async () => {} },
    sidePanel: inert, alarms: { onAlarm: event('onAlarm'),
      get: async name => alarms.get(name), create: async (name, info) => alarms.set(name, copy(info)),
      clear: async name => alarms.delete(name) }, notifications: inert,
    storage: {
      local: { get: async key => {
        if (key === 'tabspace_state_v1' && browser.failStateRead) throw new Error('read refused');
        return copy(storage);
      }, set: async values => {
        if (values.tabspace_state_v1 && browser.failStateSave) throw new Error('QUOTA_BYTES');
        if (values.tabspace_state_v1 && browser.waitForStateSave) await browser.waitForStateSave;
        Object.assign(storage, copy(values));
      }, remove: async keys => {
        for (const key of [keys].flat()) delete storage[key];
      } },
      session: { get: async () => copy(session), set: async values => Object.assign(session, copy(values)) },
    },
    tabs: { ...inert, sendMessage: async () => undefined, ...Object.fromEntries(['Created', 'Updated', 'Removed', 'Activated', 'Moved', 'Attached', 'Replaced']
      .map(name => [`on${name}`, event(`tab${name}`)])), query: async filter => {
        if (filter.groupId !== undefined && browser.waitForGroupMembers) await browser.waitForGroupMembers;
        return copy(browser.tabs);
      },
      get: async id => {
        const tab = browser.tabs.find(tab => tab.id === id);
        if (!tab) throw new Error('closed');
        return copy(tab);
      },
      remove: async ids => {
        for (const id of [ids].flat()) {
          if (browser.refuseClose?.includes(id)) throw new Error('close refused');
          browser.tabs = browser.tabs.filter(tab => tab.id !== id);
          await listeners.tabRemoved(id, { windowId: 10, isWindowClosing: false });
        }
      },
      create: async props => {
        if (browser.beforeCreate) await browser.beforeCreate();
        if (browser.failCreateAt === createdTabs.length) throw new Error('creation refused');
        const tab = { id: nextTabId++, windowId: props.windowId, index: browser.tabs.length,
          groupId: -1, url: props.url, active: false };
        if (browser.loadingNewTab && props.url === 'chrome://newtab/') tab.status = 'loading';
        browser.tabs.push(tab); createdTabs.push(copy(tab));
        if (eventTiming === 'before') await listeners.tabCreated(copy(tab));
        else lateEvents.push(() => listeners.tabCreated(copy(tab)));
        return copy(tab);
      },
      move: async (ids, { windowId }) => {
        const moved = [];
        for (const id of [ids].flat()) {
          if (browser.refuseMove?.includes(id)) throw new Error('move refused');
          const tab = browser.tabs.find(tab => tab.id === id);
          if (!tab) throw new Error('closed');
          if (windowId !== undefined && tab.windowId !== windowId) {
            tab.windowId = windowId;
            tab.groupId = -1;
            await listeners.tabAttached(id, { newWindowId: windowId });
          }
          moved.push(copy(tab));
        }
        return Array.isArray(ids) ? moved : moved[0];
      },
      ungroup: async ids => {
        for (const tab of browser.tabs) if ([ids].flat().includes(tab.id)) tab.groupId = -1;
      },
      group: async ({ tabIds, groupId, createProperties }) => {
        if (browser.failGroup) throw new Error('group refused');
        const id = groupId ?? nextGroupId++;
        if (!browser.groups.some(g => g.id === id)) {
          const group = { id, windowId: createProperties.windowId, title: '', color: 'grey' };
          browser.groups.push(group); await listeners.groupCreated(copy(group));
        }
        for (const tab of browser.tabs) if (tabIds.includes(tab.id)) tab.groupId = id;
        return id;
      },
    },
    tabGroups: { ...inert, ...Object.fromEntries(['Created', 'Updated', 'Removed']
      .map(name => [`on${name}`, event(`group${name}`)])), query: async () => copy(browser.groups),
      get: async id => { const group = browser.groups.find(g => g.id === id); if (!group) throw new Error('no group'); return copy(group); },
      update: async (id, patch) => { const group = browser.groups.find(g => g.id === id); Object.assign(group, patch); await listeners.groupUpdated(copy(group)); },
    },
    windows: { ...inert, ...Object.fromEntries(['Created', 'Removed', 'FocusChanged']
      .map(name => [`on${name}`, event(`window${name}`)])), getAll: async () => copy(browser.windows) },
  };
  const context = vm.createContext({ chrome, console, URL,
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => timers.delete(id) });
  vm.runInContext(outputFiles[0].text, context);
  return { h: context.harness, browser, storage, session, listeners, createdTabs, alarms,
    lateEvents: async () => { for (const event of lateEvents.splice(0)) await event(); },
    flush: async () => { const pending = [...timers.values()]; timers.clear(); for (const fn of pending) await fn(); } };
}
function fixture() {
  const state = setup().h.initial();
  const tab = (tabId, url, order, parentTabId = null) => ({ tabId, url, order, parentTabId,
    windowId: 1, workspaceId: 'ws', title: url, collapsed: true, manualTag: { label: `tag${tabId}`, tone: 'soft' } });
  state.tabs = { 1: tab(1, 'https://a.test/', 0), 2: tab(2, 'https://b.test/', 2),
    3: tab(3, 'https://child.test/', 1, 1) };
  state.workspaces = [{ id: 'ws', name: '分类', color: 'red', windowId: 1, chromeGroupId: 7,
    todos: [], dividers: [{ id: 'line', label: '第二类' }], createdAt: 1,
    rootOrder: [{ kind: 'tab', tabId: 1 }, { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: 2 }] }];
  return state;
}
const live = (id, url, index, groupId = 70, windowId = 10) => ({ id, url, index, groupId, windowId });
const group = { id: 70, title: '分类', color: 'red', windowId: 10 };

test('a same-name browser group with unrelated pages never claims or merges a saved workspace', async () => {
  const env = setup({ saved: fixture(), groups: [group], tabs: [live(11, 'https://unrelated.test/', 0)] });
  await env.h.initialize();
  const original = env.h.state.workspaces.find(ws => ws.id === 'ws');
  assert.equal(original.chromeGroupId, null);
  assert.notEqual(env.h.state.tabs[11].workspaceId, 'ws');
  await env.h.sync();
  assert.equal(env.h.state.workspaces.length, 2, 'ordinary sync never merges same-name workspaces');
  assert.equal(original.recoveryTabs.length, 3);
});

test('same-session sync never resurrects a closed tab as a pending recovery record', async () => {
  const saved = fixture();
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [live(1, saved.tabs[1].url, 0, 7, 1)] });
  await env.h.initialize();
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
  await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(env.createdTabs.length, 0);
});

test('same-session restore maps newly assigned IDs of discarded tabs back into the existing group layout', async () => {
  const saved = fixture();
  saved.tabs[3].createdFrom = { tabId: 1, title: 'Source' };
  saved.tabs[4] = { ...saved.tabs[2], tabId: 4, order: 3, parentTabId: 2, manualTag: { label: 'Duplicate', tone: 'soft' } };
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [1, 3, 2, 4].map((id, index) => ({ ...live(10 + id, saved.tabs[id].url, index, 7, 1), discarded: true })) });
  await env.h.initialize();
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
  assert.equal(env.h.state.tabs[13].parentTabId, 11);
  assert.equal(env.h.state.tabs[13].createdFrom.tabId, 11);
  assert.equal(env.h.state.tabs[14].parentTabId, 12);
  assert.equal(env.h.state.tabs[14].manualTag.label, 'Duplicate');
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
  assert.equal(env.createdTabs.length, 0);
  const next = setup({ saved: env.storage.tabspace_state_v1, session: env.session,
    tabs: env.browser.tabs, groups: env.browser.groups, windows: env.browser.windows });
  await next.h.initialize();
  assert.deepEqual(rows(next.h), [11, 'line', 12]);
});

for (const timing of ['awake', 'wake', 'update-first', 'batch', 'replace-only']) {
  test(`discard replacement keeps one saved slot and never auto-opens a copy (${timing})`, async () => {
    const saved = fixture();
    saved.tabs[3].createdFrom = { tabId: 1, title: 'source' };
    // A deliberate same-URL copy must survive, with its own identity.
    saved.tabs[2].url = saved.tabs[1].url;
    const tabs = [1, 3, 2].map((id, index) => live(id, saved.tabs[id].url, index, 7, 1));
    const env = setup({ saved, session: { tabspace_layout_session: true,
      tabspace_recent_tabs_v2: { mru: { 1: [1, 2] } }, tabspace_close_focus_v1: { mru: { 1: [1, 2] }, active: {} } },
      windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }], tabs });
    if (timing !== 'wake') await env.h.initialize();
    const replace = async oldId => {
      const tab = tabs.find(t => t.id === oldId);
      tab.id += 10;
      tab.discarded = true;
      const update = () => env.listeners.tabUpdated(tab.id, { discarded: true }, copy(tab));
      if (timing === 'update-first') await update();
      const replaced = env.listeners.tabReplaced(tab.id, oldId);
      if (timing !== 'update-first' && timing !== 'replace-only') await update();
      await replaced;
    };
    await Promise.all((timing === 'batch' ? [1, 3] : [1]).map(replace));
    await env.flush();
    assert.deepEqual(env.session.tabspace_recent_tabs_v2.mru[1], [11, 2]);
    assert.deepEqual(env.session.tabspace_close_focus_v1.mru[1], [11, 2]);
    const childId = timing === 'batch' ? 13 : 3;
    for (const state of [env.h.state, env.storage.tabspace_state_v1]) {
      assert.deepEqual(Object.keys(state.tabs).map(Number), [2, childId, 11].sort((a, b) => a - b));
      assert.equal(state.tabs[11].discarded, true);
      assert.equal(state.tabs[11].manualTag.label, 'tag1');
      assert.equal(state.tabs[2].manualTag.label, 'tag2');
      assert.equal(state.tabs[childId].parentTabId, 11);
      assert.equal(state.tabs[childId].createdFrom.tabId, 11);
    }
    assert.deepEqual(rows(env.h), [11, 'line', 2]);
    const next = setup({ saved: copy(env.storage.tabspace_state_v1), ...env.browser });
    await next.h.initialize();
    await next.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
    assert.equal(next.createdTabs.length, 0);
    assert.deepEqual(rows(next.h), [11, 'line', 2]);
  });
}

test('ordinary same-session closes and revisits do not transfer a workspace layout to new tabs', async () => {
  const saved = fixture();
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [1, 3, 2].map((id, index) => ({ ...live(10 + id, saved.tabs[id].url, index, 7, 1), discarded: id === 1 })) });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[13].parentTabId, null);
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
  assert.equal(env.createdTabs.length, 0);
});
const rows = h => copy(h.rows(Object.values(h.state.tabs).filter(tab => tab.workspaceId === h.state.workspaces[0].id), h.state.workspaces[0].dividers,
  h.state.workspaces[0].rootOrder).map(row => row.kind === 'tab' ? row.item.node.tabId : row.divider.id));

const visibleTabs = h => {
  const ws = h.state.workspaces[0];
  const flatten = item => [item.node.tabId, ...item.children.flatMap(flatten)];
  return copy(h.rows(Object.values(h.state.tabs).filter(tab => tab.workspaceId === ws.id),
    ws.dividers, ws.rootOrder).flatMap(row => row.kind === 'tab' ? flatten(row.item) : []));
};

for (const sameSession of [true, false]) {
  test(`initialization preserves sibling order when browser positions differ (same session=${sameSession})`, async () => {
    const saved = fixture();
    saved.tabs[2].parentTabId = 1;
    saved.tabs[2].order = 0.001;
    saved.tabs[3].order = 0.002;
    const ids = sameSession ? [1, 2, 3] : [11, 12, 13];
    const [parent, first, last] = ids;
    const windowId = sameSession ? 1 : 10;
    const groupId = sameSession ? 7 : 70;
    const env = setup({ saved, windows: [{ id: windowId, type: 'normal' }],
      groups: [{ ...group, id: groupId, windowId }],
      session: sameSession ? { tabspace_layout_session: true } : {},
      tabs: [live(parent, saved.tabs[1].url, 0, groupId, windowId),
        live(last, saved.tabs[3].url, 1, groupId, windowId), live(first, saved.tabs[2].url, 2, groupId, windowId)] });
    await env.h.initialize();
    assert.deepEqual(visibleTabs(env.h), ids);
    assert.equal(env.h.state.tabs[first].order, 0.001);
    assert.equal(env.storage.tabspace_state_v1.tabs[last].order, 0.002);

    await env.h.sync();
    await env.h.sync(true);
    for (const tab of env.browser.tabs) tab.active = tab.id === last;
    await env.listeners.tabActivated({ tabId: last, windowId });
    await env.listeners.tabUpdated(last, { title: 'loaded', status: 'complete' },
      { ...env.browser.tabs[1], title: 'loaded', status: 'complete' });
    assert.deepEqual(visibleTabs(env.h), ids);

    // Explicit browser moves still change the tree, and survive a later sync.
    await env.listeners.tabMoved(last, { toIndex: 0 });
    await env.h.sync();
    assert.deepEqual(visibleTabs(env.h), [parent, last, first]);
  });
}

test('recovering a missing sibling keeps its saved slot instead of its new browser index', async () => {
  const saved = fixture();
  saved.tabs[2].parentTabId = 1;
  saved.tabs[2].order = 20;
  saved.tabs[3].order = 10;
  const env = setup({ saved, groups: [group], tabs: [
    live(11, saved.tabs[1].url, 0), live(13, saved.tabs[3].url, 1)] });
  await env.h.initialize();
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' })).ok, true);
  assert.deepEqual(visibleTabs(env.h), [11, 13, 100]);
  assert.equal(env.h.state.tabs[100].order, 20);
  await env.h.sync();
  assert.deepEqual(visibleTabs(env.h), [11, 13, 100]);
});

test('new tabs and invalid saved positions use the browser index', async () => {
  const saved = fixture();
  saved.tabs[3].order = -1;
  const env = setup({ saved, groups: [group], tabs: [
    live(11, saved.tabs[1].url, 0), live(13, saved.tabs[3].url, 1),
    live(14, 'https://new.test/', 2)] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[13].order, 1);
  assert.equal(env.h.state.tabs[14].order, 2);
});

test('restart remaps dividers, hierarchy and manual tags to new browser IDs', async () => {
  const { h, storage } = setup({ saved: fixture(), groups: [group], tabs: [
    live(11, 'https://a.test/', 0), live(13, 'https://child.test/', 1), live(12, 'https://b.test/', 2)] });
  await h.initialize();
  assert.deepEqual(rows(h), [11, 'line', 12]);
  assert.equal(h.state.tabs[13].parentTabId, 11);
  assert.equal(h.state.tabs[12].manualTag.label, 'tag2');
  assert.equal(h.state.workspaces[0].recoveryTabs, undefined);
  assert.equal(storage.tabspace_state_v1.workspaces[0].dividers[0].label, '第二类');
});

test('reused/swapped IDs do not overwrite another category slot', async () => {
  const { h } = setup({ saved: fixture(), groups: [group], tabs: [
    live(2, 'https://a.test/', 0), live(1, 'https://b.test/', 1)] });
  await h.initialize();
  assert.deepEqual(rows(h), [2, 'line', 1]);
  assert.equal(h.state.tabs[2].manualTag.label, 'tag1');
  assert.equal(h.state.tabs[1].manualTag.label, 'tag2');
});

test('duplicate URLs match one-to-one by browser order, preserving divider membership', async () => {
  const saved = fixture(); delete saved.tabs[3]; saved.tabs[2].url = saved.tabs[1].url;
  const { h } = setup({ saved, groups: [group], tabs: [
    live(11, 'https://a.test/', 0), live(12, 'https://a.test/', 1)] });
  await h.initialize();
  assert.deepEqual(rows(h), [11, 'line', 12]);
  assert.equal(h.state.tabs[12].manualTag.label, 'tag2');
});

test('last-window shutdown persists recovery metadata and restart loads it from storage', async () => {
  const saved = fixture();
  const first = setup({ saved, windows: [{ id: 1, type: 'normal' }],
    groups: [{ ...group, id: 7, windowId: 1 }], tabs: Object.values(saved.tabs)
      .map(tab => live(tab.tabId, tab.url, tab.order, 7, 1)) });
  await first.h.initialize();
  for (const id of [1, 2, 3]) await first.listeners.tabRemoved(id, { windowId: 1, isWindowClosing: true });
  // Delayed window events must not let a cleanup timeout erase the snapshots.
  await first.flush();
  first.browser.tabs = []; first.browser.groups = []; first.browser.windows = [];
  await first.listeners.windowRemoved(1);
  assert.equal(Object.keys(first.h.state.tabs).length, 0);
  assert.equal(first.storage.tabspace_state_v1.workspaces[0].recoveryTabs.length, 3);
  const second = setup({ saved: first.storage.tabspace_state_v1, groups: [group], tabs: [
    live(11, 'https://a.test/', 0), live(12, 'https://b.test/', 2), live(13, 'https://child.test/', 1)] });
  await second.h.initialize();
  assert.deepEqual(rows(second.h), [11, 'line', 12]);
  assert.equal(second.h.state.tabs[13].parentTabId, 11);
});

test('tabs restored after startup, including a late parent and loading URL, recover their slots', async () => {
  const env = setup({ saved: fixture(), tabs: [], groups: [] });
  await env.h.initialize();
  env.browser.groups = [group];
  await env.listeners.groupCreated(group);
  const child = live(13, 'https://child.test/', 1);
  env.browser.tabs.push(child);
  await env.listeners.tabCreated(child);
  const parent = live(11, 'https://a.test/', 0);
  const second = live(12, 'https://b.test/', 2);
  env.browser.tabs.push(parent, { ...second, url: '' });
  await env.listeners.tabCreated(parent);
  await env.listeners.tabCreated({ ...second, url: '' });
  env.browser.tabs[2] = second;
  await env.listeners.tabUpdated(12, { url: second.url }, second);
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
  assert.equal(env.h.state.tabs[13].parentTabId, 11);
  assert.equal(env.h.state.tabs[12].manualTag.label, 'tag2');
});

test('queued onCreated after startup query does not reset recovered metadata', async () => {
  const tab = live(11, 'https://a.test/', 0);
  const env = setup({ saved: fixture(), tabs: [tab], groups: [group] });
  await env.h.initialize();
  await env.listeners.tabCreated(tab);
  assert.equal(env.h.state.tabs[11].manualTag.label, 'tag1');
  assert.equal(env.h.state.tabs[11].collapsed, true);
});

test('worker wakeup preserves classification when a tab navigated while the worker slept', async () => {
  const env = setup({ saved: fixture(), session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [live(1, 'https://new.test/', 0, 7, 1), live(2, 'https://b.test/', 1, 7, 1)] });
  await env.h.initialize();
  assert.deepEqual(rows(env.h), [1, 'line', 2]);
  assert.equal(env.h.state.tabs[1].manualTag.label, 'tag1');
});

test('updates to a recovered duplicate URL do not consume a different pending tab', async () => {
  const saved = fixture(); delete saved.tabs[3]; saved.tabs[2].url = saved.tabs[1].url;
  const tab = live(11, 'https://a.test/', 0);
  const env = setup({ saved, tabs: [tab], groups: [group] });
  await env.h.initialize();
  await env.listeners.tabUpdated(11, { status: 'loading' }, tab);
  assert.equal(env.h.state.tabs[11].manualTag.label, 'tag1');
  assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 1);
  const second = live(12, 'https://a.test/', 1);
  env.browser.tabs.push(second);
  await env.listeners.tabCreated(second);
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
  assert.equal(env.h.state.tabs[12].manualTag.label, 'tag2');
});

test('extension reload keeps both same-name native groups with shared URLs and the original loose tab', async () => {
  const saved = fixture();
  saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'other', chromeGroupId: 8,
    dividers: [], rootOrder: [{ kind: 'tab', tabId: 4 }] });
  saved.tabs[4] = { ...copy(saved.tabs[1]), tabId: 4, workspaceId: 'other', manualTag: { label: 'other', tone: 'soft' } };
  saved.tabs[5] = { ...copy(saved.tabs[1]), tabId: 5, workspaceId: null };
  const env = setup({ saved, windows: [{ id: 1, type: 'normal' }],
    groups: [8, 7].map(id => ({ ...group, id, windowId: 1 })),
    tabs: [4, 1, 3, 2, 5].map((id, index) => live(id, saved.tabs[id].url, index, id === 4 ? 8 : id === 5 ? -1 : 7, 1)) });
  await env.h.initialize();
  assert.deepEqual(copy(env.h.state.workspaces.map(ws => ws.chromeGroupId)), [7, 8]);
  assert.deepEqual(rows(env.h), [1, 'line', 2]);
  assert.equal(env.h.state.tabs[3].parentTabId, 1);
  assert.equal(env.h.state.tabs[4].manualTag.label, 'other');
  assert.equal(env.h.state.tabs[5].workspaceId, null);
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  assert.equal(env.alarms.has('tabspace_recover_workspaces'), false);
  for (const t of Object.values(saved.tabs)) {
    assert.equal(env.storage.tabspace_state_v1.tabs[t.tabId].workspaceId, t.workspaceId);
  }
});

for (const alreadyDetached of [false, true]) {
  test(`same-name groups with new IDs match complete URL counts without creating loose copies (detached=${alreadyDetached})`, async () => {
    const saved = fixture();
    saved.tabs[3].url = saved.tabs[1].url;
    saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'other', chromeGroupId: 8,
      dividers: [], rootOrder: [{ kind: 'tab', tabId: 4 }, { kind: 'tab', tabId: 5 }] });
    saved.tabs[4] = { ...copy(saved.tabs[1]), tabId: 4, workspaceId: 'other' };
    saved.tabs[5] = { ...copy(saved.tabs[2]), tabId: 5, workspaceId: 'other' };
    const tabs = [4, 5, 1, 3, 2].map((id, index) => live(id + 10, saved.tabs[id].url, index, id > 3 ? 80 : 70));
    if (alreadyDetached) {
      // A previous version left the same native pages both pending and displayed as loose.
      for (const ws of saved.workspaces) {
        ws.chromeGroupId = null;
        ws.recoveryTabs = Object.values(saved.tabs).filter(t => t.workspaceId === ws.id);
      }
      saved.tabs = Object.fromEntries(tabs.map(t => [t.id, { ...saved.tabs[t.id - 10],
        tabId: t.id, windowId: 10, workspaceId: null, parentTabId: null }]));
    }
    const env = setup({ saved, groups: [{ ...group, id: 80 }, group], tabs });
    await env.h.initialize();
    assert.deepEqual(copy(env.h.state.workspaces.map(ws => ws.chromeGroupId)), [70, 80]);
    assert.equal(env.h.state.tabs[13].parentTabId, 11);
    assert.equal(env.h.state.tabs[14].workspaceId, 'other');
    assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
    await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
    assert.equal(env.createdTabs.length, 0);
  });
}

for (const detached of [false, true]) {
  test(`restart reconnects overlapping same-name groups despite redirects (detached=${detached})`, async () => {
    const saved = fixture();
    saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'other', chromeGroupId: 8,
      dividers: [], rootOrder: [{ kind: 'tab', tabId: 4 }, { kind: 'tab', tabId: 5 }] });
    saved.tabs[4] = { ...copy(saved.tabs[1]), tabId: 4, workspaceId: 'other' };
    saved.tabs[5] = { ...copy(saved.tabs[2]), tabId: 5, url: 'https://other.test/', workspaceId: 'other' };
    const tabs = [live(14, saved.tabs[4].url, 0, 80), live(15, saved.tabs[5].url, 1, 80),
      live(11, saved.tabs[1].url, 2), live(13, 'https://child.test/?ref=restart', 3), live(12, saved.tabs[2].url, 4)];
    if (detached) {
      for (const ws of saved.workspaces) {
        ws.chromeGroupId = null;
        ws.recoveryTabs = Object.values(saved.tabs).filter(t => t.workspaceId === ws.id);
      }
      saved.tabs = Object.fromEntries(tabs.map(t => [t.id, { ...saved.tabs[t.id - 10], url: t.url,
        tabId: t.id, windowId: 10, workspaceId: null, parentTabId: null }]));
    }
    const env = setup({ saved, groups: [{ ...group, id: 80 }, group], tabs });
    await env.h.initialize();
    assert.deepEqual(copy(env.h.state.workspaces.map(ws => ws.chromeGroupId)), [70, 80]);
    for (let i = 0; i < 3; i++) await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
    assert.equal(env.createdTabs.length, 0);
    const disk = env.storage.tabspace_state_v1;
    assert.equal(disk.ungroupedRecoveryTabs, undefined);
    assert.ok(disk.workspaces.every(ws => !ws.recoveryTabs));
    assert.deepEqual(rows(env.h), [11, 'line', 12]);
    assert.equal(disk.tabs[13].parentTabId, 11);
    assert.equal(disk.tabs[13].manualTag.label, 'tag3');
    assert.equal(disk.tabs[13].url, tabs[3].url);
    assert.equal(disk.tabs[14].workspaceId, 'other');
  });
}

for (const [before, after, expected] of [
  ['https://docs.test/item', 'https://account.test/login?next=https%3A%2F%2Fdocs.test%2Fitem%2Fedit', true],
  ['https://account.test/login?next=https%3A%2F%2Fdocs.test%2Fitem', 'https://docs.test/item', true],
  ['https://docs.test/item', 'https://docs.test/user/login', true],
  ['https://docs.test/item', 'https://docs.test/unrelated', false],
  ['https://docs.test/item', 'https://account.test/login?next=https%3A%2F%2Fdocs.test%2Fitem2', false],
]) {
  test(`restart checks the redirect destination before transferring a saved slot: ${before} → ${after}`, async () => {
    const saved = fixture();
    saved.tabs[3].url = before;
    const env = setup({ saved, groups: [group], tabs: [
      live(11, saved.tabs[1].url, 0), live(13, after, 1), live(12, saved.tabs[2].url, 2)] });
    await env.h.initialize();
    await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
    assert.equal(env.createdTabs.length, 0);
    assert.equal(env.h.state.tabs[13].parentTabId, expected ? 11 : null);
    assert.equal(env.h.state.tabs[13].manualTag?.label, expected ? 'tag3' : undefined);
    assert.equal(env.h.state.workspaces[0].recoveryTabs?.length ?? 0, expected ? 0 : 1);
  });
}

test('two partially redirected groups need independent evidence, not just a shared majority', async () => {
  const saved = fixture();
  saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'other', chromeGroupId: 8 });
  for (const id of [1, 2, 3]) saved.tabs[id + 3] = { ...copy(saved.tabs[id]), tabId: id + 3, workspaceId: 'other' };
  saved.tabs[6].url = 'https://other.test/';
  const tabs = [70, 80].flatMap(g => [live(g + 1, saved.tabs[1].url, 0, g),
    live(g + 2, saved.tabs[2].url, 1, g), live(g + 3, 'https://redirect.test/', 2, g)]);
  const env = setup({ saved, groups: [group, { ...group, id: 80 }], tabs });
  await env.h.initialize();
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.deepEqual(copy(env.h.state.workspaces.map(ws => ws.chromeGroupId)), [null, null]);
  assert.equal(env.createdTabs.length, 0);
});

test('reused group and window IDs alone never resolve identical competing layouts', async () => {
  const saved = fixture();
  delete saved.tabs[2]; delete saved.tabs[3];
  saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'other', chromeGroupId: 8 });
  saved.tabs[4] = { ...copy(saved.tabs[1]), tabId: 4, workspaceId: 'other' };
  const env = setup({ saved, windows: [{ id: 1, type: 'normal' }],
    groups: [8, 7].map(id => ({ ...group, id, windowId: 1 })),
    tabs: [live(14, saved.tabs[1].url, 0, 8, 1), live(11, saved.tabs[1].url, 1, 7, 1)] });
  await env.h.initialize();
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.deepEqual(copy(env.h.state.workspaces.map(ws => ws.chromeGroupId)), [null, null]);
  assert.equal(env.createdTabs.length, 0);
});

test('same-name workspaces in different windows reconnect using their saved tabs', async () => {
  const saved = fixture();
  saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'other', chromeGroupId: 8, windowId: 2,
    dividers: [{ id: 'other-line' }], rootOrder: [{ kind: 'divider', id: 'other-line' }, { kind: 'tab', tabId: 4 }] });
  saved.tabs[4] = { ...copy(saved.tabs[1]), tabId: 4, url: 'https://other.test/', workspaceId: 'other', windowId: 2 };
  const env = setup({ saved, windows: [{ id: 10, type: 'normal' }, { id: 20, type: 'normal' }],
    groups: [{ ...group, id: 80, windowId: 20 }, group], tabs: [
      live(14, 'https://other.test/', 0, 80, 20), live(11, 'https://a.test/', 0)] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[11].workspaceId, 'ws');
  assert.equal(env.h.state.tabs[14].workspaceId, 'other');
  assert.deepEqual(rows(env.h), [11, 'line']);
});

test('closing one of multiple windows removes the workspace without creating an archive', async () => {
  const saved = fixture();
  const env = setup({ saved, windows: [{ id: 1, type: 'normal' }, { id: 2, type: 'normal' }],
    groups: [{ ...group, id: 7, windowId: 1 }], tabs: Object.values(saved.tabs)
      .map(tab => live(tab.tabId, tab.url, tab.order, 7, 1)) });
  await env.h.initialize();
  for (const id of [1, 2, 3]) await env.listeners.tabRemoved(id, { windowId: 1, isWindowClosing: true });
  env.browser.windows = [{ id: 2, type: 'normal' }];
  await env.listeners.windowRemoved(1);
  assert.equal(env.h.state.workspaces.length, 0);
  assert.equal(env.h.state.archives, undefined);
  const latest = env.storage.tabspace_snapshots_v1.snapshots[0];
  assert.deepEqual(copy(latest.data.workspaces[0].rootOrder.map(entry => entry.kind)), ['tab', 'divider', 'tab']);
});

for (const eventTiming of ['before', 'after']) {
  test(`startup automatically restores missing pages and categories once (${eventTiming})`, async () => {
    const saved = fixture();
    const env = setup({ saved, tabs: [], groups: [], eventTiming });
    await env.h.initialize();
    assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 3);
    assert.equal(env.createdTabs.length, 0, 'initialization gives native restore time to finish');
    assert.equal(env.alarms.get('tabspace_recover_workspaces').delayInMinutes, 0.5);
    await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
    assert.equal(env.alarms.has('tabspace_recover_workspaces'), false);
    await env.lateEvents();
    assert.equal(env.browser.tabs.length, 3);
    assert.equal(env.browser.groups.length, 1);
    assert.deepEqual(rows(env.h), [100, 'line', 102]);
    assert.equal(env.h.state.tabs[101].parentTabId, 100);
    assert.equal(env.h.state.tabs[102].manualTag.label, 'tag2');
    assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
    await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
    const retry = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
    assert.equal(retry.restored, 0);
    assert.equal(env.createdTabs.length, 3);
  });
}

test('startup waits for delayed native pages and never opens a second copy', async () => {
  const env = setup({ saved: fixture() });
  await env.h.initialize();
  env.browser.groups = [group];
  env.browser.tabs = [live(11, 'https://a.test/', 0), live(12, '', 1), live(13, 'https://child.test/', 2)];
  env.browser.tabs[1].status = 'loading';
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  env.browser.tabs[1].url = 'https://b.test/'; env.browser.tabs[1].status = 'complete';
  await env.listeners.tabUpdated(12, { url: 'https://b.test/', status: 'complete' }, env.browser.tabs[1]);
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  assert.equal(env.alarms.has('tabspace_recover_workspaces'), false);
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
  assert.equal(env.h.state.tabs[13].parentTabId, 11);
});

test('changes during native restore postpone missing-page creation until the next quiet interval', async () => {
  const env = setup({ saved: fixture() }); await env.h.initialize();
  env.browser.groups = [group]; env.browser.tabs = [live(11, 'https://a.test/', 0)];
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 2);
  assert.deepEqual(rows(env.h), [11, 'line', 101]);
  assert.equal(env.h.state.tabs[100].parentTabId, 11);
});

test('a possible redirect is rechecked after worker suspension, then only the missing page opens', async () => {
  const saved = fixture();
  const first = setup({ saved, groups: [group], tabs: [
    live(11, saved.tabs[1].url, 0), live(12, 'https://redirected.test/', 1)] });
  const alarm = { name: 'tabspace_recover_workspaces' };
  await first.h.initialize();
  await first.listeners.onAlarm(alarm);
  assert.equal(first.createdTabs.length, 0);
  assert.ok(first.alarms.has(alarm.name));

  const env = setup({ saved: copy(first.storage.tabspace_state_v1), session: copy(first.session),
    groups: [group], tabs: first.browser.tabs });
  await env.h.initialize();
  await env.listeners.onAlarm(alarm);
  assert.equal(env.createdTabs.length, 0);
  assert.equal(env.alarms.has(alarm.name), false, 'no endless polling for an unchanged redirect');

  env.browser.tabs[1].url = saved.tabs[2].url;
  await env.listeners.tabUpdated(12, { url: saved.tabs[2].url }, env.browser.tabs[1]);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(env.alarms.has(alarm.name));
  await env.listeners.onAlarm(alarm);
  assert.deepEqual(env.createdTabs.map(t => t.url), [saved.tabs[3].url]);
  assert.equal(env.h.state.tabs[100].parentTabId, 11);
  assert.equal(env.h.state.tabs[12].manualTag.label, 'tag2');
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
  assert.equal(env.alarms.has(alarm.name), false);
});

test('a second cold start still treats a possible redirect as unresolved', async () => {
  const saved = fixture();
  const first = setup({ saved, groups: [group], tabs: [
    live(11, saved.tabs[1].url, 0), live(12, 'https://redirected.test/', 1)] });
  await first.h.initialize();
  const env = setup({ saved: copy(first.storage.tabspace_state_v1), groups: [group], tabs: first.browser.tabs });
  await env.h.initialize();
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 2);
});

test('a verified tab closed while recovery waits is not reopened when the redirect resolves', async () => {
  const saved = fixture();
  const env = setup({ saved, groups: [group], tabs: [
    live(11, saved.tabs[1].url, 0), live(12, 'https://redirected.test/', 1)] });
  const alarm = { name: 'tabspace_recover_workspaces' };
  await env.h.initialize();
  await env.listeners.onAlarm(alarm);
  env.browser.tabs.shift();
  await env.listeners.tabRemoved(11, { windowId: 10, isWindowClosing: false });
  env.browser.tabs[0].url = saved.tabs[2].url;
  await env.listeners.tabUpdated(12, { url: saved.tabs[2].url }, env.browser.tabs[0]);
  await env.listeners.onAlarm(alarm);
  assert.equal(env.createdTabs.length, 0, 'a change resets the quiet interval');
  await env.listeners.onAlarm(alarm);
  assert.deepEqual(env.createdTabs.map(t => t.url), [saved.tabs[3].url]);
  assert.equal(env.alarms.has(alarm.name), false);
});

test('a late native group resolves ambiguity without counting it as a failed restore', async () => {
  const saved = fixture();
  const env = setup({ saved, groups: [group, { ...group, id: 71 }],
    tabs: [live(11, saved.tabs[1].url, 0), live(12, saved.tabs[1].url, 1, 71)] });
  const alarm = { name: 'tabspace_recover_workspaces' };
  await env.h.initialize();
  await env.listeners.onAlarm(alarm);
  await env.listeners.onAlarm(alarm);
  assert.equal(env.createdTabs.length, 0);
  assert.equal(env.session.tabspace_startup_recovery_v1.failures, 0);
  env.browser.groups[1].title = '另一组';
  await env.listeners.groupUpdated(env.browser.groups[1]);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(env.alarms.has(alarm.name));
  await env.listeners.onAlarm(alarm);
  if (env.alarms.has(alarm.name)) await env.listeners.onAlarm(alarm);
  assert.equal(env.h.state.workspaces.find(ws => ws.id === 'ws').chromeGroupId, 70);
  assert.equal(env.browser.tabs[1].groupId, 71);
  assert.deepEqual(env.createdTabs.map(t => t.url), [saved.tabs[3].url, saved.tabs[2].url]);
  assert.equal(env.alarms.has(alarm.name), false);
});

test('reopening the last window restores a workspace even when it has no ungrouped tabs', async () => {
  const saved = fixture();
  const env = setup({ saved, groups: [group], tabs: Object.values(saved.tabs)
    .map(t => live(t.tabId + 10, t.url, t.order)) });
  await env.h.initialize();
  env.browser.windows = []; env.browser.groups = []; env.browser.tabs = [];
  await env.listeners.windowRemoved(10);
  env.browser.windows = [{ id: 20, type: 'normal' }];
  await env.listeners.windowCreated(env.browser.windows[0]);
  const alarm = { name: 'tabspace_recover_workspaces' };
  assert.ok(env.alarms.has(alarm.name));
  await env.listeners.onAlarm(alarm);
  assert.equal(env.createdTabs.length, 3);
  assert.ok(env.createdTabs.every(tab => tab.windowId === 20));
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
});

test('worker suspension keeps the recovery plan; a completed plan never reopens a closed page', async () => {
  const first = setup({ saved: fixture() }); await first.h.initialize();
  const resumed = setup({ saved: copy(first.storage.tabspace_state_v1), session: copy(first.session) });
  await resumed.h.initialize();
  assert.equal(resumed.alarms.has('tabspace_recover_workspaces'), true);
  await resumed.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(resumed.createdTabs.length, 3);
  resumed.browser.tabs = resumed.browser.tabs.filter(tab => tab.id !== 102);
  await resumed.listeners.tabRemoved(102, { windowId: 10, isWindowClosing: false });
  const next = setup({ saved: copy(resumed.storage.tabspace_state_v1), session: copy(resumed.session),
    tabs: resumed.browser.tabs, groups: resumed.browser.groups });
  await next.h.initialize();
  await next.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(next.createdTabs.length, 0);
  assert.equal(next.alarms.has('tabspace_recover_workspaces'), false);
});

test('legacy recovery keeps an identical ungrouped URL in place and waits for explicit recovery', async () => {
  const saved = fixture(); saved.workspaces[0].recoveryTabs = Object.values(saved.tabs); saved.tabs = {};
  const env = setup({ saved, session: { tabspace_layout_session: true },
    tabs: [live(50, 'https://a.test/', 0, -1)] });
  await env.h.initialize(); await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 3);
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: 'ws' })).ok, true);
  assert.equal(env.createdTabs.length, 3);
  assert.equal(env.h.state.tabs[50].workspaceId, null);
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
});

test('automatic recovery retries partial creation and grouping failures without duplicates', async () => {
  const env = setup({ saved: fixture() }); await env.h.initialize();
  env.browser.failCreateAt = 1;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 1);
  assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 2);
  delete env.browser.failCreateAt; env.browser.failGroup = true;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 3);
  assert.equal(env.alarms.has('tabspace_recover_workspaces'), true);
  env.browser.failGroup = false;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 3);
  assert.equal(env.browser.groups.length, 1);
  assert.equal(env.alarms.has('tabspace_recover_workspaces'), false);
});

test('startup recovery waits for a normal window and serializes concurrent manual recovery', async () => {
  const env = setup({ saved: fixture(), windows: [] }); await env.h.initialize();
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  env.browser.windows = [{ id: 10, type: 'normal' }];
  await Promise.all([env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' }),
    env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: 'ws' })]);
  assert.equal(env.createdTabs.length, 3);
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
});

test('repeated automatic recovery failures stop the timer but retain every pending record for manual retry', async () => {
  const env = setup({ saved: fixture() }); await env.h.initialize();
  env.browser.failCreateAt = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  }
  assert.equal(env.alarms.has('tabspace_recover_workspaces'), false);
  assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 3);
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  delete env.browser.failCreateAt;
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' })).restored, 3);
});

test('a cold start resets an overdue alarm from the previous browser session', async () => {
  const env = setup({ saved: fixture() });
  env.alarms.set('tabspace_recover_workspaces', { delayInMinutes: 0.01 });
  await env.h.initialize();
  assert.equal(env.createdTabs.length, 0);
  assert.equal(env.alarms.get('tabspace_recover_workspaces').delayInMinutes, 0.5);
});

test('unknown ungrouped tabs with matching URLs stay ungrouped during manual recovery', async () => {
  const env = setup({ saved: fixture(), tabs: [live(11, 'https://a.test/', 0, -1),
    live(12, 'https://b.test/', 1, -1)], groups: [] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[11].workspaceId, null);
  assert.equal(env.h.state.tabs[12].workspaceId, null);
  const result = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: 'ws' });
  assert.equal(result.restored, 3);
  assert.equal(env.h.state.tabs[11].workspaceId, null);
  assert.equal(env.h.state.tabs[12].workspaceId, null);
  assert.equal(env.browser.tabs.find(tab => tab.id === 11).groupId, -1);
  assert.equal(env.browser.tabs.find(tab => tab.id === 12).groupId, -1);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
});

for (const sameSession of [false, true]) {
  test(`recovery does not claim a known ungrouped tab with the same URL (same session=${sameSession})`, async () => {
    const saved = fixture();
    const mailUrl = 'https://mail.qq.com/';
    saved.tabs[2].url = mailUrl;
    saved.tabs[4] = { ...saved.tabs[2], tabId: 4, workspaceId: null,
      parentTabId: null, order: 3, title: 'QQ邮箱', manualTag: null };
    const env = setup({ saved, session: sameSession ? { tabspace_layout_session: true } : {},
      windows: [{ id: 1, type: 'normal' }],
      groups: [{ ...group, id: 7, windowId: 1 }], tabs: [
        live(1, saved.tabs[1].url, 0, 7, 1), live(4, mailUrl, 1, -1, 1)] });
    await env.h.initialize();
    assert.equal(env.h.state.tabs[4].workspaceId, null,
      'the existing ungrouped QQ Mail is not a restored workspace tab');
    assert.equal(env.h.state.tabs[4].title, 'QQ邮箱');

    await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
    assert.equal(env.h.state.tabs[4].workspaceId, null,
      'the recovery pass must not reclassify an explicitly ungrouped tab');
    assert.equal(env.browser.tabs.find(tab => tab.id === 4).groupId, -1,
      'the browser tab must stay outside the workspace group too');
    assert.ok(!env.h.state.workspaces[0].rootOrder.some(row => row.tabId === 4));
  });
}

test('partial creation failure keeps the remaining records and retry does not duplicate opened tabs', async () => {
  const env = setup({ saved: fixture(), tabs: [], groups: [] });
  await env.h.initialize();
  env.browser.failCreateAt = 1;
  const first = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(first.ok, false);
  assert.equal(env.createdTabs.length, 1);
  assert.equal(env.storage.tabspace_state_v1.workspaces[0].recoveryTabs.length, 2);
  env.browser.failCreateAt = undefined;
  const second = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(second.ok, true);
  assert.equal(env.createdTabs.length, 3);
  assert.deepEqual(rows(env.h), [100, 'line', 102]);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
});

test('grouping failure preserves opened tabs, and retry groups them without reopening URLs', async () => {
  const env = setup({ saved: fixture(), tabs: [], groups: [] });
  await env.h.initialize();
  env.browser.failGroup = true;
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' })).ok, false);
  assert.equal(env.createdTabs.length, 3);
  env.browser.failGroup = false;
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' })).ok, true);
  assert.equal(env.createdTabs.length, 3);
  assert.deepEqual(rows(env.h), [100, 'line', 102]);
});

test('late creation events preserve children whose parent was restored after them', async () => {
  const saved = fixture(); saved.tabs[3].order = -1;
  const env = setup({ saved, tabs: [], groups: [], eventTiming: 'after' });
  await env.h.initialize();
  await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  await env.lateEvents();
  assert.equal(env.h.state.tabs[100].parentTabId, 101);
  assert.deepEqual(rows(env.h), [101, 'line', 102]);
});

test('native restore placeholder keeps its saved group despite an opener in another workspace', async () => {
  const saved = fixture();
  saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'video', name: 'video',
    chromeGroupId: 8, dividers: [], rootOrder: [{ kind: 'tab', tabId: 9 }] });
  saved.tabs[9] = { ...copy(saved.tabs[1]), tabId: 9, workspaceId: 'video', url: 'https://video.test/' };
  const env = setup({ saved, groups: [group, { ...group, id: 80, title: 'video' }],
    tabs: [live(19, 'https://video.test/', 0, 80), live(12, 'https://b.test/', 2)] });
  await env.h.initialize();
  const placeholder = { ...live(11, '', 1), openerTabId: 19, status: 'loading' };
  env.browser.tabs.push(placeholder);
  await env.listeners.tabCreated(placeholder);
  assert.equal(env.h.state.tabs[11].workspaceId, 'ws');
  assert.equal(env.browser.tabs.find(tab => tab.id === 11).groupId, 70);
  await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(env.createdTabs.length, 0, 'wait for native placeholders instead of reopening their URLs');
  const loaded = { ...placeholder, url: 'https://a.test/' };
  env.browser.tabs[env.browser.tabs.findIndex(tab => tab.id === 11)] = loaded;
  await env.listeners.tabUpdated(11, { url: loaded.url }, loaded);
  assert.equal(env.h.state.tabs[11].parentTabId, null);
  assert.equal(env.h.state.tabs[11].manualTag.label, 'tag1');
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
  await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(env.createdTabs.filter(tab => tab.url === loaded.url).length, 0);
});

test('discarded native tabs keep saved page titles across worker initialization and updates', async () => {
  const saved = fixture();
  saved.tabs[1].title = '工作区接口文档';
  const tab = { ...live(1, 'https://a.test/', 0, 7, 1), discarded: true, title: 'a.test' };
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }], tabs: [tab] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[1].title, '工作区接口文档');
  await env.listeners.tabUpdated(1, { discarded: true }, tab);
  assert.equal(env.h.state.tabs[1].title, '工作区接口文档');
  await env.listeners.tabUpdated(1, { discarded: false }, { ...tab, discarded: false, title: '最新文档标题' });
  assert.equal(env.h.state.tabs[1].title, '最新文档标题');
  const navigated = { ...tab, url: 'https://other.test/', title: '其他页面' };
  await env.listeners.tabUpdated(1, { url: navigated.url }, navigated);
  assert.equal(env.h.state.tabs[1].title, '其他页面');
});

test('snapshot is taken before startup reconciliation, and periodic alarm is recreated after worker restart', async () => {
  const saved = fixture(), env = setup({ saved, tabs: [], groups: [] });
  await env.h.initialize();
  assert.equal(env.alarms.get('tabspace_snapshot').periodInMinutes, 15);
  const list = await env.h.message({ type: 'LIST_SNAPSHOTS' });
  assert.equal(list.snapshots.length, 1);
  const { snapshot } = await env.h.message({ type: 'GET_SNAPSHOT', snapshotId: list.snapshots[0].id });
  assert.deepEqual(copy(snapshot.data.workspaces[0].rootOrder), copy(saved.workspaces[0].rootOrder));
  assert.equal(snapshot.data.tabs[1].title, saved.tabs[1].title);
  await env.h.message({ type: 'CONFIGURE_SNAPSHOTS', intervalMinutes: 30 });
  assert.equal(env.alarms.get('tabspace_snapshot').periodInMinutes, 30);
  await env.h.message({ type: 'CONFIGURE_SNAPSHOTS', intervalMinutes: 0 });
  assert.equal(env.alarms.has('tabspace_snapshot'), false);
  const count = (await env.h.message({ type: 'LIST_SNAPSHOTS' })).snapshots.length;
  await env.listeners.onAlarm({ name: 'tabspace_snapshot' });
  await env.h.message({ type: 'GET_STATE' });
  assert.equal((await env.h.message({ type: 'LIST_SNAPSHOTS' })).snapshots.length, count);
});

for (const eventTiming of ['before', 'after']) {
  test(`restoring a selected snapshot workspace creates a separate copy and preserves its tree (${eventTiming})`, async () => {
    const saved = fixture();
    const env = setup({ saved, tabs: Object.values(saved.tabs).map(tab => live(tab.tabId, tab.url, tab.order, 7, 1)),
      windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }], eventTiming });
    await env.h.initialize();
    const point = await env.h.message({ type: 'CREATE_SNAPSHOT' });
    const original = copy(env.h.state.workspaces[0]);
    const result = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: point.snapshot.id, workspaceIds: ['ws'] });
    assert.equal(result.ok, true);
    await env.lateEvents();
    assert.deepEqual(copy(env.h.state.workspaces.find(ws => ws.id === 'ws')), original);
    assert.equal(env.h.state.tabs[1].workspaceId, 'ws');
    assert.equal(env.browser.tabs.find(tab => tab.id === 1).groupId, 7);
    const ws = env.h.state.workspaces.find(ws => ws.id === result.workspaceIds[0]);
    assert.match(ws.name, /恢复副本/);
    assert.deepEqual(copy(ws.rootOrder), [{ kind: 'tab', tabId: 100 }, { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: 102 }]);
    assert.equal(env.h.state.tabs[101].parentTabId, 100);
    assert.equal(env.h.state.tabs[102].manualTag.label, 'tag2');
    assert.ok(env.browser.tabs.filter(tab => tab.id >= 100).every(tab => tab.groupId === ws.chromeGroupId));
    const second = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: point.snapshot.id, workspaceIds: ['ws'] });
    assert.equal(second.ok, true);
    assert.notEqual(ws.name, env.h.state.workspaces.find(w => w.id === second.workspaceIds[0]).name);
  });
}

test('partial snapshot restore can continue without reopening successful tabs or modifying its source', async () => {
  const saved = fixture(), env = setup({ saved, tabs: [], groups: [] });
  await env.h.initialize();
  const point = await env.h.message({ type: 'CREATE_SNAPSHOT' });
  const before = copy((await env.h.message({ type: 'GET_SNAPSHOT', snapshotId: point.snapshot.id })).snapshot);
  env.browser.failCreateAt = 1;
  const result = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: point.snapshot.id, workspaceIds: ['ws'] });
  assert.equal(result.ok, false);
  assert.equal(result.workspaceIds.length, 1);
  assert.equal(env.createdTabs.length, 1);
  env.browser.failCreateAt = undefined;
  const retry = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: result.workspaceIds[0] });
  assert.equal(retry.ok, true);
  assert.equal(env.createdTabs.length, 3);
  assert.deepEqual(copy((await env.h.message({ type: 'GET_SNAPSHOT', snapshotId: point.snapshot.id })).snapshot), before);
  assert.equal(env.h.state.workspaces.find(ws => ws.id === 'ws').recoveryTabs.length, 3);
});

test('an important operation is stopped before mutation if its safety snapshot cannot be saved', async () => {
  const saved = fixture(), env = setup({ saved, tabs: [], groups: [] });
  await env.h.initialize();
  // A very large widget exceeds the snapshot space budget; no history is deleted.
  env.h.state.widgets.push({ id: 'large', type: 'quickLinks', links: [], name: 'x'.repeat(1100000) });
  const before = copy(env.storage.tabspace_snapshots_v1);
  const result = await env.h.message({ type: 'DELETE_WORKSPACE', workspaceId: 'ws', closeTabs: true });
  assert.equal(result.ok, false); assert.equal(result.snapshotBlocked, true); assert.match(result.error, /空间不足/);
  assert.ok(env.h.state.workspaces.some(ws => ws.id === 'ws'));
  assert.deepEqual(copy(env.storage.tabspace_snapshots_v1), before);
});

test('snapshot selection can include ungrouped tabs and reset widget timers without changing live settings', async () => {
  const saved = fixture();
  saved.tabs[4] = { ...copy(saved.tabs[1]), tabId: 4, workspaceId: null, url: 'https://ungrouped.test/',
    ungroupedDividers: { before: [], after: [{ id: 'loose-line', label: '保留' }] } };
  saved.settings.ungroupedAppearance = { name: '收件箱', color: 'teal' };
  saved.workspaces[0].todos = [{ id: 'todo-source', title: '验收', completed: false, createdAt: 1 }];
  saved.widgets = [{ id: 'quick', type: 'quickLinks', name: '入口', color: 'blue', config: { visibleRows: 2, showLabels: true },
    links: [{ id: 'q1', title: '文档', url: 'https://doc.test/', createdAt: 1 }], createdAt: 1, updatedAt: 1 }];
  const env = setup({ saved, tabs: [live(4, saved.tabs[4].url, 0, -1, 1)], windows: [{ id: 1, type: 'normal' }] });
  await env.h.initialize();
  const point = await env.h.message({ type: 'CREATE_SNAPSHOT' });
  env.h.state.settings.deepseekApiKey = 'current-key';
  const result = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: point.snapshot.id,
    workspaceIds: ['ws'], includeUngrouped: true, includeExtras: true });
  assert.equal(result.ok, true);
  assert.equal(result.workspaceIds.length, 2);
  assert.equal(env.h.state.tabs[4].workspaceId, null);
  assert.equal(env.h.state.widgets.length, 2);
  assert.notEqual(env.h.state.widgets[0].id, env.h.state.widgets[1].id);
  assert.equal(env.h.state.settings.deepseekApiKey, 'current-key');
  const copyWs = env.h.state.workspaces.find(w => w.id === result.workspaceIds[0]);
  const looseCopy = env.h.state.workspaces.find(w => w.id === result.workspaceIds[1]);
  assert.equal(looseCopy.name, '收件箱（恢复副本）');
  assert.equal(looseCopy.color, 'teal');
  assert.equal(looseCopy.dividers[0].label, '保留');
  assert.equal(looseCopy.rootOrder[1].id, 'loose-line');
  assert.equal(copyWs.todos[0].title, '验收');
  assert.notEqual(copyWs.todos[0].id, 'todo-source');
});

function looseFixture() {
  const saved = fixture();
  saved.workspaces = [];
  for (const tab of Object.values(saved.tabs)) tab.workspaceId = null;
  saved.tabs[1].tagEmoji = 'pushpin';
  return saved;
}

function virtualFixture(grouped = false) {
  const saved = grouped ? fixture() : looseFixture();
  saved.tabs[-5] = { ...saved.tabs[1], virtual: true, tabId: -5, url: '', title: '资料库', treeColor: 'pink' };
  saved.tabs[-6] = { ...saved.tabs[-5], tabId: -6, title: '', parentTabId: -5 };
  saved.tabs[1].parentTabId = -6;
  if (grouped) saved.workspaces[0].rootOrder[0].tabId = -5;
  return saved;
}

for (const grouped of [false, true]) for (const syncFirst of [false, true]) {
  const scope = grouped ? 'workspace' : 'ungrouped';
  test(`closing a non-last window keeps the ${scope} virtual tree across restart (sync first: ${syncFirst})`, async () => {
    const saved = virtualFixture(grouped);
    const first = setup({ saved, session: { tabspace_layout_session: true },
      windows: [{ id: 1, type: 'normal' }, { id: 2, type: 'normal' }],
      groups: grouped ? [{ ...group, id: 7, windowId: 1 }] : [],
      tabs: [1,2,3].map(id => live(id, saved.tabs[id].url, id, grouped ? 7 : -1, 1)) });
    await first.h.initialize();
    first.browser.windows.shift();
    first.browser.tabs = [];
    first.browser.groups = [];
    if (syncFirst) await first.h.sync(true);
    await first.listeners.windowRemoved(1);
    const disk = first.storage.tabspace_state_v1;
    assert.equal(disk.tabs[-5]?.title, '资料库');
    assert.equal(first.createdTabs.length, 0);
    const second = setup({ saved: disk, groups: grouped ? [group] : [],
      tabs: [1,2,3].map(id => live(id + 10, saved.tabs[id].url, id, grouped ? 70 : -1)) });
    await second.h.initialize();
    const tabs = second.h.state.tabs;
    assert.equal(tabs[-5].treeColor, 'pink');
    assert.equal(tabs[-5].collapsed, true);
    assert.equal(tabs[-6].title, '');
    assert.equal(tabs[-6].parentTabId, -5);
    assert.equal(tabs[11].parentTabId, -6);
    assert.equal(tabs[13].parentTabId, 11);
    assert.equal(tabs[-5].windowId, 10);
    assert.equal(tabs[-6].windowId, 10);
    if (grouped) assert.deepEqual(rows(second.h), [-5, 'line', 12]);
    assert.equal(second.createdTabs.length, 0);
  });
}

test('late native window owns the whole virtual tree even if startup first exposes a temporary window', async () => {
  const saved = virtualFixture();
  const env = setup({ saved, tabs: [live(20, 'chrome://newtab/', 0, -1)] });
  await env.h.initialize();
  env.browser.windows.push({ id: 30, type: 'normal' });
  env.browser.tabs.push(...[1,2,3].map(id => live(id + 30, saved.tabs[id].url, id, -1, 30)));
  await env.h.sync(true);
  const tabs = env.h.state.tabs;
  assert.equal(tabs[31].parentTabId, -6);
  assert.equal(tabs[-6].windowId, 30);
  assert.equal(tabs[-5].windowId, 30);
  assert.equal(tabs[33].parentTabId, 31);
  env.browser.windows.shift();
  env.browser.tabs.shift();
  await env.listeners.windowRemoved(10);
  assert.equal(env.storage.tabspace_state_v1.tabs[-5].title, '资料库');
  assert.equal(env.createdTabs.length, 0);
});

test('a temporary new-tab page cannot claim the window of a virtual tree before its real URLs arrive', async () => {
  const saved = virtualFixture();
  saved.tabs[2].url = 'chrome://newtab/';
  saved.tabs[2].parentTabId = -5;
  const env = setup({ saved, tabs: [live(20, 'chrome://newtab/', 0, -1)] });
  await env.h.initialize();
  env.browser.windows.push({ id: 30, type: 'normal' });
  env.browser.tabs.push(...[1,2,3].map(id => live(id + 30, saved.tabs[id].url, id, -1, 30)));
  await env.h.sync(true);
  assert.equal(env.h.state.tabs[31].parentTabId, -6);
  assert.equal(env.h.state.tabs[32].parentTabId, -5);
  assert.equal(env.h.state.tabs[20].parentTabId, null);
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
});

test('without native session restore only the closed window’s virtual tree is automatically reopened', async () => {
  const saved = virtualFixture();
  saved.ungroupedRecoveryTabs = [1,2,3].map(id => ({ ...saved.tabs[id], restoreOnStartup: false }));
  for (const id of [1,2,3]) delete saved.tabs[id];
  const env = setup({ saved });
  await env.h.initialize();
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.deepEqual(env.createdTabs.map(t => t.url), ['https://a.test/', 'https://child.test/']);
  assert.equal(env.h.state.tabs[100].parentTabId, -6);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
  assert.equal(env.h.state.ungroupedRecoveryTabs.length, 1);
});

test('startup drops stale TwigDesk UI recovery records while preserving real pages and OneTab', async () => {
  const saved = looseFixture();
  saved.ungroupedRecoveryTabs = ['sidepanel.html', 'options.html', 'archive.html'].map((page, index) =>
    ({ ...copy(saved.tabs[1]), tabId: -index - 1, url: `chrome-extension://test-extension/${page}` }));
  saved.tabs[2].url = 'chrome-extension://other-extension/onetab.html';
  const env = setup({ saved }); await env.h.initialize();
  assert.equal(env.h.state.ungroupedRecoveryTabs.length, 3);
  assert.ok(env.h.state.ungroupedRecoveryTabs.some(t => t.url === saved.tabs[2].url));
  assert.ok(env.h.state.ungroupedRecoveryTabs.every(t => !t.url.startsWith('chrome-extension://test-extension/')));
  const result = await env.h.message({ type: 'RECOVER_UNGROUPED_TABS' });
  assert.equal(result.restored, 3);
  assert.ok(env.createdTabs.every(t => !t.url.startsWith('chrome-extension://test-extension/')));
});

test('an extension UI page alone never leaves an empty recovery notice on restart', async () => {
  const saved = looseFixture(); saved.tabs = {};
  saved.ungroupedRecoveryTabs = [{ ...looseFixture().tabs[1], url: 'chrome-extension://test-extension/sidepanel.html' }];
  const env = setup({ saved }); await env.h.initialize();
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
  assert.equal(env.storage.tabspace_state_v1.ungroupedRecoveryTabs, undefined);
});

for (const remaining of [[], [{ id: 20, type: 'normal' }]]) {
  test(`closing an extension inspection window never saves its own UI as a recoverable page (other window=${remaining.length})`, async () => {
    const saved = looseFixture(); saved.tabs[1].url = 'chrome-extension://test-extension/sidepanel.html';
    const env = setup({ saved, session: { tabspace_layout_session: true }, windows: [{ id: 1, type: 'normal' }],
      tabs: Object.values(saved.tabs).map(t => live(t.tabId, t.url, t.order, -1, 1)) });
    await env.h.initialize();
    env.browser.tabs = []; env.browser.windows = remaining;
    await env.listeners.windowRemoved(1);
    assert.equal(env.h.state.ungroupedRecoveryTabs.length, 2);
    assert.ok(env.h.state.ungroupedRecoveryTabs.every(t => t.url !== saved.tabs[1].url));
  });
}

test('ungrouped cold restart remaps pins, labels, emoji, collapse, order and parent/source IDs', async () => {
  const saved = looseFixture(); saved.tabs[3].createdFrom = { tabId: 1, title: 'source' };
  const env = setup({ saved, tabs: [live(11, saved.tabs[1].url, 0, -1),
    live(13, saved.tabs[3].url, 1, -1), live(12, saved.tabs[2].url, 2, -1)] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[11].manualTag.label, 'tag1');
  assert.equal(env.h.state.tabs[11].tagEmoji, 'pushpin');
  assert.equal(env.h.state.tabs[11].collapsed, true);
  assert.equal(env.h.state.tabs[13].parentTabId, 11);
  assert.equal(env.h.state.tabs[13].createdFrom.tabId, 11);
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
});

test('ungrouped duplicate URLs and reused IDs match one-to-one without overwriting metadata', async () => {
  const saved = looseFixture(); delete saved.tabs[3]; saved.tabs[2].url = saved.tabs[1].url;
  const env = setup({ saved, tabs: [live(2, saved.tabs[1].url, 0, -1), live(11, saved.tabs[1].url, 1, -1)] });
  await env.h.initialize();
  // IDs are only reserved with matching window identity on a cold start; new windows use saved order.
  assert.equal(env.h.state.tabs[2].manualTag.label, 'tag2');
  assert.equal(env.h.state.tabs[11].manualTag.label, 'tag1');
});

test('workspace ownership anchors identical ungrouped URLs to the correct new window', async () => {
  const saved = fixture();
  saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'other', name: '另一组', chromeGroupId: 8, windowId: 2 });
  saved.tabs[4] = { ...copy(saved.tabs[1]), tabId: 4, workspaceId: 'other', windowId: 2, url: 'https://anchor.test/' };
  saved.tabs[5] = { ...copy(saved.tabs[1]), tabId: 5, workspaceId: null, url: 'https://shared.test/' };
  saved.tabs[6] = { ...copy(saved.tabs[5]), tabId: 6, windowId: 2, manualTag: { label: 'window2', tone: 'soft' } };
  const env = setup({ saved, windows: [{ id: 10, type: 'normal' }, { id: 20, type: 'normal' }],
    groups: [group, { ...group, id: 80, title: '另一组', windowId: 20 }], tabs: [live(11, saved.tabs[1].url, 0),
      live(14, saved.tabs[4].url, 0, 80, 20), live(15, saved.tabs[5].url, 1, -1), live(16, saved.tabs[6].url, 1, -1, 20)] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[16].manualTag.label, 'window2');
});

test('ambiguous identical windows retain ungrouped records instead of exchanging pins', async () => {
  const saved = looseFixture(); delete saved.tabs[3];
  saved.tabs[2] = { ...saved.tabs[1], tabId: 2, windowId: 2 };
  const env = setup({ saved, windows: [{ id: 10, type: 'normal' }, { id: 20, type: 'normal' }],
    tabs: [live(11, saved.tabs[1].url, 0, -1), live(12, saved.tabs[1].url, 0, -1, 20)] });
  await env.h.initialize();
  assert.equal(env.h.state.ungroupedRecoveryTabs.length, 2);
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  assert.equal(env.h.state.ungroupedRecoveryTabs.length, 2);
});

test('five stale blank records disappear without opening tabs or affecting live new-tab pages', async () => {
  const saved = looseFixture();
  saved.tabs = {};
  saved.ungroupedRecoveryTabs = [1, 2, 1, 2, 3].map((windowId, i) =>
    ({ windowId, tabId: -1 - i, workspaceId: null, parentTabId: null, url: 'chrome://newtab/', order: 0, restoreOnStartup: true }));
  const env = setup({ saved, windows: [1, 2, 3].map(id => ({ id, type: 'normal' })),
    tabs: [live(11, 'chrome://newtab/', 0, -1, 1), live(12, 'chrome://newtab/', 0, -1, 3)] });
  await env.h.initialize();
  assert.equal(env.storage.tabspace_state_v1.ungroupedRecoveryTabs, undefined);
  assert.equal(env.alarms.has('tabspace_recover_workspaces'), false);
  assert.deepEqual(Object.keys(env.h.state.tabs), ['11', '12']);
  assert.equal(env.createdTabs.length, 0);
});

test('blank pages with a tree, emoji or manual label still recover automatically', async () => {
  const saved = looseFixture();
  const blank = { ...saved.tabs[1], url: 'chrome://newtab/', manualTag: null, tagEmoji: null, collapsed: false };
  saved.tabs = { 1: blank, 2: { ...blank, tabId: 2, parentTabId: 1 }, 3: { ...blank, tabId: 3, tagEmoji: 'pushpin' },
    4: { ...blank, tabId: 4 }, 5: { ...blank, tabId: 5, manualTag: { label: 'label' } },
    6: { ...blank, tabId: 6 } };
  const env = setup({ saved });
  await env.h.initialize();
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 4);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
  assert.equal(env.h.state.tabs[102].tagEmoji, 'pushpin');
  assert.equal(Object.values(env.h.state.tabs).find(t => t.manualTag?.label === 'label')?.manualTag.label, 'label');
});

test('legacy ungrouped records recover in the focused normal window after a previous alarm finished', async () => {
  const saved = looseFixture();
  saved.ungroupedRecoveryTabs = Object.values(saved.tabs);
  saved.tabs = {};
  const env = setup({ saved, session: { tabspace_layout_session: true, tabspace_startup_recovery_v1: null },
    windows: [{ id: 10, type: 'normal' }, { id: 20, type: 'normal', focused: true }] });
  await env.h.initialize();
  assert.ok(env.alarms.has('tabspace_recover_workspaces'));
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.deepEqual(env.createdTabs.map(t => t.windowId), [20, 20, 20]);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
  assert.equal(env.storage.tabspace_state_v1.ungroupedRecoveryTabs, undefined);
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 3);
});

test('opening a new window after closing the last one resumes recovery in the same browser session', async () => {
  const saved = looseFixture();
  saved.tabs[2] = { ...saved.tabs[2], url: 'chrome://newtab/', manualTag: null, collapsed: false };
  const env = setup({ saved, session: { tabspace_layout_session: true }, windows: [{ id: 1, type: 'normal' }],
    tabs: Object.values(saved.tabs).map(t => live(t.tabId, t.url, t.order, -1, 1)) });
  await env.h.initialize();
  env.browser.windows = []; env.browser.tabs = [];
  await env.listeners.windowRemoved(1);
  assert.equal(env.h.state.ungroupedRecoveryTabs.length, 2);
  env.browser.windows = [{ id: 10, type: 'normal' }];
  await env.listeners.windowCreated(env.browser.windows[0]);
  assert.ok(env.alarms.has('tabspace_recover_workspaces'));
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 2);
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
});

test('startup restores missing ungrouped tabs automatically and reuses native tabs after worker suspension', async () => {
  const saved = looseFixture();
  saved.tabs[3].createdFrom = { tabId: 1, title: 'source' };
  const tabs = [live(11, saved.tabs[1].url, 0, -1)];
  const first = setup({ saved, tabs });
  await first.h.initialize();
  assert.equal(first.alarms.has('tabspace_recover_workspaces'), true);
  const resumed = setup({ saved: first.storage.tabspace_state_v1, session: first.session, tabs, eventTiming: 'after' });
  await resumed.h.initialize();
  await resumed.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  await resumed.lateEvents();
  assert.deepEqual(resumed.createdTabs.map(t => t.url), [saved.tabs[3].url, saved.tabs[2].url]);
  assert.equal(resumed.h.state.tabs[100].parentTabId, 11);
  assert.equal(resumed.h.state.tabs[100].createdFrom.tabId, 11);
  assert.equal(resumed.h.state.tabs[101].manualTag.label, 'tag2');
  assert.equal(resumed.storage.tabspace_state_v1.ungroupedRecoveryTabs, undefined);
  assert.equal(resumed.alarms.has('tabspace_recover_workspaces'), false);
});

test('startup retries ungrouped creation without opening intentional window closures', async () => {
  const saved = looseFixture();
  saved.ungroupedRecoveryTabs = [{ ...saved.tabs[1], tabId: -1, restoreOnStartup: false, url: 'https://closed-window.test/' }];
  const env = setup({ saved });
  await env.h.initialize();
  env.browser.failCreateAt = 1;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 1);
  assert.equal(env.storage.tabspace_state_v1.ungroupedRecoveryTabs.length, 3);
  delete env.browser.failCreateAt;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 3);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
  assert.deepEqual(copy(env.storage.tabspace_state_v1.ungroupedRecoveryTabs).map(t => t.url), ['https://closed-window.test/']);
  assert.equal(env.alarms.has('tabspace_recover_workspaces'), false);
});

test('startup keeps both copies when the same URL was saved in a workspace and ungrouped', async () => {
  const saved = fixture();
  saved.tabs[4] = { ...saved.tabs[1], tabId: 4, workspaceId: null, manualTag: { label: 'loose', tone: 'soft' } };
  const env = setup({ saved });
  await env.h.initialize();
  env.browser.failGroup = true;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 4);
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
  env.browser.failGroup = false;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  const matching = Object.values(env.h.state.tabs).filter(tab => tab.url === saved.tabs[1].url);
  assert.equal(matching.length, 2);
  assert.equal(matching.find(tab => tab.workspaceId === null).manualTag.label, 'loose');
  assert.equal(matching.find(tab => tab.workspaceId === 'ws').manualTag.label, 'tag1');
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
});

test('Ego Home title and completion events cannot replace a live tree with another window’s pending new tab', async () => {
  const saved = looseFixture();
  const home = 'chrome://newtab/';
  saved.tabs[1].order = 0.5;
  saved.tabs[1].collapsed = false;
  saved.tabs[4] = { ...saved.tabs[3], tabId: 4, url: 'https://second-child.test/', order: 0.5 };
  saved.ungroupedRecoveryTabs = [home, 'https://back.test/'].map((url, i) => ({
    ...saved.tabs[2], url, tabId: -10 - i, windowId: 99, restoreOnStartup: false,
  }));
  const tabs = [2, 3, 4, 1].map((id, index) => live(id, saved.tabs[id].url, index, -1, 1));
  const env = setup({ saved, tabs, windows: [{ id: 1, type: 'normal' }], session: { tabspace_layout_session: true } });
  await env.h.initialize();
  const parent = tabs.at(-1);
  const pending = copy(env.h.state.ungroupedRecoveryTabs);
  assert.equal(pending.length, 2);
  const check = state => {
    assert.equal(state.tabs[1].order, 0.5);
    assert.equal(state.tabs[1].tagEmoji, 'pushpin');
    assert.deepEqual([3, 4].map(id => [state.tabs[id].parentTabId, state.tabs[id].order]), [[1, 1], [1, 0.5]]);
    assert.deepEqual(copy(state.ungroupedRecoveryTabs), pending);
  };
  for (const change of [{ status: 'loading', url: home }, { title: 'chrome://newtab/' },
    { title: '新标签页' }, { status: 'complete' }, { url: 'https://back.test/', status: 'loading' }]) {
    Object.assign(parent, change);
    await env.listeners.tabUpdated(1, change, copy(parent));
    assert.equal(env.h.state.tabs[1].url, parent.url);
    check(env.h.state);
    await env.flush();
    assert.equal(env.storage.tabspace_state_v1.tabs[1].url, parent.url);
    check(env.storage.tabspace_state_v1);
  }
});

test('late native ungrouped restore including blank URL and late parent keeps saved metadata', async () => {
  const saved = looseFixture();
  const env = setup({ saved, tabs: [live(13, saved.tabs[3].url, 1, -1)] });
  await env.h.initialize();
  const placeholder = { ...live(11, '', 0, -1), status: 'loading' };
  env.browser.tabs.push(placeholder); await env.listeners.tabCreated(placeholder);
  const parent = { ...placeholder, url: saved.tabs[1].url, status: 'complete' };
  env.browser.tabs[1] = parent;
  await env.listeners.tabUpdated(11, { url: parent.url, status: 'complete' }, parent);
  assert.equal(env.h.state.tabs[13].parentTabId, 11);
  const second = live(12, saved.tabs[2].url, 2, -1);
  env.browser.tabs.push(second); await env.listeners.tabCreated(second);
  assert.equal(env.h.state.tabs[12].manualTag.label, 'tag2');
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
  await env.listeners.tabUpdated(11, { title: 'loaded' }, parent);
});

for (const eventTiming of ['before', 'after']) {
  test(`missing ungrouped pages survive repeated restarts; manual recovery is idempotent (${eventTiming})`, async () => {
    const saved = looseFixture();
    const first = setup({ saved }); await first.h.initialize();
    assert.equal(first.storage.tabspace_state_v1.ungroupedRecoveryTabs.length, 3);
    const second = setup({ saved: first.storage.tabspace_state_v1, eventTiming }); await second.h.initialize();
    assert.equal(second.h.state.ungroupedRecoveryTabs.length, 3);
    assert.equal(second.createdTabs.length, 0);
    const result = await second.h.message({ type: 'RECOVER_UNGROUPED_TABS' }); await second.lateEvents();
    assert.equal(result.ok, true); assert.equal(result.restored, 3);
    assert.equal(second.h.state.tabs[101].parentTabId, 100);
    assert.equal(second.h.state.tabs[100].workspaceId, null);
    assert.equal(second.h.state.ungroupedRecoveryTabs, undefined);
    assert.equal((await second.h.message({ type: 'RECOVER_UNGROUPED_TABS' })).restored, 0);
    assert.equal(second.createdTabs.length, 3);
  });
}

test('failed ungrouped recovery retains the remainder and retries without duplicate pages', async () => {
  const env = setup({ saved: looseFixture() }); await env.h.initialize();
  env.browser.failCreateAt = 1;
  assert.equal((await env.h.message({ type: 'RECOVER_UNGROUPED_TABS' })).ok, false);
  assert.equal(env.storage.tabspace_state_v1.ungroupedRecoveryTabs.length, 2);
  env.browser.failCreateAt = undefined;
  assert.equal((await env.h.message({ type: 'RECOVER_UNGROUPED_TABS' })).ok, true);
  assert.equal(env.createdTabs.length, 3);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
});

test('ungrouped last-window shutdown keeps metadata on disk and recovers it after changed IDs', async () => {
  const saved = looseFixture();
  const first = setup({ saved, session: { tabspace_layout_session: true }, windows: [{ id: 1, type: 'normal' }],
    tabs: Object.values(saved.tabs).map(t => live(t.tabId, t.url, t.order, -1, 1)) });
  await first.h.initialize();
  for (const id of [1, 2, 3]) await first.listeners.tabRemoved(id, { windowId: 1, isWindowClosing: true });
  first.browser.tabs = []; first.browser.windows = [];
  await first.listeners.windowRemoved(1);
  assert.equal(first.storage.tabspace_state_v1.ungroupedRecoveryTabs.length, 3);
  const second = setup({ saved: first.storage.tabspace_state_v1, tabs: [live(11, saved.tabs[1].url, 0, -1)] });
  await second.h.initialize();
  assert.equal(second.h.state.ungroupedRecoveryTabs.length, 2);
  await second.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(second.createdTabs.length, 2);
  assert.equal(second.h.state.ungroupedRecoveryTabs, undefined);
});

test('closing a secondary window keeps its ungrouped tabs available for manual recovery across restarts', async () => {
  const saved = looseFixture();
  const first = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }, { id: 10, type: 'normal' }],
    tabs: Object.values(saved.tabs).map(t => live(t.tabId, t.url, t.order, -1, 1)) });
  await first.h.initialize();
  first.browser.tabs = [];
  first.browser.windows = [{ id: 10, type: 'normal' }];
  await first.listeners.windowRemoved(1);
  const second = setup({ saved: first.storage.tabspace_state_v1 });
  await second.h.initialize();
  await second.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(second.createdTabs.length, 0);
  assert.equal(second.h.state.ungroupedRecoveryTabs.length, 3);
});

test('a missing same-session ungrouped tab is a closed tab, not another pending recovery record', async () => {
  const saved = looseFixture();
  const env = setup({ saved, session: { tabspace_layout_session: true }, windows: [{ id: 1, type: 'normal' }],
    tabs: [live(2, saved.tabs[2].url, 0, -1, 1)] });
  await env.h.initialize();
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
  assert.equal((await env.h.message({ type: 'RECOVER_UNGROUPED_TABS' })).restored, 0);
});

test('window-close snapshot includes pending tabs, pins, collapse, hierarchy and dividers; restore retains them', async () => {
  const saved = fixture();
  const env = setup({ saved, windows: [{ id: 10, type: 'normal' }, { id: 20, type: 'normal' }],
    groups: [group], tabs: [live(11, saved.tabs[1].url, 0)] });
  await env.h.initialize();
  assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 2);
  env.browser.windows = [{ id: 20, type: 'normal' }]; env.browser.tabs = []; env.browser.groups = [];
  await env.listeners.windowRemoved(10);
  const point = env.storage.tabspace_snapshots_v1.snapshots[0];
  assert.equal(point.label, '关闭窗口前');
  assert.equal(point.data.archives, undefined);
  const ws = point.data.workspaces[0];
  const tabs = [...Object.values(point.data.tabs), ...ws.recoveryTabs];
  assert.equal(tabs.length, 3);
  assert.equal(tabs.find(t => t.url === saved.tabs[3].url).parentTabId, tabs.find(t => t.url === saved.tabs[1].url).tabId);
  assert.deepEqual(copy(ws.rootOrder.map(t => t.kind)), ['tab', 'divider', 'tab']);
  const result = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: point.id, workspaceIds: [ws.id], windowId: 20 });
  assert.equal(result.ok, true);
  assert.equal(Object.values(env.h.state.tabs).find(t => t.url === saved.tabs[1].url).collapsed, true);
});

test('window-close snapshot preserves a workspace containing only pending tabs', async () => {
  const saved = fixture();
  const env = setup({ saved, windows: [{ id: 10, type: 'normal' }, { id: 20, type: 'normal' }] });
  await env.h.initialize();
  env.browser.windows = [{ id: 20, type: 'normal' }];
  await env.listeners.windowRemoved(10);
  assert.equal(env.storage.tabspace_snapshots_v1.snapshots[0].data.workspaces[0].recoveryTabs.length, 3);
  assert.equal(env.h.state.archives, undefined);
});

test('several blank ungrouped placeholders arriving after startup do not block URL restoration', async () => {
  const saved = looseFixture();
  const env = setup({ saved }); await env.h.initialize();
  const placeholders = [11, 12, 13].map((id, index) => ({ ...live(id, '', index, -1), status: 'loading' }));
  env.browser.tabs.push(...placeholders);
  for (const tab of placeholders) await env.listeners.tabCreated(tab);
  for (const [index, savedId] of [1, 2, 3].entries()) {
    const tab = { ...placeholders[index], url: saved.tabs[savedId].url, status: 'complete' };
    env.browser.tabs[index] = tab;
    await env.listeners.tabUpdated(tab.id, { url: tab.url, status: 'complete' }, tab);
  }
  assert.equal(env.h.state.tabs[13].parentTabId, 11);
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
});

test('reused window/tab IDs cannot bypass ambiguous cold-start ownership checks', async () => {
  const saved = looseFixture(); delete saved.tabs[3];
  saved.tabs[2] = { ...saved.tabs[1], tabId: 2, windowId: 2 };
  const env = setup({ saved, windows: [{ id: 1, type: 'normal' }, { id: 2, type: 'normal' }],
    tabs: [live(1, saved.tabs[1].url, 0, -1, 1), live(2, saved.tabs[1].url, 0, -1, 2)] });
  await env.h.initialize();
  assert.equal(env.h.state.ungroupedRecoveryTabs.length, 2);
});

test('restored workspace groups merged into one window cannot exchange identical ungrouped pins', async () => {
  const saved = fixture();
  saved.workspaces.push({ ...copy(saved.workspaces[0]), id: 'other', name: '另一组', chromeGroupId: 8, windowId: 2 });
  saved.tabs[4] = { ...saved.tabs[1], tabId: 4, workspaceId: 'other', windowId: 2, url: 'https://anchor.test/' };
  saved.tabs[5] = { ...saved.tabs[1], tabId: 5, workspaceId: null, url: 'https://shared.test/' };
  saved.tabs[6] = { ...saved.tabs[5], tabId: 6, windowId: 2 };
  const env = setup({ saved, groups: [group, { ...group, id: 80, title: '另一组' }],
    tabs: [live(11, saved.tabs[1].url, 0), live(14, saved.tabs[4].url, 1, 80),
      live(15, saved.tabs[5].url, 2, -1), live(16, saved.tabs[6].url, 3, -1)] });
  await env.h.initialize();
  assert.equal(env.h.state.ungroupedRecoveryTabs.length, 2);
});

test('two native groups that could claim one workspace do not trigger reassignment or automatic copies', async () => {
  const saved = fixture();
  const env = setup({ saved, groups: [group, { ...group, id: 71 }],
    tabs: [live(11, saved.tabs[1].url, 0), live(12, saved.tabs[1].url, 1, 71)] });
  await env.h.initialize();
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });

  assert.equal(env.h.state.workspaces.length, 1);
  assert.equal(env.h.state.workspaces[0].chromeGroupId, null);
  assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 3);
  assert.equal(env.createdTabs.length, 0);
  assert.deepEqual(env.browser.tabs.map(tab => tab.groupId), [70, 71]);
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: 'ws' })).ok, false);
  assert.equal(env.createdTabs.length, 0);
});

test('an unmatched native page in the restored group blocks automatic reopening of a possible redirect', async () => {
  const saved = fixture();
  const env = setup({ saved, groups: [group],
    tabs: [live(11, saved.tabs[1].url, 0), live(12, 'https://redirected.test/', 1)] });
  await env.h.initialize();
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });

  assert.equal(env.h.state.tabs[12].workspaceId, 'ws');
  assert.equal(env.h.state.workspaces[0].recoveryTabs.length, 2);
  assert.equal(env.createdTabs.length, 0);
});

test('a native tab explicitly ungrouped while the worker sleeps stays ungrouped', async () => {
  const saved = fixture();
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [live(1, saved.tabs[1].url, 0, -1, 1), live(2, saved.tabs[2].url, 1, 7, 1)] });
  await env.h.initialize();
  await env.h.message({ type: 'RECOVER_WORKSPACE_TABS' });
  assert.equal(env.h.state.tabs[1].workspaceId, null);
  assert.equal(env.h.state.tabs[2].workspaceId, 'ws');
  assert.equal(env.h.state.workspaces[0].recoveryTabs, undefined);
  assert.equal(env.createdTabs.length, 0);
});

test('a known native group moved to a different window retains existing tab identity and hierarchy', async () => {
  const saved = fixture();
  const env = setup({ saved, session: { tabspace_layout_session: true }, groups: [{ ...group, id: 7 }],
    tabs: [live(1, saved.tabs[1].url, 0, 7), live(3, saved.tabs[3].url, 1, 7)] });
  await env.h.initialize();
  assert.equal(env.h.state.tabs[1].manualTag.label, 'tag1');
  assert.equal(env.h.state.tabs[3].parentTabId, 1);
  assert.equal(env.h.state.workspaces[0].windowId, 10);
});

test('a group update arriving before group creation keeps the tab visible and applies current native membership', async () => {
  const saved = fixture();
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [live(1, saved.tabs[1].url, 0, 7, 1), live(2, saved.tabs[2].url, 1, 7, 1)] });
  await env.h.initialize();
  const newGroup = { ...group, id: 8, windowId: 1, title: '新的分组' };
  env.browser.groups.push(newGroup);
  env.browser.tabs[0].groupId = 8;
  await env.listeners.tabUpdated(1, { groupId: 8 }, env.browser.tabs[0]);
  assert.equal(env.h.state.tabs[1].workspaceId, 'ws');
  await env.listeners.groupCreated(newGroup);
  assert.equal(env.h.state.tabs[1].workspaceId, env.h.state.workspaces.find(ws => ws.chromeGroupId === 8).id);
  assert.equal(env.h.state.tabs[2].workspaceId, 'ws');
});

for (const childFirst of [false, true]) {
  test(`native group window transfer keeps its workspace tree and dividers (child first=${childFirst})`, async () => {
    const saved = fixture();
    const originalGroup = { ...group, id: 7, windowId: 1 };
    const env = setup({ saved, session: { tabspace_layout_session: true },
      windows: [{ id: 1, type: 'normal' }, { id: 20, type: 'normal' }], groups: [originalGroup],
      tabs: [live(1, saved.tabs[1].url, 0, 7, 1), live(2, saved.tabs[2].url, 2, 7, 1),
        live(3, saved.tabs[3].url, 1, 7, 1)] });
    await env.h.initialize();
    const before = copy(env.h.state.workspaces[0]);
    // Chrome reports removal from the old window even though the same ID and
    // live members already exist in the destination. Stale tab snapshots have
    // groupId=-1 and index=-1 during this transfer.
    env.browser.groups[0].windowId = 20;
    for (const tab of env.browser.tabs) tab.windowId = 20;
    await env.listeners.groupRemoved({ ...copy(originalGroup), windowId: 1 });
    for (const tab of env.browser.tabs) {
      await env.listeners.tabUpdated(tab.id, { groupId: -1 }, { ...tab, groupId: -1, index: -1, windowId: 1 });
    }
    for (const id of childFirst ? [3, 2, 1] : [1, 2, 3]) {
      await env.listeners.tabAttached(id, { newWindowId: 20 });
    }
    await env.listeners.groupCreated(copy(env.browser.groups[0]));
    await env.flush();
    assert.equal(env.h.state.workspaces.length, 1);
    const ws = env.h.state.workspaces[0];
    assert.equal(ws.id, before.id);
    assert.equal(ws.windowId, 20);
    assert.equal(ws.chromeGroupId, 7);
    assert.deepEqual(copy(ws.dividers), before.dividers);
    assert.deepEqual(copy(ws.rootOrder), before.rootOrder);
    assert.equal(env.h.state.tabs[3].parentTabId, 1);
    assert.equal(env.h.state.tabs[3].manualTag.label, 'tag3');
    assert.equal(env.storage.tabspace_state_v1.tabs[3].parentTabId, 1);
  });
}

test('actual native group deletion still clears the old binding', async () => {
  const saved = fixture();
  const native = { ...group, id: 7, windowId: 1 };
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }], groups: [native],
    tabs: [live(1, saved.tabs[1].url, 0, 7, 1)] });
  await env.h.initialize();
  env.browser.groups = [];
  await env.listeners.groupRemoved(copy(native));
  assert.equal(env.h.state.workspaces[0].chromeGroupId, null);
});

test('same-session recovery sync preserves metadata of a concurrently ungrouped moved tab', async () => {
  const saved = fixture();
  const env = setup({ saved, session: { tabspace_layout_session: true },
    windows: [{ id: 1, type: 'normal' }, { id: 20, type: 'normal' }],
    groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [live(1, saved.tabs[1].url, 0, 7, 1), live(3, saved.tabs[3].url, 1, 7, 1)] });
  await env.h.initialize();
  env.browser.tabs[0].groupId = -1;
  env.browser.tabs[0].windowId = 20;
  await env.h.sync(true);
  assert.equal(env.h.state.tabs[1].windowId, 20);
  assert.equal(env.h.state.tabs[1].workspaceId, null);
  assert.equal(env.h.state.tabs[1].manualTag.label, 'tag1');
  assert.equal(env.h.state.tabs[1].collapsed, true);
  assert.equal(env.h.state.tabs[3].parentTabId, null, 'child in old group is promoted');
  await env.flush();
  assert.equal(env.storage.tabspace_state_v1.tabs[1].manualTag.label, 'tag1');
});

test('a partial browser rejection keeps surviving cleanup tabs in their workspace and on disk', async () => {
  const saved = fixture();
  for (const tab of Object.values(saved.tabs)) {
    tab.url = `https://login.test/auth/callback?state=${tab.tabId}`;
    tab.parentTabId = null;
    tab.manualTag = null;
  }
  const env = setup({ saved, groups: [group], tabs: [
    live(11, saved.tabs[1].url, 0), live(12, saved.tabs[2].url, 1), live(13, saved.tabs[3].url, 2)] });
  await env.h.initialize();
  env.browser.refuseClose = [12];
  const result = await env.h.message({ type: 'EXECUTE_WORKSPACE_CLEANUP', workspaceId: 'ws', tabIds: [11, 12, 13] });

  assert.equal(result.ok, false);
  assert.equal(result.closedCount, 1);
  assert.deepEqual(env.browser.tabs.map(tab => tab.id), [12, 13]);
  assert.deepEqual(Object.keys(env.h.state.tabs), ['12', '13']);
  assert.equal(env.storage.tabspace_state_v1.tabs[12].workspaceId, 'ws');
  assert.equal(env.storage.tabspace_state_v1.tabs[13].workspaceId, 'ws');
});

test('automatic recovery leaves every saved record pending if storage is unwritable', async () => {
  const env = setup({ saved: fixture() });
  await env.h.initialize();
  env.browser.failStateSave = true;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  assert.equal(env.storage.tabspace_state_v1.workspaces[0].recoveryTabs.length, 3);
  assert.match(env.h.state.persistenceError, /尚未保存/);
});

test('the group title changed while reading members is available immediately in the workspace', async () => {
  const env = setup({ saved: setup().h.initial() });
  await env.h.initialize();
  const created = { ...group, title: '' };
  env.browser.groups.push(created);
  env.browser.tabs.push(live(11, 'https://a.test/', 0));
  let releaseMembers;
  env.browser.waitForGroupMembers = new Promise(resolve => { releaseMembers = resolve; });
  const creating = env.listeners.groupCreated(created);
  await Promise.resolve();
  await Promise.resolve();
  created.title = '改名后';
  await env.listeners.groupUpdated(created);
  releaseMembers();
  await creating;

  assert.equal(env.h.state.workspaces.length, 1);
  assert.equal(env.h.state.workspaces[0].name, created.title);
});

test('native group rename and color changes reach the workspace and durable storage', async () => {
  const env = setup({ saved: fixture(), groups: [{ ...group }],
    tabs: [live(11, 'https://a.test/', 0)] });
  await env.h.initialize();
  const native = env.browser.groups[0];
  native.title = 'Native renamed';
  native.color = 'green';
  await env.listeners.groupUpdated(copy(native));
  await env.flush();
  const ws = env.h.state.workspaces.find(ws => ws.chromeGroupId === native.id);
  assert.equal(ws.name, 'Native renamed');
  assert.equal(ws.color, 'green');
  assert.equal(env.storage.tabspace_state_v1.workspaces.find(item => item.id === ws.id).color, 'green');
});

test('native rename and collapse do not overwrite a finer workspace color with the same Chrome color', async () => {
  const saved = fixture();
  saved.workspaces[0].color = 'indigo';
  const env = setup({ saved, groups: [{ ...group, color: 'purple' }],
    tabs: [live(11, 'https://a.test/', 0)] });
  await env.h.initialize();
  const ws = env.h.state.workspaces.find(ws => ws.chromeGroupId === group.id);
  ws.color = 'indigo';
  await env.listeners.groupUpdated({ ...group, title: 'Renamed', color: 'purple', collapsed: true });
  assert.equal(ws.name, 'Renamed');
  assert.equal(ws.color, 'indigo');
});

test('a transient grouping failure during normal use retries in place without opening a page', async () => {
  const saved = fixture();
  const env = setup({ saved, groups: [group], tabs: Object.values(saved.tabs)
    .map(t => live(t.tabId + 10, t.url, t.order)) });
  await env.h.initialize();
  env.browser.failGroup = true;
  const child = { ...live(20, 'https://new.test/', 3, -1), openerTabId: 11 };
  env.browser.tabs.push(child);
  await env.listeners.tabCreated(child);
  assert.equal(env.h.state.tabs[20].pendingChromeGrouping, true);
  assert.ok(env.alarms.has('tabspace_recover_workspaces'));
  env.browser.failGroup = false;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 0);
  assert.equal(child.groupId, 70);
  assert.equal(env.h.state.tabs[20].parentTabId, 11);
  assert.equal(env.alarms.has('tabspace_recover_workspaces'), false);
});

test('recovery retries grouping pages already opened alongside an existing native group', async () => {
  const saved = fixture();
  const env = setup({ saved, groups: [group], tabs: [live(11, saved.tabs[1].url, 0)] });
  await env.h.initialize();
  env.browser.failGroup = true;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 2);
  assert.equal(env.h.state.workspaces[0].chromeGroupId, 70);
  assert.equal(env.h.state.tabs[100].pendingChromeGrouping, true);
  assert.equal(env.alarms.has('tabspace_recover_workspaces'), true);

  env.browser.failGroup = false;
  await env.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.equal(env.createdTabs.length, 2);
  assert.deepEqual(env.browser.tabs.map(tab => tab.groupId), [70, 70, 70]);
  assert.equal(env.h.state.tabs[100].pendingChromeGrouping, undefined);
});

test('legacy records survive startup and full export but are excluded from new snapshots', async () => {
  const saved = fixture();
  saved.archives = [{ id: 'old', name: 'Old', color: 'red', tabs: [{ id: 'link', url: 'https://old.test/' }] }];
  saved.workspaces[0].archiveRestore = { archiveId: 'old', tabIds: ['link'], deleteAfter: true };
  const env = setup({ saved });
  const { snapshot } = await successful(env, 'CREATE_SNAPSHOT');
  assert.equal((await successful(env, 'GET_SNAPSHOT', { snapshotId: snapshot.id })).snapshot.data.archives, undefined);
  const { data } = await successful(env, 'EXPORT_SNAPSHOT_BACKUP');
  assert.deepEqual(copy(data.current.archives), saved.archives);
  assert.deepEqual(copy(env.storage.tabspace_state_v1.archives), saved.archives);
  assert.equal(data.current.workspaces[0].archiveRestore, undefined);
  assert.equal(env.createdTabs.length, 0);
});

test('concurrent requests for the same snapshot produce exactly one copy', async () => {
  const saved = fixture();
  const env = setup({ saved, groups: [group], tabs: Object.values(saved.tabs)
    .map(tab => live(tab.tabId + 10, tab.url, tab.order)) });
  const { snapshot } = await successful(env, 'CREATE_SNAPSHOT');
  const request = { type: 'RESTORE_SNAPSHOT', snapshotId: snapshot.id, workspaceIds: ['ws'] };
  const [a, b] = await Promise.all([env.h.message(request), env.h.message(request)]);
  assert.equal(a.ok, true, a.error);
  assert.equal(b.ok, true, b.error);
  assert.equal(env.createdTabs.length, 3);
  assert.equal(a.workspaceIds[0], b.workspaceIds[0]);
  const later = await env.h.message(request);
  assert.equal(later.ok, true, later.error);
  assert.equal(env.createdTabs.length, 6, 'a later deliberate restore can still create a separate copy');
});

test('ungrouped cleanup isolates the selected window, including duplicate detection and protected tabs', async () => {
  const url = 'https://same.test/';
  const env = setup({ windows: [10, 20].map(id => ({ id, type: 'normal' })), groups: [group], tabs: [
    live(1, 'about:blank', 0, -1), live(2, url, 1, -1), live(3, 'about:blank', 2),
    live(4, 'about:blank', 0, -1, 20), live(5, url, 1, -1, 20),
    { ...live(6, 'chrome://newtab/', 3, -1), active: true },
    { ...live(7, 'about:blank', 4, -1), audible: true },
  ] });
  await env.h.initialize();
  const target = { workspaceId: null, windowId: 10 };
  const { plan } = await env.h.message({ type: 'PREVIEW_WORKSPACE_CLEANUP', ...target });
  assert.equal(plan.workspaceId, null);
  assert.deepEqual(copy(plan.candidates.map(tab => tab.tabId)), [1]);
  assert.equal(plan.protectedCount, 2);
  const execute = { type: 'EXECUTE_WORKSPACE_CLEANUP', ...target, tabIds: [1], expectedUrls: { 1: 'about:blank' } };
  for (const invalid of [{ windowId: undefined }, { tabIds: [1, 3] }, { tabIds: [1, 4] }]) {
    assert.equal((await env.h.message({ ...execute, ...invalid, expectedUrls: undefined })).ok, false);
    assert.equal(env.browser.tabs.length, 7);
  }
  assert.equal((await env.h.message(execute)).closedCount, 1);
  assert.deepEqual(env.browser.tabs.map(tab => tab.id), [2, 3, 4, 5, 6, 7]);
  assert.equal(env.storage.tabspace_state_v1.tabs[1], undefined);
});

test('ungrouped cleanup rechecks live window, native group and URL after preview', async () => {
  const env = setup({ tabs: [live(1, 'about:blank', 0, -1)] });
  await env.h.initialize();
  const target = { workspaceId: null, windowId: 10 };
  const { plan } = await env.h.message({ type: 'PREVIEW_WORKSPACE_CLEANUP', ...target });
  const expectedUrls = { 1: plan.candidates[0].url };
  for (const patch of [{ windowId: 20 }, { groupId: 70 }, { url: 'chrome://newtab/' }, { active: true }]) {
    env.browser.tabs[0] = { ...live(1, 'about:blank', 0, -1), ...patch };
    const result = await env.h.message({ type: 'EXECUTE_WORKSPACE_CLEANUP', ...target, tabIds: [1], expectedUrls });
    assert.equal(result.ok, false);
    assert.equal(result.closedCount, 0);
    assert.equal(env.browser.tabs.length, 1);
  }
});

for (const change of ['navigation', 'activation', 'regrouping']) {
  test(`cleanup refuses a stale preview after live ${change}, before the sidebar receives the event`, async () => {
    const saved = fixture();
    const eligible = saved.tabs[2];
    eligible.url = 'https://login.test/auth/callback?state=old';
    eligible.manualTag = null;
    const env = setup({ saved, groups: [group], tabs: Object.values(saved.tabs)
      .map(tab => live(tab.tabId + 10, tab.url, tab.order)) });
    await env.h.initialize();
    const { plan } = await env.h.message({ type: 'PREVIEW_WORKSPACE_CLEANUP', workspaceId: 'ws' });
    const candidate = plan.candidates.find(tab => tab.tabId === 12);
    assert.ok(candidate);
    const liveTab = env.browser.tabs.find(tab => tab.id === 12);
    if (change === 'navigation') liveTab.url = 'https://login.test/auth/callback?state=new';
    if (change === 'activation') liveTab.active = true;
    if (change === 'regrouping') liveTab.groupId = -1;
    const result = await env.h.message({ type: 'EXECUTE_WORKSPACE_CLEANUP',
      workspaceId: 'ws', tabIds: [12], expectedUrls: { 12: candidate.url } });
    assert.equal(result.ok, false);
    assert.equal(result.closedCount, 0);
    assert.equal(env.browser.tabs.length, 3);
    assert.ok(env.h.state.tabs[12]);
  });
}

test('a transient primary storage read failure leaves the disk alone and the same worker can retry', async () => {
  const saved = fixture();
  const env = setup({ saved, groups: [group], tabs: Object.values(saved.tabs)
    .map(tab => live(tab.tabId + 10, tab.url, tab.order)) });
  env.browser.failStateRead = true;
  await assert.rejects(env.h.message({ type: 'GET_STATE' }), /read refused/);
  assert.deepEqual(copy(env.storage.tabspace_state_v1), copy(saved));
  assert.deepEqual(env.createdTabs, []);

  env.browser.failStateRead = false;
  const result = await env.h.message({ type: 'GET_STATE' });
  assert.equal(result.ok, true);
  assert.equal(result.state.tabs[13].parentTabId, 11);
  assert.equal(result.state.tabs[13].manualTag.label, 'tag3');
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
});

for (const [name, broken, mixWithValidData = true] of [
  ['array instead of a backup object', [], false],
  ['unrelated JSON file', { unrelated: true }, false],
  ['null tag rule', { settings: { tagRules: [null] } }],
  ['invalid smart group rule', { settings: { tagRules: [], smartGroupRules: [{ id: 'group', tagRuleIds: null }] } }],
  ['invalid archive tab list', { archives: [{ id: 'broken', tabs: null }] }],
  ['invalid nested archive tab', { archives: [{ id: 'broken', tabs: [null] }] }],
  ['invalid workspace todos', { workspaces: [{ id: 'broken', todos: 'invalid' }] }],
  ['invalid panel order entry', { panelOrder: [null] }],
]) {
  test(`malformed backup: ${name} cannot partially update local data`, async () => {
    const env = setup();
    await env.h.initialize();
    const before = copy(env.storage.tabspace_state_v1);
    const payload = !mixWithValidData ? broken : {
      domainTagging: { hosts: { 'test.example': { tag: { label: 'Imported', tone: 'soft' } } } },
      archives: [{ id: 'valid', tabs: [] }],
      settings: { theme: 'dark' },
      ...broken,
    };
    const result = await env.h.message({ type: 'IMPORT_STATE', payload });
    assert.equal(result.ok, false);
    assert.match(result.error, /备份/);
    assert.deepEqual(copy(env.h.state), before);
    assert.deepEqual(copy(env.storage.tabspace_state_v1), before);
    assert.deepEqual(env.createdTabs, []);
  });
}

test('legacy JSON metadata imports without scheduling foreign active or ungrouped browser tabs', async () => {
  const saved = fixture();
  const incoming = copy(saved.workspaces[0]);
  incoming.archiveRestore = { archiveId: 'local', tabIds: ['foreign'], deleteAfter: true };
  const env = setup();
  const imported = await env.h.message({ type: 'IMPORT_STATE', payload: {
    workspaces: [incoming, { id: 'legacy', name: 'Legacy', color: 'blue' }],
    tabs: saved.tabs,
    ungroupedRecoveryTabs: [{ ...saved.tabs[2], workspaceId: null }],
    archives: [{ id: 'legacy-archive', name: 'Old archive', color: 'green', tabs: [
      { id: 'old-tab', parentId: null, url: 'https://old.example/', title: 'Old tab', tag: null },
    ] }],
    widgets: [{ id: 'clock', type: 'pomodoro', name: '番茄钟', color: 'red' }],
    settings: { theme: 'dark' },
  } });
  assert.equal(imported.ok, true, imported.error);
  const ws = env.h.state.workspaces.find(item => item.id === 'ws');
  assert.equal(ws.chromeGroupId, null);
  assert.equal(ws.recoveryTabs, undefined);
  assert.equal(ws.archiveRestore, undefined);
  assert.deepEqual(copy(ws.rootOrder), [{ kind: 'divider', id: 'line' }]);
  assert.deepEqual(copy(env.h.state.workspaces.find(item => item.id === 'legacy').todos), []);
  assert.deepEqual(copy(env.h.state.tabs), {});
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
  assert.equal(env.h.state.widgets[0].type, 'sedentary');
  assert.equal(env.h.state.settings.theme, 'dark');

  const restarted = setup({ saved: copy(env.storage.tabspace_state_v1) });
  await restarted.h.initialize();
  assert.equal((await restarted.h.message({ type: 'RECOVER_WORKSPACE_TABS' })).restored, 0);
  assert.deepEqual(restarted.createdTabs, []);
  assert.equal(restarted.h.state.archives, undefined);
});

test('pending workspace grouping survives worker restart and repeated retry reuses the native tabs', async () => {
  const saved = fixture();
  const env = setup({ saved });
  env.browser.failGroup = true;
  const partial = await env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: 'ws' });
  assert.equal(partial.ok, false);
  assert.equal(env.createdTabs.length, 3);

  const restarted = setup({ saved: copy(env.storage.tabspace_state_v1), stored: copy(env.storage),
    session: copy(env.session), tabs: copy(env.browser.tabs), groups: copy(env.browser.groups) });
  const request = { type: 'RECOVER_WORKSPACE_TABS', workspaceId: 'ws' };
  const results = await Promise.all([restarted.h.message(request), restarted.h.message(request)]);
  for (const result of results) assert.equal(result.ok, true, result.error);
  assert.equal(restarted.createdTabs.length, 0);
  assert.deepEqual(restarted.browser.tabs.map(tab => tab.id), env.createdTabs.map(tab => tab.id));
  const state = restarted.storage.tabspace_state_v1;
  const { tabs, workspaces } = state;
  const workspace = workspaces.find(ws => ws.id === 'ws');
  const parent = Object.values(tabs).find(tab => tab.url === saved.tabs[1].url);
  const child = Object.values(tabs).find(tab => tab.url === saved.tabs[3].url);
  assert.equal(parent.workspaceId, workspace.id);
  assert.equal(child.parentTabId, parent.tabId);
  assert.equal(child.manualTag.label, 'tag3');
  assert.equal(state.archives, undefined);
  assert.deepEqual(rows(restarted.h), [parent.tabId, 'line', Object.values(tabs).find(tab => tab.url === saved.tabs[2].url).tabId]);
});

async function successful(env, type, details = {}) {
  const result = await env.h.message({ type, ...details });
  assert.equal(result.ok, true, result.error);
  return result;
}

test('todo updates schedule and clear their alarms, persist through reload and delete without affecting other workspaces', async () => {
  const env = setup();
  const { workspace: primary } = await successful(env, 'CREATE_WORKSPACE', { name: 'Primary' });
  const { workspace: secondary } = await successful(env, 'CREATE_WORKSPACE', { name: 'Secondary' });
  const dueAt = Date.now() + 3_600_000;
  await successful(env, 'ADD_TODO', { workspaceId: primary.id, title: '  First deadline  ', dueAt, isCountdown: true });
  await successful(env, 'ADD_TODO', { workspaceId: secondary.id, title: 'Independent task' });
  const { id: todoId } = env.storage.tabspace_state_v1.workspaces.find(ws => ws.id === primary.id).todos[0];
  const alarm = `tabspace_todo_${todoId}`;
  assert.equal(env.alarms.get(alarm).when, dueAt);
  const update = patch => successful(env, 'UPDATE_TODO', { workspaceId: primary.id, todoId, patch });
  await update({ title: 'Updated deadline', dueAt: dueAt + 1000 });
  assert.equal(env.alarms.get(alarm).when, dueAt + 1000);
  await update({ completed: true });
  assert.equal(env.alarms.has(alarm), false);
  await update({ completed: false });
  assert.equal(env.alarms.get(alarm).when, dueAt + 1000);
  await update({ dueAt: null });
  assert.equal(env.alarms.has(alarm), false);
  const restarted = setup({ saved: copy(env.storage.tabspace_state_v1), session: copy(env.session) });
  await restarted.h.initialize();
  const task = restarted.h.state.workspaces.find(ws => ws.id === primary.id).todos[0];
  assert.equal(task.title, 'Updated deadline');
  assert.equal(task.completed, false);
  assert.equal(task.isCountdown, false);
  assert.equal(task.dueAt, undefined);
  await successful(restarted, 'DELETE_TODO', { workspaceId: primary.id, todoId });
  const saved = restarted.storage.tabspace_state_v1.workspaces;
  assert.deepEqual(saved.find(ws => ws.id === primary.id).todos, []);
  assert.deepEqual(saved.find(ws => ws.id === secondary.id).todos.map(todo => todo.title), ['Independent task']);
});

test('quick links normalize, deduplicate and reorder durably before deleting a link and widget', async () => {
  const env = setup();
  const { widget } = await successful(env, 'CREATE_WIDGET', { widgetType: 'quickLinks', name: 'Reading' });
  const widgetId = widget.id;
  const { link: alpha } = await successful(env, 'QUICK_LINK_ADD', { widgetId,
    link: { title: 'Alpha', url: 'one.example/page' } });
  const { link: beta } = await successful(env, 'QUICK_LINK_ADD', { widgetId,
    link: { title: 'Beta', url: 'https://two.example/' } });
  assert.equal(alpha.url, 'https://one.example/page');
  const duplicate = await env.h.message({ type: 'QUICK_LINK_UPDATE', widgetId, linkId: beta.id, patch: { url: alpha.url, title: 'Ignored' } });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.duplicate, true);
  assert.equal(env.storage.tabspace_state_v1.widgets[0].links[1].title, 'Beta');
  await successful(env, 'QUICK_LINK_UPDATE', { widgetId, linkId: beta.id, patch: { title: 'Revised Beta' } });
  await successful(env, 'QUICK_LINK_REORDER', { widgetId, linkId: beta.id, targetLinkId: alpha.id, position: 'before' });
  await successful(env, 'UPDATE_WIDGET', { widgetId, patch: { name: ' Bookmarks ', config: { visibleRows: 3 } } });
  const restarted = setup({ saved: copy(env.storage.tabspace_state_v1) });
  await restarted.h.initialize();
  assert.equal(restarted.h.state.widgets[0].name, 'Bookmarks');
  assert.equal(restarted.h.state.widgets[0].config.visibleRows, 3);
  assert.deepEqual(copy(restarted.h.state.widgets[0].links.map(link => link.title)), ['Revised Beta', 'Alpha']);
  await successful(restarted, 'QUICK_LINK_DELETE', { widgetId, linkId: alpha.id });
  assert.deepEqual(restarted.storage.tabspace_state_v1.widgets[0].links.map(link => link.id), [beta.id]);
  await successful(restarted, 'DELETE_WIDGET', { widgetId });
  assert.deepEqual(restarted.storage.tabspace_state_v1.widgets, []);
  assert.ok(restarted.storage.tabspace_state_v1.panelOrder.every(item => item.id !== widgetId));
});

test('sedentary timer keeps its deadline on worker restart, but backup and snapshot copies start idle', async () => {
  const env = setup();
  const { widget } = await successful(env, 'CREATE_WIDGET', { widgetType: 'sedentary', name: 'Breaks' });
  const widgetId = widget.id;
  await successful(env, 'SEDENTARY_ACTION', { widgetId, action: 'start' });
  await successful(env, 'UPDATE_WIDGET', { widgetId, patch: { config: { intervalMinutes: 60, soundEnabled: true } } });
  const saved = copy(env.storage.tabspace_state_v1);
  const dueAt = saved.widgets[0].runtime.dueAt;
  const alarm = `tabspace_sedentary_${widgetId}`;
  assert.equal(env.alarms.get(alarm).when, dueAt);
  const { snapshot } = await successful(env, 'CREATE_SNAPSHOT');
  const restarted = setup({ saved, stored: copy(env.storage), session: copy(env.session) });
  await restarted.h.initialize();
  assert.equal(restarted.alarms.get(alarm).when, dueAt);
  await successful(restarted, 'RESTORE_SNAPSHOT', { snapshotId: snapshot.id, workspaceIds: [], includeExtras: true });
  const [existing, restored] = restarted.storage.tabspace_state_v1.widgets;
  assert.equal(existing.runtime.status, 'running');
  assert.equal(restored.runtime.status, 'idle');
  assert.equal(restored.runtime.dueAt, null);
  assert.equal(restored.config.intervalMinutes, 60);
  assert.equal(restarted.alarms.has(`tabspace_sedentary_${restored.id}`), false);
  const fresh = setup();
  await successful(fresh, 'IMPORT_STATE', { payload: saved });
  assert.equal(fresh.storage.tabspace_state_v1.widgets[0].runtime.status, 'idle');
  await successful(restarted, 'DELETE_WIDGET', { widgetId });
  assert.equal(restarted.alarms.has(alarm), false);
  assert.equal(restarted.storage.tabspace_state_v1.widgets[0].id, restored.id);
});

test('manual tag, emoji, position pin and domain tag updates persist independently across navigation and worker boot', async () => {
  const env = setup({ tabs: [live(11, 'https://one.example/', 0, -1)] });
  const tag = { label: 'manual', tone: 'soft' };
  await successful(env, 'IMPORT_STATE', { payload: { domainTagging: { hosts: {
    'one.example': { tag: { label: 'one', tone: 'deep' } },
    'two.example': { tag: { label: 'two', tone: 'subtle' } },
  } } } });
  await successful(env, 'SET_TAB_TAG', { tabId: 11, tag });
  await successful(env, 'SET_TAB_EMOJI', { tabId: 11, emoji: 'pushpin' });
  env.browser.tabs[0].url = 'https://two.example/path';
  await env.listeners.tabUpdated(11, { url: env.browser.tabs[0].url, title: 'New title' },
    { ...env.browser.tabs[0], title: 'New title' });
  await env.flush();
  const restarted = setup({ saved: copy(env.storage.tabspace_state_v1), session: copy(env.session), tabs: copy(env.browser.tabs) });
  await restarted.h.initialize();
  const tab = restarted.h.state.tabs[11];
  assert.deepEqual(copy(tab.manualTag), tag);
  assert.equal(tab.autoTag.label, 'two');
  assert.equal(tab.tagEmoji, 'pushpin');
  await successful(restarted, 'SET_TAB_TAG', { tabId: 11, tag: null });
  await successful(restarted, 'SET_TAB_EMOJI', { tabId: 11, emoji: null });
  const settings = restarted.h.state.settings;
  await successful(restarted, 'UPDATE_SETTINGS', { settings: { ...settings,
    tagRules: settings.tagRules.filter(rule => rule.urlPattern !== 'two.example') } });
  const after = restarted.storage.tabspace_state_v1.tabs[11];
  assert.equal(after.manualTag, null);
  assert.equal(after.autoTag, null);
  assert.equal(after.tagEmoji, null);
  assert.equal(after.url, env.browser.tabs[0].url);
  assert.equal(restarted.storage.tabspace_state_v1.settings.tagRules[0].name, 'one');
});

test('imported settings reapply tag rules to live tabs without changing titles, pins or manual tags', async () => {
  const env = setup({ tabs: [live(11, 'https://rule.example/first', 0, -1),
    live(12, 'https://rule.example/second', 1, -1)] });
  await env.h.initialize();
  const ownTag = { label: 'Manual override', tone: 'medium' };
  await successful(env, 'SET_TAB_TAG', { tabId: 12, tag: ownTag });
  const before = copy(env.storage.tabspace_state_v1);
  await successful(env, 'IMPORT_STATE', { payload: { settings: {
    tagRules: [{ id: 'new-rule', name: 'Imported rule', enabled: true, tone: 'soft', urlPattern: 'rule\\.example' }],
    tagRuleCatalogVersion: before.settings.tagRuleCatalogVersion,
  } } });
  const { tabs } = env.storage.tabspace_state_v1;
  assert.equal(tabs[11].autoTag.label, 'Imported rule');
  assert.equal(tabs[11].url, before.tabs[11].url);
  assert.equal(tabs[11].title, before.tabs[11].title);
  assert.deepEqual(tabs[12].manualTag, ownTag);
  assert.equal(tabs[12].autoTag, null);
});

test('a snapshot restore that stops midway keeps a retryable copy and original after worker restart', async () => {
  const saved = fixture();
  const env = setup({ saved, eventTiming: 'after' });
  const { snapshot } = await successful(env, 'CREATE_SNAPSHOT');
  const source = copy((await successful(env, 'GET_SNAPSHOT', { snapshotId: snapshot.id })).snapshot);
  env.browser.failCreateAt = 1;
  const partial = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: snapshot.id, workspaceIds: ['ws'] });
  assert.equal(partial.ok, false);
  const [workspaceId] = partial.workspaceIds;
  assert.equal(env.createdTabs.length, 1);

  const restarted = setup({ saved: copy(env.storage.tabspace_state_v1), stored: copy(env.storage),
    session: copy(env.session), tabs: copy(env.browser.tabs), groups: copy(env.browser.groups), eventTiming: 'after' });
  await successful(restarted, 'RECOVER_WORKSPACE_TABS', { workspaceId });
  await restarted.lateEvents();
  await restarted.flush();
  const durable = restarted.storage.tabspace_state_v1;
  const recovered = Object.values(durable.tabs).filter(tab => tab.workspaceId === workspaceId);
  assert.equal(recovered.length, 3);
  assert.equal(new Set(recovered.map(tab => tab.url)).size, 3);
  const orig = recovered.find(tab => tab.url === env.createdTabs[0].url);
  assert.equal(orig.tabId, env.createdTabs[0].id);
  assert.equal(restarted.createdTabs.length, 2);
  assert.equal(durable.workspaces.find(ws => ws.id === 'ws').recoveryTabs.length, 3);
  assert.deepEqual(copy((await successful(restarted, 'GET_SNAPSHOT', { snapshotId: snapshot.id })).snapshot), source);
});

for (const saved of [null, [], 'unreadable state']) {
  test(`an invalid stored state root (${JSON.stringify(saved)}) cannot be replaced by browser startup`, async () => {
    const env = setup({ saved, tabs: [live(11, 'https://one.example/', 0, -1)] });
    await assert.rejects(env.h.message({ type: 'GET_STATE' }), /无法读取已保存/);
    assert.deepEqual(env.storage.tabspace_state_v1, saved);
    assert.equal(env.storage.tabspace_snapshots_v1, undefined);
    assert.equal(env.session.tabspace_layout_session, undefined);
  });
}

test('a new-tab page created by manual ungrouped recovery cannot block the rest of the same batch', async () => {
  const saved = looseFixture();
  saved.tabs[1].url = 'chrome://newtab/';
  const env = setup({ saved, eventTiming: 'after' });
  env.browser.loadingNewTab = true;
  await env.h.initialize();
  const result = await successful(env, 'RECOVER_UNGROUPED_TABS');
  assert.equal(result.restored, 3);
  await env.lateEvents();
  assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
});

test('a partially refused cross-window subtree move restores native membership, divider order and tags', async () => {
  const saved = fixture();
  const env = setup({ saved, tabs: Object.values(saved.tabs).map(tab => live(tab.tabId + 10, tab.url, tab.order)),
    groups: [group], windows: [{ id: 10, type: 'normal' }, { id: 20, type: 'normal' }] });
  const { workspace: target } = await successful(env, 'CREATE_WORKSPACE', { name: 'Other window', windowId: 20 });
  const savedPlacement = () => {
    const state = env.storage.tabspace_state_v1;
    return Object.values(state.tabs).map(tab => [tab.tabId, tab.workspaceId, tab.windowId, tab.parentTabId, tab.manualTag]);
  };
  const before = savedPlacement();
  env.browser.refuseMove = [13];
  const failed = await env.h.message({ type: 'MOVE_TAB', tabId: 11, targetWorkspaceId: target.id, targetParentTabId: null });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /未能移动/);
  await env.flush();
  assert.ok(env.browser.tabs.every(tab => tab.windowId === 10 && tab.groupId === group.id));
  assert.deepEqual(savedPlacement(), before);
  assert.deepEqual(rows(env.h), [11, 'line', 12]);

  delete env.browser.refuseMove;
  await successful(env, 'MOVE_TAB', { tabId: 11, targetWorkspaceId: target.id, targetParentTabId: null });
  const state = env.storage.tabspace_state_v1;
  assert.deepEqual(state.workspaces.find(ws => ws.id === 'ws').rootOrder, [
    { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: 12 },
  ]);
  assert.equal(state.tabs[13].parentTabId, 11);
  assert.equal(state.tabs[13].manualTag.label, 'tag3');
  assert.equal(state.tabs[13].windowId, 20);
  const nativeGroup = state.workspaces.find(ws => ws.id === target.id).chromeGroupId;
  assert.ok(env.browser.tabs.filter(tab => [11, 13].includes(tab.id)).every(tab => tab.groupId === nativeGroup && tab.windowId === 20));
});

test('moves to self, descendants, stale rows or foreign parent are rejected without changing the tree', async () => {
  const saved = fixture();
  const env = setup({ saved, tabs: Object.values(saved.tabs).map(tab => live(tab.tabId + 10, tab.url, tab.order)),
    groups: [group], windows: [{ id: 10, type: 'normal' }, { id: 20, type: 'normal' }] });
  const { workspace: target } = await successful(env, 'CREATE_WORKSPACE', { name: 'Other window', windowId: 20 });
  const before = copy(env.storage.tabspace_state_v1);
  for (const details of [
    { targetParentTabId: 11 },
    { targetParentTabId: 13 },
    { targetParentTabId: 999 },
    { targetParentTabId: null, referenceTabId: 13, position: 'before' },
    { targetWorkspaceId: target.id, targetParentTabId: 12 },
  ]) {
    const result = await env.h.message({ type: 'MOVE_TAB', tabId: 11, targetWorkspaceId: 'ws', ...details });
    assert.equal(result.ok, false, JSON.stringify(details));
  }
  await env.flush();
  assert.deepEqual(env.storage.tabspace_state_v1.tabs, before.tabs);
  assert.deepEqual(env.storage.tabspace_state_v1.workspaces, before.workspaces);
  assert.deepEqual(rows(env.h), [11, 'line', 12]);
});

test('explicitly bypassing one failed safety snapshot permits the operation and keeps the error visible', async () => {
  const env = setup({ saved: fixture() }); await env.h.initialize();
  env.h.state.widgets.push({ id: 'large', type: 'quickLinks', links: [], name: 'x'.repeat(1100000) });
  const blocked = await env.h.message({ type: 'DELETE_WORKSPACE', workspaceId: 'ws' });
  assert.equal(blocked.snapshotBlocked, true); assert.ok(env.h.state.workspaces.some(ws => ws.id === 'ws'));
  const continued = await env.h.message({ type: 'DELETE_WORKSPACE', workspaceId: 'ws', skipSafetySnapshot: true });
  assert.equal(continued.ok, true); assert.equal(env.h.state.workspaces.some(ws => ws.id === 'ws'), false);
  assert.match((await env.h.message({ type: 'GET_STATE' })).state.snapshotError, /空间不足/);
});

test('restored batches preserve interleaved panel order and global settings are independently selectable', async () => {
  const env = setup({ saved: fixture() }); await env.h.initialize();
  env.h.state.workspaces[0].todosEnabled = true;
  env.h.state.workspaces[0].collapsed = true; env.h.state.workspaces[0].activeTab = 'todos';
  env.h.state.widgets = [{ id: 'links', type: 'quickLinks', name: '入口', color: 'blue', config: { visibleRows: 2, showLabels: true }, links: [], createdAt: 1, updatedAt: 1 }];
  env.h.state.panelOrder = [{ kind: 'widget', id: 'links' }, { kind: 'workspace', id: 'ws' }, { kind: 'ungrouped', id: 'ungrouped' }];
  env.h.state.settings.theme = 'dark';
  env.h.state.domainTagging = { hosts: { 'example.test': { tag: { label: '历史标签', tone: 'soft' } } } };
  const { snapshot } = await env.h.message({ type: 'CREATE_SNAPSHOT' });
  env.h.state.settings.theme = 'light'; env.h.state.settings.deepseekApiKey = 'live-secret'; env.h.state.domainTagging = { hosts: {} };
  const first = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: snapshot.id, workspaceIds: ['ws'], includeWidgets: true });
  assert.equal(first.ok, true); assert.equal(env.h.state.settings.theme, 'light');
  assert.deepEqual(copy(env.h.state.panelOrder.slice(-2).map(item => item.kind)), ['widget', 'workspace']);
  const copied = env.h.state.workspaces.find(ws => ws.id === first.workspaceIds[0]);
  assert.equal(copied.todosEnabled, true);
  assert.equal(copied.collapsed, true); assert.equal(copied.activeTab, 'todos');
  const count = env.h.state.workspaces.length;
  const settingsOnly = await env.h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: snapshot.id, workspaceIds: [], restoreSettings: true });
  assert.equal(settingsOnly.ok, true); assert.equal(env.h.state.workspaces.length, count);
  assert.equal(env.h.state.settings.theme, 'dark'); assert.equal(env.h.state.settings.deepseekApiKey, 'live-secret');
  assert.equal(env.h.state.settings.tagRules[0].name, '历史标签');
  assert.equal(env.h.state.settings.tagRules[0].protectFromCleanup, true);
});

test('restoring the same request after a worker restart resumes its existing batch without duplicate copies', async () => {
  const env = setup({ saved: fixture() }); await env.h.initialize();
  const { snapshot } = await env.h.message({ type: 'CREATE_SNAPSHOT' });
  const request = { type: 'RESTORE_SNAPSHOT', snapshotId: snapshot.id, workspaceIds: ['ws'], requestId: 'durable-request' };
  env.browser.failCreateAt = 1;
  const partial = await env.h.message(request); assert.equal(partial.ok, false); assert.equal(env.createdTabs.length, 1);
  const restarted = setup({ saved: copy(env.storage.tabspace_state_v1), stored: copy(env.storage), tabs: copy(env.browser.tabs), groups: copy(env.browser.groups), session: copy(env.session) });
  await restarted.h.initialize();
  const result = await restarted.h.message(request); assert.equal(result.ok, true);
  assert.deepEqual(copy(result.workspaceIds), copy(partial.workspaceIds));
  assert.equal(restarted.h.state.workspaces.filter(ws => ws.name.includes('恢复副本')).length, 1);
  const nativeCount = restarted.browser.tabs.length;
  assert.equal((await restarted.h.message(request)).ok, true);
  assert.equal(restarted.browser.tabs.length, nativeCount);
});

test('snapshot import adds recovery points without changing live workspaces, rules or opening tabs', async () => {
  const env = setup({ saved: fixture() }); await env.h.initialize();
  const { snapshot } = await env.h.message({ type: 'CREATE_SNAPSHOT' });
  const source = (await env.h.message({ type: 'GET_SNAPSHOT', snapshotId: snapshot.id })).snapshot;
  const before = copy(env.h.state), tabCount = env.createdTabs.length;
  const imported = { ...copy(source), id: 'external-point', createdAt: 1 };
  assert.equal((await env.h.message({ type: 'IMPORT_SNAPSHOT_BACKUP', snapshots: [imported] })).added, 1);
  assert.equal((await env.h.message({ type: 'IMPORT_SNAPSHOT_BACKUP', snapshots: [imported] })).added, 0);
  assert.deepEqual(copy(env.h.state.workspaces), before.workspaces);
  assert.deepEqual(copy(env.h.state.settings), before.settings); assert.equal(env.createdTabs.length, tabCount);
  const backup = await env.h.message({ type: 'EXPORT_SNAPSHOT_BACKUP' });
  assert.equal(backup.data.format, 'tabspace-full-backup');
  assert.ok(backup.data.history.snapshots.some(s => s.id === 'external-point'));
});

function splitGroups() {
  const saved = fixture();
  saved.workspaces.push({ ...saved.workspaces[0], id: 'other', chromeGroupId: 8, rootOrder: [] });
  for (const t of Object.values(saved.tabs)) {
    saved.tabs[t.tabId + 3] = { ...t, tabId: t.tabId + 3, order: t.order + 3, workspaceId: 'other',
      parentTabId: t.parentTabId && t.parentTabId + 3 };
  }
  return { saved, windows: [{ id: 1, type: 'normal' }], session: { tabspace_layout_session: true },
    groups: [7, 8].map(id => ({ ...group, id, windowId: 1 })),
    tabs: Object.values(saved.tabs).map(t => live(t.tabId, t.url, t.order,
      t.tabId === 2 ? 7 : t.tabId === 5 ? 8 : -1, 1)) };
}

for (const reload of [false, true]) test('simultaneous native group collapse preserves verified membership on ' +
  (reload ? 'reload' : 'worker wake'), async () => {
  const input = splitGroups();
  if (reload) input.session = {};
  const env = setup(input);
  await env.h.initialize();
  assert.equal(env.storage.tabspace_state_v1.tabs[3].parentTabId, 1);
  assert.equal(env.storage.tabspace_state_v1.tabs[1].workspaceId, 'ws');
  assert.equal(env.storage.tabspace_state_v1.tabs[6].workspaceId, 'other');
  assert.equal(env.storage.tabspace_state_v1.tabs[6].pendingChromeGrouping, true);
  assert.equal(env.storage.tabspace_state_v1.tabs[6].manualTag.label, input.saved.tabs[6].manualTag.label);
  const wake = setup({ ...input, saved: env.storage.tabspace_state_v1, session: env.session });
  await wake.h.initialize();
  await wake.listeners.onAlarm({ name: 'tabspace_recover_workspaces' });
  assert.deepEqual(wake.browser.tabs.map(t => t.groupId), [7,7,7,8,8,8]);
  assert.equal(wake.createdTabs.length, 0);
  assert.equal(wake.h.state.tabs[3].parentTabId, 1);
});

test('a single native ungroup or a different URL never authorizes batch repair', async () => {
  for (const change of [input => { input.tabs[3].groupId = 8; }, input => { input.tabs[3].url += 'changed'; }]) {
    const input = splitGroups();
    change(input);
    const env = setup(input);
    await env.h.initialize();
    assert.equal(env.h.state.tabs[1].workspaceId, null);
    assert.equal(env.h.state.tabs[1].pendingChromeGrouping, undefined);
  }
});

test('invalid saved layout cannot be replaced by an empty sync', async () => {
  for (const bad of [{ tabs: [] }, { workspaces: {} }, { tabs: null }]) {
    const saved = { ...fixture(), ...bad };
    const env = setup({ saved });
    await assert.rejects(env.h.initialize(), /无法读取/);
    assert.deepEqual(env.storage.tabspace_state_v1, saved);
  }
});

test('legacy data enables todos and closing with completed items or images requires confirmation', async () => {
  const saved = fixture();
  const ws = saved.workspaces[0];
  ws.activeTab = 'todos';
  saved.workspaces.push(
    { ...ws, id: 'done', todos: [{ id: 'task', title: '已完成', completed: true }] },
    { ...ws, id: 'images', stashedImages: [{ id: 'img' }] },
  );
  const { h } = setup({ saved });
  await h.initialize();
  const get = id => h.state.workspaces.find(w => w.id === id);
  assert.equal(get('ws').todosEnabled, false);
  assert.equal(get('ws').activeTab, 'tree');
  for (const workspaceId of ['done', 'images']) {
    assert.equal(get(workspaceId).todosEnabled, true);
    const result = await h.message({ type: 'UPDATE_WORKSPACE', workspaceId, patch: { todosEnabled: false, activeTab: 'tree' } });
    assert.equal(result.ok, false);
    assert.equal(get(workspaceId).activeTab, 'todos');
    assert.equal(get(workspaceId).todosEnabled, true);
  }
  const confirmed = await h.message({ type: 'UPDATE_WORKSPACE', workspaceId: 'images', confirmHideTodos: true, patch: { todosEnabled: false } });
  assert.equal(confirmed.ok, true);
  assert.equal(get('images').todosEnabled, false);
  assert.equal(get('images').activeTab, 'tree');
  assert.equal(get('images').stashedImages[0].id, 'img');
  assert.equal(get('done').todos[0].completed, true);
  await h.message({ type: 'DELETE_TODO', workspaceId: 'done', todoId: 'task' });
  assert.equal(get('done').todosEnabled, true);
  const off = await h.message({ type: 'UPDATE_WORKSPACE', workspaceId: 'done', patch: { todosEnabled: false } });
  assert.equal(off.ok, true);
  assert.equal(get('done').activeTab, 'tree');
  assert.equal(get('done').todosEnabled, false);
  await h.message({ type: 'UNDO' });
  assert.equal(get('done').todosEnabled, true);
  assert.equal(get('done').activeTab, 'todos');
  await h.message({ type: 'REDO' });
  assert.equal(get('done').todosEnabled, false);
  assert.equal(get('done').activeTab, 'tree');
});

test('confirmed hide preserves items and visibility across undo, redo, restart and snapshot recovery', async () => {
  const saved = fixture();
  const todo = { id: 'todo', title: '选题', completed: false };
  Object.assign(saved.workspaces[0], { activeTab: 'todos', todos: [todo] });
  const { h, storage } = setup({ saved });
  await h.initialize();
  const ws = () => h.state.workspaces.find(w => w.id === 'ws');
  const result = await h.message({ type: 'UPDATE_WORKSPACE', workspaceId: 'ws', confirmHideTodos: true, patch: { todosEnabled: false } });
  assert.equal(result.ok, true);
  assert.equal(ws().todosEnabled, false);
  assert.equal(ws().activeTab, 'tree');
  await h.message({ type: 'UNDO' });
  assert.equal(ws().todosEnabled, true);
  assert.equal(ws().activeTab, 'todos');
  await h.message({ type: 'REDO' });
  assert.equal(ws().todosEnabled, false);
  const restarted = setup({ saved: storage.tabspace_state_v1 });
  await restarted.h.initialize();
  const loaded = restarted.h.state.workspaces.find(w => w.id === 'ws');
  assert.equal(loaded.todosEnabled, false);
  assert.deepEqual(copy(loaded.todos), [todo]);
  const { snapshot } = await h.message({ type: 'CREATE_SNAPSHOT' });
  const restore = await h.message({ type: 'RESTORE_SNAPSHOT', snapshotId: snapshot.id, workspaceIds: ['ws'] });
  const restored = h.state.workspaces.find(w => w.id === restore.workspaceIds[0]);
  assert.equal(restored.todosEnabled, false);
  assert.equal(restored.activeTab, 'tree');
  assert.equal(restored.todos[0].title, todo.title);
});

test('late native grouping cannot claim an ungrouped child reopened by recovery', async () => {
  const env = setup({ saved: looseFixture(), groups: [group], tabs: [live(11, 'https://other.test/', 0)] });
  await env.h.initialize();
  assert.equal((await env.h.message({ type: 'RECOVER_UNGROUPED_TABS' })).restored, 3);
  const child = env.browser.tabs.find(t => t.id === 101);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
  child.groupId = group.id;
  await env.listeners.tabUpdated(child.id, { groupId: group.id }, copy(child));
  assert.equal(env.h.state.tabs[101].workspaceId, null);
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
  assert.equal(child.groupId, -1);
});

test('late native grouping during batch recovery cannot steal an adopted workspace child', async () => {
  const env = setup({ saved: fixture(), groups: [{ ...group, title: '其他' }], tabs: [live(11, 'https://other.test/', 0)] });
  await env.h.initialize();
  env.browser.beforeCreate = async () => {
    const child = env.browser.tabs.find(t => t.id === 101);
    if (!child) return;
    child.groupId = group.id;
    await env.listeners.tabUpdated(child.id, { groupId: group.id }, copy(child));
  };
  assert.equal((await env.h.message({ type: 'RECOVER_WORKSPACE_TABS', workspaceId: 'ws' })).restored, 3);
  const ws = env.h.state.workspaces.find(ws => ws.id === 'ws');
  assert.equal(env.h.state.tabs[101].workspaceId, 'ws');
  assert.equal(env.h.state.tabs[101].parentTabId, 100);
  assert.equal(env.browser.tabs.find(t => t.id === 101).groupId, ws.chromeGroupId);
  assert.equal(env.browser.tabs.find(t => t.id === 11).groupId, group.id);
});

for (const first of ['group', 'tab']) {
  test(`a freshly opened link can join a brand new native group immediately (${first} first)`, async () => {
    const env = setup({ saved: setup().h.initial(), tabs: [live(11, 'https://a.test/', 0, -1)] });
    await env.h.initialize();
    const child = { ...live(12, 'https://link.test/', 1, -1), openerTabId: 11 };
    env.browser.tabs.push(child);
    await env.listeners.tabCreated(copy(child));
    assert.equal(env.h.state.tabs[12].parentTabId, 11);
    env.browser.groups.push(copy(group));
    child.groupId = group.id;
    if (first === 'group') await env.listeners.groupCreated(group);
    await env.listeners.tabUpdated(12, { groupId: group.id }, copy(child));
    if (first === 'tab') await env.listeners.groupCreated(group);
    assert.equal(child.groupId, group.id);
    assert.equal(env.h.state.tabs[12].workspaceId, env.h.state.workspaces.find(w => w.chromeGroupId === group.id).id);
    assert.equal(env.h.state.tabs[12].parentTabId, null);
    assert.equal(env.h.state.tabs[11].workspaceId, null);
  });
}

async function aiCleanupBatch() {
  const expectedUrls = { 1: 'https://docs.test/page?a=1', 2: 'https://read.test/b#section' };
  const env = setup({ tabs: [live(1, expectedUrls[1], 0, -1), live(2, expectedUrls[2], 1, -1)] });
  await env.h.initialize();
  const execute = (patch = {}) => env.h.message({ type: 'EXECUTE_WORKSPACE_CLEANUP', workspaceId: null,
    windowId: 10, tabIds: [1, 2], expectedUrls, aiActions: { 1: 'close', 2: 'close' }, ...patch });
  return { env, execute, expectedUrls };
}

for (const [patch, reason] of [
  [{ pinned: true }, /浏览器.*固定/], [{ pendingUrl: 'https://next.test/' }, /正在跳转/],
  [{ groupId: 33 }, /分组.*变化/], [{ active: true }, /正在浏览/], [{ audible: true }, /播放声音/],
  [{ windowId: 20 }, /其他窗口/], [{ url: 'https://read.test/b#changed' }, /网址.*变化/],
]) {
  test('AI cleanup rejects the whole selection on live change: ' + Object.keys(patch)[0], async () => {
    const { env, execute } = await aiCleanupBatch();
    Object.assign(env.browser.tabs[1], patch);
    const before = copy(env.h.state.widgets);
    const result = await execute();
    assert.equal(result.ok, false);
    assert.equal(result.closedCount, 0);
    assert.match(result.error, reason);
    assert.match(result.error, /第 2 个.*未关闭.*重新预览/);
    assert.doesNotMatch(result.error, /已保存|https?:|\.test/);
    assert.equal(result.snapshotBlocked, undefined);
    assert.deepEqual(env.browser.tabs.map(t => t.id), [1, 2]);
    assert.deepEqual(copy(env.h.state.widgets), before);
    assert.deepEqual(Object.keys(env.storage.tabspace_state_v1.tabs), ['1', '2']);
  });
}

test('AI cleanup rejects missing URL evidence and unsupported actions without any partial close', async () => {
  const { env, execute } = await aiCleanupBatch();
  for (const [patch, reason] of [[{ expectedUrls: undefined }, /缺少.*网址/],
    [{ aiActions: { 1: 'close', 2: 'delete' } }, /处理方式/], [{ aiActions: { 1: 'close' } }, /处理方式/],
    [{ aiActions: { 1: 'close', 2: 'archive' } }, /处理方式/], [{ aiActions: { 1: 'close', 2: 'later' } }, /处理方式/]]) {
    const result = await execute(patch);
    assert.equal(result.ok, false);
    assert.match(result.error, reason);
    assert.deepEqual(env.browser.tabs.map(t => t.id), [1, 2]);
    assert.equal(env.h.state.widgets.length, 0);
  }
});

test('AI cleanup closes only selected pages once without adding links', async () => {
  const { env, execute } = await aiCleanupBatch();
  const before = copy(env.h.state.widgets);
  const result = await execute({ tabIds: [2, 2] });
  assert.equal(result.ok, true);
  assert.equal(result.closedCount, 1);
  assert.deepEqual(env.browser.tabs.map(t => t.id), [1]);
  assert.deepEqual(copy(env.h.state.widgets), before);
  assert.deepEqual(copy(env.storage.tabspace_state_v1.widgets), before);
});

test('AI cleanup identifies protected or missing pages without revealing page data', async () => {
  const { env, execute } = await aiCleanupBatch();
  env.h.state.tabs[2].manualTag = { label: 'private', tone: 'soft' };
  assert.match((await execute()).error, /标记/);
  env.h.state.tabs[2].manualTag = null;
  env.h.state.tabs[1].parentTabId = 2;
  assert.match((await execute()).error, /子标签/);
  env.h.state.tabs[1].parentTabId = null;
  env.h.state.settings.aiExcludedSites = 'read.test';
  assert.match((await execute()).error, /排除/);
  env.browser.tabs.pop();
  const result = await execute();
  assert.match(result.error, /找不到.*未关闭/);
  assert.doesNotMatch(result.error, /private|read\.test/);
  assert.deepEqual(env.browser.tabs.map(t => t.id), [1]);
  assert.equal(env.h.state.widgets.length, 0);
});

test('AI cleanup reports exact counts when the browser refuses part of a batch', async () => {
  const { env, execute } = await aiCleanupBatch();
  env.browser.refuseClose = [2];
  const result = await execute();
  assert.equal(result.ok, false);
  assert.equal(result.closedCount, 1);
  assert.match(result.error, /已关闭 1 个.*1 个.*未关闭/);
  assert.deepEqual(env.browser.tabs.map(t => t.id), [2]);
});

test('AI cleanup distinguishes a failed final save from a failure before closing', async () => {
  const { env, execute } = await aiCleanupBatch();
  env.browser.failStateSave = true;
  const result = await execute();
  assert.equal(result.ok, false);
  assert.equal(result.closedCount, 2);
  assert.match(result.error, /已关闭 2 个.*工作区.*保存失败.*重试保存/);
  assert.deepEqual(env.browser.tabs, []);
});

async function wakeWithExternalLink({ openerTabId, duplicate = false }) {
  const saved = fixture();
  saved.settings.dedupEnabled = duplicate;
  const url = duplicate ? saved.tabs[2].url : 'https://external.test/';
  const link = { ...live(4, url, 3, -1, 1), active: true, openerTabId };
  const env = setup({ saved, session: { tabspace_layout_session: true, tabspace_recent_tabs_v2: { mru: { 1: [1, 2] } } },
    windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }],
    tabs: [...[1, 3, 2].map((id, index) => live(id, saved.tabs[id].url, index, 7, 1)), link] });
  await env.listeners.tabCreated({ ...link, url: '', pendingUrl: url });
  return { env, link };
}

for (const openerTabId of [1, undefined]) {
  test(`external link waking the worker inherits the active branch (opener ${openerTabId})`, async () => {
    const { env, link } = await wakeWithExternalLink({ openerTabId });
    const { tabs } = env.h.state;
    assert.equal(tabs[4].parentTabId, 1);
    assert.equal(tabs[4].workspaceId, 'ws');
    assert.equal(link.groupId, 7);
    assert.equal(tabs[1].collapsed, false);
    assert.ok(tabs[4].order < tabs[3].order);
    assert.deepEqual(rows(env.h), [1, 'line', 2]);
  });
}

test('an external link waking the worker still reuses a duplicate in the source workspace', async () => {
  const { env } = await wakeWithExternalLink({ duplicate: true });
  assert.ok(env.h.state.tabs[2]);
  assert.ok(!env.h.state.tabs[4]);
  assert.ok(!env.browser.tabs.some(tab => tab.id === 4));
});

for (const timing of ['created', 'update-first', 'delayed-url', 'wake', 'ambiguous']) {
  test(`manual recovery in another window cannot claim a foreground link under an active child (${timing})`, async () => {
    const saved = fixture();
    const url = 'https://chrome.google.com/webstore/devconsole/example/edit/status';
    saved.ungroupedRecoveryTabs = (timing === 'ambiguous' ? [98, 99] : [99]).map(windowId => ({
      ...saved.tabs[2], tabId: -windowId, windowId, workspaceId: null, url, restoreOnStartup: false,
    }));
    const tabs = [1, 3, 2].map((id, index) => ({ ...live(id, saved.tabs[id].url, index, 7, 1), active: id === 3 }));
    const env = setup({ saved, tabs, session: { tabspace_layout_session: true, tabspace_recent_tabs_v2: { mru: { 1: [3, 1] } } },
      windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }] });
    if (timing !== 'wake') await env.h.initialize();
    const link = { ...live(4, '', 3, -1, 1), active: true, pendingUrl: timing === 'delayed-url' ? '' : url };
    tabs[1].active = false;
    tabs.push(link);
    const load = async () => {
      Object.assign(link, { url, pendingUrl: undefined });
      await env.listeners.tabUpdated(4, { url }, copy(link));
    };
    if (timing === 'update-first') await load();
    await env.listeners.tabCreated(copy(link));
    if (timing !== 'update-first') await load();
    await env.flush();
    for (const state of [env.h.state, env.storage.tabspace_state_v1]) {
      assert.equal(state.tabs[4].parentTabId, 3);
      assert.equal(state.tabs[4].workspaceId, 'ws');
      assert.equal(state.tabs[3].parentTabId, 1);
      assert.equal(state.tabs[4].manualTag, null);
      assert.equal(state.ungroupedRecoveryTabs.length, timing === 'ambiguous' ? 2 : 1);
      assert.ok(state.ungroupedRecoveryTabs.every(t => t.url === url && t.windowId !== 1 && t.restoreOnStartup === false));
    }
    assert.equal(link.groupId, 7);
    assert.equal(env.createdTabs.length, 0);
  });
}

for (const kind of ['automatic', 'reopened-window', 'background']) {
  test(`matching ungrouped pages still recover saved metadata (${kind})`, async () => {
    const saved = fixture();
    const url = 'https://example.test/restore';
    saved.ungroupedRecoveryTabs = [{ ...saved.tabs[2], tabId: -1, windowId: 99,
      workspaceId: null, url, restoreOnStartup: kind === 'automatic' }];
    const tabs = [1, 3, 2].map((id, index) => live(id, saved.tabs[id].url, index, 7, 1));
    const env = setup({ saved, tabs, session: { tabspace_layout_session: true },
      windows: [{ id: 1, type: 'normal' }], groups: [{ ...group, id: 7, windowId: 1 }] });
    await env.h.initialize();
    const windowId = kind === 'reopened-window' ? 2 : 1;
    if (windowId === 2) {
      env.browser.windows.push({ id: 2, type: 'normal' });
      await env.listeners.windowCreated(env.browser.windows[1]);
    }
    const link = { ...live(4, url, 3, -1, windowId), active: kind !== 'background' };
    tabs.push(link);
    await env.listeners.tabCreated(copy(link));
    assert.equal(env.h.state.tabs[4].manualTag.label, 'tag2');
    assert.equal(env.h.state.ungroupedRecoveryTabs, undefined);
    assert.equal(env.createdTabs.length, 0);
  });
}
