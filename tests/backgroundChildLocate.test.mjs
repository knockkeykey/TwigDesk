import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const scrollBundle = await build({
  stdin: {
    contents: `export { computeContextualLocateScroll, computeGentleLocateScroll } from './sidepanel/locateScroll';`,
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});

const { computeContextualLocateScroll, computeGentleLocateScroll } = await import(
  `data:text/javascript;base64,${Buffer.from(scrollBundle.outputFiles[0].text).toString('base64')}`
);

test('computeContextualLocateScroll keeps a parent and child together with minimal movement', () => {
  const plan = computeContextualLocateScroll({
    containerTop: 100,
    containerBottom: 500,
    containerClientHeight: 400,
    containerScrollHeight: 1400,
    containerScrollTop: 260,
    headerBottom: 140,
    headerHeight: 40,
    parentTop: 460,
    parentBottom: 496,
    rowTop: 502,
    rowBottom: 538,
    rowHeight: 36,
  });
  assert.equal(plan.shouldScroll, true);
  assert.equal(plan.targetScrollTop, 298, 'should move only enough to reveal the child while keeping the parent visible');
});

test('computeContextualLocateScroll prioritizes the child when parent and child cannot fit', () => {
  const plan = computeContextualLocateScroll({
    containerTop: 100,
    containerBottom: 220,
    containerClientHeight: 120,
    containerScrollHeight: 1400,
    containerScrollTop: 260,
    headerBottom: 100,
    headerHeight: 0,
    parentTop: 80,
    parentBottom: 116,
    rowTop: 230,
    rowBottom: 266,
    rowHeight: 36,
  });
  assert.equal(plan.shouldScroll, true);
  const childTopAfterScroll = 230 + (260 - plan.targetScrollTop);
  assert.ok(childTopAfterScroll >= 100 && childTopAfterScroll + 36 <= 220, 'child should remain fully visible');
});

const bgSource = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const bgBundle = await build({
  stdin: {
    contents: bgSource + `\nglobalThis.harness = {
      get state() { return state; },
      setState(next) { state = next; initPromise = Promise.resolve(); trackedWindowIds.add(1); },
      initial: createInitialState,
    };`,
    resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'iife',
});

function setupBackground({
  workspaceId = 'ws',
  workspaceCollapsed = false,
  workspaceActiveTab = 'tree',
  ungroupedCollapsed = false,
  ungroupedActiveTab = 'tree',
  parentActive = true,
  parentCollapsed = false,
  ancestorCollapsed = false,
  autoLocateOnBackgroundChild = true,
  dedupEnabled = false,
} = {}) {
  let onCreated;
  let onNavigationTarget;
  const broadcasts = [];
  const liveTabs = new Map();
  const event = { addListener() {} };
  const api = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? event : async () => undefined });

  const chrome = {
    runtime: new Proxy({
      sendMessage: async (msg) => { broadcasts.push(msg); return undefined; },
    }, {
      get: (target, key) => (key in target ? target[key] : String(key).startsWith('on') ? event : async () => undefined),
    }),
    windows: api,
    alarms: api,
    notifications: api,
    sidePanel: api,
    webNavigation: {
      onCommitted: event,
      onCreatedNavigationTarget: { addListener(fn) { onNavigationTarget = fn; } },
    },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: {
      ...api,
      onCreated: { addListener(fn) { onCreated = fn; } },
      onUpdated: event,
      onRemoved: event,
      onActivated: event,
      onMoved: event,
      onAttached: event,
      onDetached: event,
      get: async (id) => (liveTabs.has(id) ? { ...liveTabs.get(id) } : null),
      query: async () => [...liveTabs.values()],
      update: async () => ({}),
      remove: async (id) => { liveTabs.delete(id); },
      group: async () => 7,
      ungroup: async () => undefined,
    },
    tabGroups: {
      ...api,
      get: async (id) => ({ id, windowId: 1 }),
      onCreated: event,
      onUpdated: event,
      onRemoved: event,
      onMoved: event,
    },
  };

  const context = vm.createContext({
    chrome,
    console,
    URL,
    setTimeout() { return 1; },
    clearTimeout() {},
  });
  vm.runInContext(bgBundle.outputFiles[0].text, context);
  const h = context.harness;
  const state = h.initial();
  state.settings.autoLocateOnBackgroundChild = autoLocateOnBackgroundChild;
  state.settings.dedupEnabled = dedupEnabled;
  state.expansionWindowIds = [1];
  state.expandedWorkspaceIds = [];

  const rootTab = {
    tabId: 1,
    parentTabId: null,
    order: 0,
    workspaceId,
    windowId: 1,
    title: 'Root',
    url: 'https://example.com/root',
    active: !ancestorCollapsed && parentActive && false,
    collapsed: ancestorCollapsed,
    discarded: false,
    audible: false,
    muted: false,
    autoTag: null,
    manualTag: null,
    openedExternally: false,
  };
  const parentTab = {
    tabId: 2,
    parentTabId: ancestorCollapsed ? 1 : null,
    order: 1,
    workspaceId,
    windowId: 1,
    title: 'Parent',
    url: 'https://example.com/parent',
    active: parentActive,
    collapsed: parentCollapsed,
    discarded: false,
    audible: false,
    muted: false,
    autoTag: null,
    manualTag: null,
    openedExternally: false,
  };
  const existingDupTab = {
    tabId: 3,
    parentTabId: null,
    order: 2,
    workspaceId,
    windowId: 1,
    title: 'Existing Target',
    url: 'https://example.com/target',
    active: false,
    collapsed: false,
    discarded: false,
    audible: false,
    muted: false,
    autoTag: null,
    manualTag: null,
    openedExternally: false,
  };
  state.tabs = { 1: rootTab, 2: parentTab, 3: existingDupTab };
  for (const t of Object.values(state.tabs)) {
    liveTabs.set(t.tabId, { id: t.tabId, windowId: 1, url: t.url, title: t.title, active: t.active, groupId: workspaceId ? 7 : -1 });
  }

  if (workspaceId) {
    state.workspaces = [{
      id: workspaceId,
      name: '工作区',
      color: 'blue',
      chromeGroupId: 7,
      windowId: 1,
      collapsed: workspaceCollapsed,
      activeTab: workspaceActiveTab,
      todos: [],
      dividers: [],
      rootOrder: [{ kind: 'tab', tabId: 1 }, { kind: 'tab', tabId: 2 }, { kind: 'tab', tabId: 3 }],
      createdAt: 1,
      updatedAt: 1,
    }];
    if (!workspaceCollapsed) state.expandedWorkspaceIds.push(workspaceId);
  } else {
    state.workspaces = [];
    if (!ungroupedCollapsed) state.expandedWorkspaceIds.push('ungrouped:1');
    if (ungroupedActiveTab !== 'tree') {
      state.defaultWorkspaces = [{
        id: 'ungrouped:1',
        name: '未分组',
        color: 'blue',
        chromeGroupId: null,
        windowId: 1,
        collapsed: false,
        activeTab: ungroupedActiveTab,
        todosEnabled: true,
        todos: [],
        dividers: [],
        rootOrder: [],
        createdAt: 1,
        updatedAt: 1,
      }];
    }
  }

  h.setState(state);

  return {
    h,
    broadcasts,
    locateEvents: () => broadcasts.filter((e) => e?.type === 'LOCATE_TAB_EFFECT'),
    createTab: async (tab) => {
      liveTabs.set(tab.id, { ...tab });
      await onCreated({ ...tab });
    },
    navigationTarget: async (details) => {
      await onNavigationTarget(details);
    },
  };
}

// ==================== Viewport / Scroll Math Tests ====================

test('computeGentleLocateScroll skips scroll when row is already fully visible below sticky header', () => {
  const plan = computeGentleLocateScroll({
    containerTop: 100,
    containerBottom: 700,
    containerClientHeight: 600,
    containerScrollHeight: 2000,
    containerScrollTop: 400,
    headerBottom: 140,
    headerHeight: 40,
    rowTop: 220,
    rowBottom: 256,
    rowHeight: 36,
  });
  assert.equal(plan.visible, true);
  assert.equal(plan.shouldScroll, false);
  assert.equal(plan.targetScrollTop, 400);
});

test('computeGentleLocateScroll scrolls when row is partially obscured by sticky workspace header', () => {
  const plan = computeGentleLocateScroll({
    containerTop: 100,
    containerBottom: 700,
    containerClientHeight: 600,
    containerScrollHeight: 2000,
    containerScrollTop: 400,
    headerBottom: 140,
    headerHeight: 40,
    rowTop: 120,
    rowBottom: 156,
    rowHeight: 36,
  });
  assert.equal(plan.visible, false);
  assert.equal(plan.shouldScroll, true);
  assert.ok(plan.targetScrollTop < 400, 'should scroll upward to uncover the row');
  // After scrolling to targetScrollTop, the row should land ~35% below the 40px header
  const newRowTop = 120 + (400 - plan.targetScrollTop);
  assert.ok(newRowTop >= 140 + 150 && newRowTop <= 140 + 220, `expected upper-middle landing, got ${newRowTop}`);
});

test('computeGentleLocateScroll scrolls down into upper-middle when row is below viewport', () => {
  const plan = computeGentleLocateScroll({
    containerTop: 100,
    containerBottom: 700,
    containerClientHeight: 600,
    containerScrollHeight: 2500,
    containerScrollTop: 0,
    headerBottom: 1240,
    headerHeight: 40,
    rowTop: 1280,
    rowBottom: 1316,
    rowHeight: 36,
  });
  assert.equal(plan.visible, false);
  assert.equal(plan.shouldScroll, true);
  const newRowTop = 1280 - plan.targetScrollTop;
  // Should sit below the 40px sticky header in the upper-middle so children below are visible
  assert.ok(newRowTop >= 140 + 150 && newRowTop <= 140 + 220, `expected upper-middle landing, got ${newRowTop}`);
});

test('computeGentleLocateScroll clamps targetScrollTop to [0, maxScroll]', () => {
  const nearTop = computeGentleLocateScroll({
    containerTop: 100,
    containerBottom: 700,
    containerClientHeight: 600,
    containerScrollHeight: 1500,
    containerScrollTop: 300,
    headerBottom: 140,
    headerHeight: 40,
    rowTop: -150,
    rowBottom: -114,
    rowHeight: 36,
  });
  assert.equal(nearTop.targetScrollTop, 0);
  assert.equal(nearTop.shouldScroll, true);

  const nearBottom = computeGentleLocateScroll({
    containerTop: 100,
    containerBottom: 700,
    containerClientHeight: 600,
    containerScrollHeight: 1000,
    containerScrollTop: 0,
    headerBottom: 940,
    headerHeight: 40,
    rowTop: 950,
    rowBottom: 986,
    rowHeight: 36,
  });
  assert.equal(nearBottom.targetScrollTop, 400);
  assert.equal(nearBottom.shouldScroll, true);
});

// ==================== Background Trigger Tests ====================

test('background child from active parent broadcasts gentle locate for parent tab', async () => {
  const env = setupBackground();
  await env.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    openerTabId: 2,
    url: 'https://example.com/child',
    title: 'Child',
    groupId: 7,
  });

  const events = env.locateEvents();
  assert.equal(events.length, 1);
  assert.deepEqual({ ...events[0] }, {
    type: 'LOCATE_TAB_EFFECT',
    tabId: 2,
    workspaceId: 'ws',
    windowId: 1,
    mode: 'gentle',
    revealed: false,
  });
});

test('background child expands collapsed workspace and switches from todos to tree', async () => {
  const env = setupBackground({ workspaceCollapsed: true, workspaceActiveTab: 'todos' });
  await env.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    openerTabId: 2,
    url: 'https://example.com/child',
    title: 'Child',
    groupId: 7,
  });

  const ws = env.h.state.workspaces[0];
  assert.equal(ws.collapsed, false);
  assert.equal(ws.activeTab, 'tree');
  const events = env.locateEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].tabId, 2);
  assert.equal(events[0].mode, 'gentle');
  assert.equal(events[0].revealed, true);
});

test('background child expands collapsed ungrouped card and switches from todos to tree', async () => {
  const env = setupBackground({
    workspaceId: null,
    ungroupedCollapsed: true,
    ungroupedActiveTab: 'todos',
  });
  await env.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    openerTabId: 2,
    url: 'https://example.com/child',
    title: 'Child',
    groupId: -1,
  });

  assert.equal(env.h.state.expandedWorkspaceIds.includes('ungrouped:1'), true);
  assert.equal(env.h.state.defaultWorkspaces[0].activeTab, 'tree');
  const events = env.locateEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].tabId, 2);
  assert.equal(events[0].workspaceId, null);
  assert.equal(events[0].revealed, true);
});

test('collapsed strict ancestor marks revealed=true, while only parent self-collapse marks revealed=false', async () => {
  const withCollapsedAncestor = setupBackground({ ancestorCollapsed: true });
  await withCollapsedAncestor.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    openerTabId: 2,
    url: 'https://example.com/child',
    title: 'Child',
    groupId: 7,
  });
  assert.equal(withCollapsedAncestor.h.state.tabs[1].collapsed, false);
  assert.equal(withCollapsedAncestor.locateEvents()[0]?.revealed, true);

  const onlyParentSelfCollapsed = setupBackground({ parentCollapsed: true });
  await onlyParentSelfCollapsed.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    openerTabId: 2,
    url: 'https://example.com/child',
    title: 'Child',
    groupId: 7,
  });
  assert.equal(onlyParentSelfCollapsed.h.state.tabs[2].collapsed, false);
  assert.equal(onlyParentSelfCollapsed.locateEvents()[0]?.revealed, false);
});

test('foreground child tab (target=_blank) and non-active parent do not trigger gentle auto-locate', async () => {
  const fg = setupBackground();
  await fg.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: true,
    openerTabId: 2,
    url: 'https://example.com/child',
    title: 'Foreground Child',
    groupId: 7,
  });
  assert.equal(fg.locateEvents().length, 0);

  const inactiveParent = setupBackground({ parentActive: false });
  await inactiveParent.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    openerTabId: 2,
    url: 'https://example.com/child',
    title: 'From Inactive',
    groupId: 7,
  });
  assert.equal(inactiveParent.locateEvents().length, 0);
});

test('disabling autoLocateOnBackgroundChild prevents expanding collapsed workspace and broadcasting', async () => {
  const env = setupBackground({
    workspaceCollapsed: true,
    autoLocateOnBackgroundChild: false,
  });
  await env.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    openerTabId: 2,
    url: 'https://example.com/child',
    title: 'Child',
    groupId: 7,
  });

  assert.equal(env.h.state.workspaces[0].collapsed, true);
  assert.equal(env.locateEvents().length, 0);
});

test('onCreated followed by onCreatedNavigationTarget broadcasts gentle locate only once', async () => {
  const env = setupBackground();
  await env.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    openerTabId: 2,
    url: 'https://example.com/child',
    title: 'Child',
    groupId: 7,
  });
  await env.navigationTarget({ tabId: 10, sourceTabId: 2, url: 'https://example.com/child' });
  assert.equal(env.locateEvents().length, 1);
});

test('onCreated without openerTabId followed by onCreatedNavigationTarget triggers gentle locate once', async () => {
  const env = setupBackground({ workspaceId: null });
  await env.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    url: 'https://example.com/child',
    title: '',
    groupId: -1,
  });
  assert.equal(env.locateEvents().length, 0);

  await env.navigationTarget({ tabId: 10, sourceTabId: 2, url: 'https://example.com/child' });
  const events = env.locateEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].tabId, 2);
  assert.equal(events[0].mode, 'gentle');
});

test('dedup hit takes precedence over gentle locate', async () => {
  const env = setupBackground({ dedupEnabled: true });
  await env.createTab({
    id: 10,
    windowId: 1,
    index: 3,
    active: false,
    openerTabId: 2,
    url: 'https://example.com/target',
    title: '',
    groupId: 7,
  });

  const events = env.locateEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].tabId, 3);
  assert.equal(events[0].mode, undefined);
  assert.ok(events[0].toast?.includes('已定位到已有标签'));
});
