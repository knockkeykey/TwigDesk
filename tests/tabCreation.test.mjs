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
    get history() { return history; },
    setState(next) { state = next; initPromise = Promise.resolve(); trackedWindowIds.add(1); },
    initial: createInitialState, message: handleMessage, refresh: tabFromChrome,
    rootRows: buildWorkspaceRootRows,
    beginMove: beginInternalTabMove,
  };`, resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'iife',
});

function setup({ workspaceId = 'ws', nested = false, eventTiming = 'before', fail = false, inheritedGroup = false, moveDuringGroup = false, duplicateGroup = -1, groupDuringLookup, interleavedTab } = {}) {
  let onCreated;
  let onUpdated;
  let onNavigationTarget;
  let onMoved;
  const calls = [];
  const timers = [];
  let groupingFinished = false;
  const event = { addListener() {} };
  const api = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? event : async () => undefined });
  let created;
  const chrome = { runtime: api, windows: api, alarms: api, notifications: api, sidePanel: api,
    webNavigation: { onCommitted: event, onCreatedNavigationTarget: { addListener(fn) { onNavigationTarget = fn; } } },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    tabs: { ...api, onCreated: { addListener(fn) { onCreated = fn; } }, onUpdated: { addListener(fn) { onUpdated = fn; } },
      sendMessage: async () => undefined,
      onRemoved: event, onActivated: event, onMoved: { addListener(fn) { onMoved = fn; } }, onAttached: event, onDetached: event,
      query: async () => [{ id: 1, index: 4 }, { id: 2, index: 5 }, { id: 3, index: 6 }],
      get: async id => ({ ...(id === interleavedTab?.id ? interleavedTab : created) }),
      create: async props => {
        calls.push(props);
        if (fail) throw new Error('creation refused');
        created = { id: 10, windowId: props.windowId ?? 1, index: props.index ?? 7, url: 'chrome://newtab/', title: '新标签页', groupId: -1 };
        if (interleavedTab) {
          await onCreated({ ...interleavedTab });
          await onUpdated(interleavedTab.id, { title: interleavedTab.title }, { ...interleavedTab });
        }
        if (eventTiming === 'before') await onCreated(created);
        if (eventTiming === 'navigation-during-create') {
          await onNavigationTarget({ tabId: created.id, sourceTabId: 1, url: created.url });
        }
        return created;
      },
      duplicate: async tabId => {
        calls.push({ duplicate: tabId });
        if (fail) throw new Error('duplication refused');
        // Deliberately put the browser copy last: tree placement must be explicit.
        created = { id: 10, windowId: 1, index: 99, url: 'https://example.com',
          title: '副本', groupId: duplicateGroup, openerTabId: tabId };
        if (interleavedTab) await onCreated({ ...interleavedTab });
        if (eventTiming === 'before') await onCreated(created);
        return created;
      }, group: async ({ groupId }) => {
        if (created) created.groupId = groupId ?? 7;
        if (eventTiming === 'during-group') await onCreated(created);
        if (moveDuringGroup) await onMoved(created.id, { toIndex: 0 });
        return 7;
      },
      ungroup: async id => {
        calls.push({ ungroup: id });
        // Chrome's create snapshot can precede its inherited group update.
        const inherited = { ...created, groupId: 7 };
        created = { ...created, groupId: -1 };
        if (inheritedGroup) await onUpdated(id, { groupId: 7 }, inherited);
        await onUpdated(id, { groupId: -1 }, { ...created });
      } },
    tabGroups: { ...api, get: async id => {
      if (groupDuringLookup && created) {
        created.groupId = groupDuringLookup;
        await onUpdated(created.id, { groupId: groupDuringLookup }, { ...created });
      }
      return { id, windowId: 1 };
    }, onCreated: event, onUpdated: event, onRemoved: event, onMoved: event },
  };
  const context = vm.createContext({ chrome, console, URL,
    setTimeout(fn, delay) { timers.push({ fn, delay }); return timers.length; }, clearTimeout() {} });
  vm.runInContext(outputFiles[0].text, context);
  const h = context.harness;
  const state = h.initial();
  const tab = (tabId, parentTabId, order) => ({ tabId, parentTabId, order, workspaceId, windowId: 1,
    title: `来源 ${tabId}`, url: 'https://example.com', active: false, collapsed: true, autoTag: null, manualTag: null });
  state.tabs = { 1: tab(1, nested ? 3 : null, 0), 2: tab(2, 1, 1), 3: tab(3, null, 2) };
  state.workspaces = workspaceId ? [{ id: 'ws', name: '测试', color: 'red', chromeGroupId: 7,
    windowId: 1, collapsed: false, activeTab: 'tree', todos: [], dividers: [{ id: 'divider' }],
    rootOrder: [{ kind: 'tab', tabId: nested ? 3 : 1 }, { kind: 'divider', id: 'divider' }] }] : [];
  state.widgets = []; state.panelOrder = [];
  h.setState(state);
  return { h, calls, lateEvent: () => onCreated(created),
    created: tab => { created = { ...tab }; return onCreated({ ...tab }); },
    setLiveTab: tab => { created = { ...tab }; },
    liveTab: () => ({ ...created }),
    updated: (tab, change = { status: 'loading' }) => { created = { ...tab }; return onUpdated(tab.id, change, { ...tab }); },
    navigationTarget: details => onNavigationTarget(details),
    moved: (tabId, toIndex) => onMoved(tabId, { toIndex }),
    finishGrouping: () => { groupingFinished = true; timers.filter(timer => timer.delay === 300 || timer.delay === 400).forEach(timer => timer.fn()); },
    inheritedUpdate: () => {
      if (groupingFinished) created.groupId = 7;
      return onUpdated(10, { groupId: 7 }, { ...created, groupId: 7 });
    } };
}

function visibleTabRows(h, workspaceId) {
  const ws = h.state.workspaces.find(ws => ws.id === workspaceId);
  const flatten = item => [item.node.tabId, ...Array.from(item.children).flatMap(flatten)];
  return Array.from(h.rootRows(
    Object.values(h.state.tabs).filter(tab => tab.workspaceId === workspaceId),
    ws?.dividers ?? [], ws?.rootOrder ?? [],
  )).flatMap(row => row.kind === 'tab' ? flatten(row.item) : [row.divider.id]);
}

for (const type of ['CREATE_WORKSPACE_TAB', 'CREATE_CHILD_TAB', 'CREATE_SIBLING_TAB', 'DUPLICATE_TAB']) {
  test(`concurrent browser creation keeps its native workspace during ${type}`, async () => {
    const { h } = setup({ interleavedTab: { id: 20, windowId: 1, index: 9, groupId: 8,
      url: 'https://ones.test/', title: 'ONES', active: false } });
    h.state.workspaces.push({ ...h.state.workspaces[0], id: 'other', chromeGroupId: 8,
      name: 'ONES', dividers: [], rootOrder: [] });
    const result = await h.message({ type, workspaceId: 'ws', parentTabId: 1, sourceTabId: 1, tabId: 1 });
    assert.equal(result.ok, true);
    assert.equal(h.state.tabs[20].workspaceId, 'other');
    assert.equal(h.state.tabs[20].parentTabId, null);
    assert.equal(h.state.tabs[10].workspaceId, 'ws');
    assert.ok(!h.state.workspaces[0].rootOrder.some(row => row.tabId === 20));
    assert.ok(!h.history.undo.at(-1).tabs.some(change => change.id === '20'),
      'undoing the creation must never close the concurrent browser tab');
    assert.ok(!h.history.undo.at(-1).workspaces.some(change => change.id === 'other'));
  });
}

test('a stale opener never transfers a new tab out of its existing native group', async () => {
  const { h, created } = setup();
  h.state.workspaces.push({ ...h.state.workspaces[0], id: 'other', chromeGroupId: 8,
    dividers: [], rootOrder: [] });
  await created({ id: 20, windowId: 1, index: 9, groupId: 8, openerTabId: 1,
    url: 'https://ones.test/', active: false });
  assert.equal(h.state.tabs[20].workspaceId, 'other');
  assert.equal(h.state.tabs[20].parentTabId, null);
});

for (const workspaceId of ['ws', null]) {
  for (const shape of ['parent', 'child', 'independent']) {
    for (const eventTiming of ['before', 'during-group', 'after']) {
      if (!workspaceId && eventTiming === 'during-group') continue;
      for (const ordering of ['empty', 'partial', 'custom']) {
        if (!workspaceId && ordering !== 'empty') continue;
        test(`duplicate follows the source subtree at the same level (${workspaceId}, ${shape}, ${eventTiming}, ${ordering})`, async () => {
          const { h, lateEvent } = setup({ workspaceId, eventTiming });
          const makeTab = (tabId, parentTabId, order) => ({ ...h.state.tabs[1], tabId, parentTabId, order });
          const parentTabId = shape === 'child' ? 3 : null;
          h.state.tabs = {
            1: makeTab(1, parentTabId, 2),
            3: makeTab(3, null, 0),
            5: makeTab(5, parentTabId, 5),
            ...(shape === 'independent' ? {} : {
              2: makeTab(2, 1, 3),
              4: makeTab(4, 2, 4),
            }),
          };
          if (workspaceId) {
            const ws = h.state.workspaces[0];
            ws.dividers = ordering === 'empty' ? [] : [{ id: 'divider' }];
            ws.rootOrder = ordering === 'empty' ? [] : ordering === 'partial'
              ? [{ kind: 'divider', id: 'divider' }]
              : [{ kind: 'tab', tabId: shape === 'child' ? 3 : 1 },
                { kind: 'divider', id: 'divider' }];
          }
          const before = visibleTabRows(h, workspaceId);
          const expected = [...before];
          const lastSourceRow = shape === 'independent' ? 1 : 4;
          expected.splice(expected.indexOf(lastSourceRow) + 1, 0, 10);

          assert.equal((await h.message({ type: 'DUPLICATE_TAB', tabId: 1 })).ok, true);
          if (eventTiming === 'after') await lateEvent();

          assert.equal(h.state.tabs[10].workspaceId, workspaceId);
          assert.equal(h.state.tabs[10].parentTabId, parentTabId);
          assert.deepEqual(visibleTabRows(h, workspaceId), expected);
          if (shape !== 'independent') {
            assert.equal(h.state.tabs[2].parentTabId, 1, 'existing children stay with the source');
            assert.equal(h.state.tabs[4].parentTabId, 2, 'grandchildren stay attached');
          }
          assert.ok(!Object.values(h.state.tabs).some(tab => tab.parentTabId === 10),
            'duplicating a parent does not copy or adopt its descendants');
        });
      }
    }
  }
}

test('missing source and refused duplication do not create a tree entry', async () => {
  const { h } = setup({ fail: true });
  assert.equal((await h.message({ type: 'DUPLICATE_TAB', tabId: 99 })).ok, false);
  assert.equal((await h.message({ type: 'DUPLICATE_TAB', tabId: 1 })).ok, false);
  assert.equal(h.state.tabs[10], undefined);
});

for (const workspaceId of ['ws', null]) for (const nested of [false, true]) for (const eventTiming of ['before', 'after']) {
  test(`sibling keeps hierarchy + provenance (${workspaceId}, nested=${nested}, event=${eventTiming})`, async () => {
    const { h, calls, lateEvent } = setup({ workspaceId, nested, eventTiming });
    const result = await h.message({ type: 'CREATE_SIBLING_TAB', sourceTabId: 1 });
    assert.equal(result.ok, true);
    if (eventTiming === 'after') await lateEvent();
    const node = h.state.tabs[10];
    assert.equal(node.parentTabId, nested ? 3 : null);
    assert.equal(node.workspaceId, workspaceId);
    assert.equal(node.createdFrom.tabId, 1);
    assert.equal(node.createdFrom.title, '来源 1');
    assert.equal(calls[0].index, 6, 'insert after the source and its child using real browser indexes');
    if (workspaceId && !nested) assert.deepEqual(Array.from(h.state.workspaces[0].rootOrder, e => e.kind === 'tab' ? e.tabId : e.id), [1, 10, 'divider', 3]);
    delete h.state.tabs[1];
    const refreshed = h.refresh({ id: 10, windowId: 1, index: 6, title: '导航后', url: 'https://new.test' }, node);
    assert.equal(refreshed.createdFrom.title, '来源 1', 'source survives navigation and source closure');
  });
}

for (const newChildFirst of [true, false]) for (const workspaceId of ['ws', null]) {
  for (const type of ['DUPLICATE_TAB', 'CREATE_SIBLING_TAB']) {
    test(`${type} inserts after B in A/B/C (child first=${newChildFirst}, ${workspaceId})`, async () => {
      const { h } = setup({ workspaceId });
      h.state.settings.newChildFirst = newChildFirst;
      const { tabs } = h.state;
      tabs[4] = { ...tabs[2], tabId: 4, order: 1.001 };
      tabs[5] = { ...tabs[2], tabId: 5, order: 1.002 };
      const result = await h.message(type === 'DUPLICATE_TAB' ? { type, tabId: 4 } : { type, sourceTabId: 4 });
      assert.equal(result.ok, true);
      assert.equal(tabs[result.tabId].parentTabId, 1);
      assert.deepEqual(visibleTabRows(h, workspaceId).slice(0, 5), [1, 2, 4, result.tabId, 5]);
    });
  }
}

for (const workspaceId of ['ws', null]) for (const type of ['CREATE_SIBLING_TAB', 'DUPLICATE_TAB']) {
  for (const nested of [false, true]) for (const newChildFirst of [false, true]) {
    test(`${type} appends at its own level (${workspaceId}, nested=${nested}, child first=${newChildFirst})`, async () => {
      const { h, calls, lateEvent } = setup({ workspaceId, nested, eventTiming: 'after' });
      const { tabs, settings } = h.state;
      settings.newSiblingAfterCurrent = false;
      settings.newChildFirst = newChildFirst;
      tabs[4] = { ...tabs[1], tabId: 4, order: 90 };
      tabs[5] = { ...tabs[2], tabId: 5, parentTabId: 4 };
      if (nested) tabs[6] = { ...tabs[3], tabId: 6, order: 100 };
      const before = visibleTabRows(h, workspaceId);
      const result = await h.message(type === 'CREATE_SIBLING_TAB' ? { type, sourceTabId: 1 } : { type, tabId: 1 });
      assert.equal(result.ok, true);
      await lateEvent();
      assert.equal(tabs[result.tabId].parentTabId, tabs[1].parentTabId);
      if (type === 'CREATE_SIBLING_TAB') {
        assert.equal(tabs[result.tabId].createdFrom.tabId, 1);
        assert.equal(calls[0].index, 7);
      }
      const expected = [...before];
      expected.splice(expected.indexOf(5) + 1, 0, result.tabId);
      assert.deepEqual(visibleTabRows(h, workspaceId), expected);
    });
  }
}

test('child remains a child and expands its source', async () => {
  const { h } = setup();
  assert.equal((await h.message({ type: 'CREATE_CHILD_TAB', parentTabId: 1 })).ok, true);
  assert.equal(h.state.tabs[10].parentTabId, 1);
  assert.equal(h.state.tabs[10].createdFrom, undefined);
  assert.equal(h.state.tabs[1].collapsed, false);
});

for (const first of [true, false]) for (const workspaceId of ['ws', null]) for (const eventTiming of ['before', 'during-group', 'after']) {
  test(`explicit child preserves existing branches (first=${first}, ${workspaceId}, ${eventTiming})`, async () => {
    const { h, calls, lateEvent } = setup({ workspaceId, eventTiming });
    if (!first) h.state.settings.newChildFirst = false;
    h.state.tabs[2].order = 50;
    h.state.tabs[4] = { ...h.state.tabs[2], tabId: 4, parentTabId: 2, order: 80 };
    h.state.tabs[5] = { ...h.state.tabs[2], tabId: 5, parentTabId: 1, order: 70 };
    const before = visibleTabRows(h, workspaceId);
    assert.equal((await h.message({ type: 'CREATE_CHILD_TAB', parentTabId: 1 })).ok, true);
    if (eventTiming === 'after') await lateEvent();
    assert.equal(h.state.tabs[10].parentTabId, 1);
    const expected = [...before];
    expected.splice(expected.indexOf(first ? 1 : 5) + 1, 0, 10);
    assert.deepEqual(visibleTabRows(h, workspaceId), expected);
    assert.equal(calls[0].index, first ? 5 : 6);
  });
}

test('a zero-order first child leaves room for new links without changing existing visual order', async () => {
  const env = setup();
  const { tabs } = env.h.state;
  tabs[2].order = 0;
  tabs[4] = { ...tabs[2], tabId: 4 };
  for (const id of [10, 11]) {
    const tab = { id, windowId: 1, index: 9, groupId: 7, openerTabId: 1, url: 'https://example.com/' + id };
    await env.created(tab);
    await env.updated(tab);
  }
  env.setLiveTab({ id: 10, windowId: 1, index: 9, groupId: 7, url: tabs[10].url });
  await env.navigationTarget({ sourceTabId: 1, tabId: 10, url: tabs[10].url });
  assert.deepEqual(visibleTabRows(env.h, 'ws'), [1, 11, 10, 2, 4, 'divider', 3]);
});

test('late native insertion move cannot replace an explicit sibling tree slot', async () => {
  const env = setup({ workspaceId: null, nested: true, eventTiming: 'after' });
  const result = await env.h.message({ type: 'CREATE_SIBLING_TAB', sourceTabId: 1 });
  assert.equal(result.ok, true);
  await env.lateEvent();
  // Chrome may report the newly created tab at a global index after the
  // explicit create call. The sidebar must retain the sibling-level slot.
  await env.moved(result.tabId, 99);
  assert.deepEqual(visibleTabRows(env.h, null), [3, 1, 2, result.tabId]);
  assert.equal(env.h.state.tabs[result.tabId].parentTabId, 3);
});

test('late metadata refresh cannot replace an explicit sibling tree slot', async () => {
  const env = setup({ workspaceId: null, nested: true, eventTiming: 'after' });
  const result = await env.h.message({ type: 'CREATE_SIBLING_TAB', sourceTabId: 1 });
  assert.equal(result.ok, true);
  await env.lateEvent();
  // A browser refresh can briefly expose the new tab as an ungrouped root.
  // The explicit sibling destination must survive that snapshot as well.
  env.h.state.tabs[result.tabId].parentTabId = null;
  await env.updated({ ...env.liveTab(), groupId: -1 }, { groupId: -1 });
  assert.equal(env.h.state.tabs[result.tabId].parentTabId, 3);
  assert.deepEqual(visibleTabRows(env.h, null), [3, 1, 2, result.tabId]);
});

for (const first of [true, false]) for (const workspaceId of ['ws', null]) for (const firstEvent of ['created', 'updated']) {
  test(`link child placement (first=${first}, ${workspaceId}, ${firstEvent})`, async () => {
    const env = setup({ workspaceId });
    if (!first) env.h.state.settings.newChildFirst = false;
    env.h.state.tabs[2].order = 50;
    const tab = { id: 10, windowId: 1, index: 1, groupId: workspaceId ? 7 : -1,
      openerTabId: 1, url: 'https://new.test/', status: 'loading' };
    await env[firstEvent](tab);
    await env.created(tab);
    assert.equal(env.h.state.tabs[10].parentTabId, 1);
    assert.deepEqual(visibleTabRows(env.h, workspaceId).filter(id => typeof id === 'number'), first ? [1, 10, 2, 3] : [1, 2, 10, 3]);
    const order = env.h.state.tabs[10].order;
    await env.updated({ ...tab, status: 'complete' });
    assert.equal(env.h.state.tabs[10].order, order, 'later metadata updates preserve the child position');
  });
}

for (const workspaceId of ['ws', null]) for (const targetTiming of ['before-created', 'after-created', 'after-updated']) {
  test(`navigation source attaches a nested child without openerTabId (${workspaceId}, ${targetTiming})`, async () => {
    const env = setup({ workspaceId });
    for (const [tabId, parentTabId, order] of [[4, 2, 50], [5, 4, 80], [6, 2, 70]]) {
      env.h.state.tabs[tabId] = { ...env.h.state.tabs[2], tabId, parentTabId, order };
    }
    const tab = { id: 10, windowId: 1, index: 1, groupId: workspaceId ? 7 : -1,
      url: 'about:blank', status: 'loading' };
    if (targetTiming === 'after-created') await env.created(tab);
    else if (targetTiming === 'after-updated') await env.updated(tab);
    else env.setLiveTab(tab);
    await env.navigationTarget({ sourceTabId: 2, tabId: 10, url: 'https://new.test/' });
    if (targetTiming === 'before-created') await env.created(tab);
    await env.updated({ ...tab, url: 'https://new.test/', status: 'complete' }, { url: 'https://new.test/' });
    assert.equal(env.h.state.tabs[10].parentTabId, 2, 'attach to the actual source, not its parent');
    assert.equal(env.h.state.tabs[10].workspaceId, workspaceId);
    assert.equal(env.h.state.tabs[2].collapsed, false);
    assert.deepEqual(visibleTabRows(env.h, workspaceId).filter(id => typeof id === 'number'), [1, 2, 10, 4, 5, 6, 3]);
    const order = env.h.state.tabs[10].order;
    await env.navigationTarget({ sourceTabId: 2, tabId: 10, url: 'https://new.test/' });
    assert.equal(env.h.state.tabs[10].order, order, 'repeated source information does not reorder the child');
  });
}

test('navigation into a separate window does not create a cross-window parent', async () => {
  const env = setup();
  const tab = { id: 10, windowId: 2, index: 0, groupId: -1, url: 'https://new.test/' };
  env.setLiveTab(tab);
  await env.navigationTarget({ sourceTabId: 2, tabId: 10, url: tab.url });
  assert.equal(env.h.state.tabs[10], undefined);
});

test('a plain blank new tab remains a root', async () => {
  const env = setup();
  await env.created({ id: 10, windowId: 1, index: 1, groupId: 7, openerTabId: 1, url: 'chrome://newtab/' });
  assert.equal(env.h.state.tabs[10].parentTabId, null);
});

test('automatic group moves preserve appended child order; later manual moves still work', async () => {
  const env = setup({ moveDuringGroup: true });
  env.h.state.settings.newChildFirst = false;
  env.h.state.tabs[2].order = 50;
  assert.equal((await env.h.message({ type: 'CREATE_CHILD_TAB', parentTabId: 1 })).ok, true);
  assert.deepEqual(visibleTabRows(env.h, 'ws'), [1, 2, 10, 'divider', 3]);
  env.finishGrouping();
  await env.moved(10, 0);
  assert.deepEqual(visibleTabRows(env.h, 'ws'), [1, 10, 2, 'divider', 3]);
});
test('missing source and refused browser creation do not create a tree entry', async () => {
  const { h } = setup({ fail: true });
  assert.equal((await h.message({ type: 'CREATE_SIBLING_TAB', sourceTabId: 99 })).ok, false);
  assert.equal((await h.message({ type: 'CREATE_SIBLING_TAB', sourceTabId: 1 })).ok, false);
  assert.equal(h.state.tabs[10], undefined);
});

for (const workspaceId of ['ws', null]) for (const eventTiming of ['before', 'after']) {
  test(`replace virtual node without changing its subtree (${workspaceId}, ${eventTiming})`, async () => {
    const env = setup({ workspaceId, eventTiming, inheritedGroup: !workspaceId,
      interleavedTab: { id: 20, windowId: 1, index: 8, groupId: -1, url: 'https://other.test/' } });
    const { h, calls } = env;
    const { tabs, workspaces } = h.state;
    const parent = workspaceId ? null : 3;
    const source = tabs[-2] = { ...tabs[1], tabId: -2, virtual: true, title: '资料', url: '', parentTabId: parent,
      treeColor: 'pink', tagEmoji: 'rocket', manualTag: { label: '收藏', tone: 'medium' } };
    tabs[1].parentTabId = -2;
    if (workspaceId) workspaces[0].rootOrder[0].tabId = -2;
    const before = visibleTabRows(h, workspaceId);
    const result = await h.message({ type: 'REPLACE_WITH_NEW_TAB', tabId: -2 });
    assert.equal(result.ok, true);
    if (eventTiming === 'after') await env.lateEvent();
    assert.equal(result.tabId, 10);
    assert.equal(calls[0].index, 4);
    assert.equal(calls[0].active, true);
    assert.equal(tabs[-2], undefined);
    assert.equal(tabs[10].virtual, undefined);
    assert.equal(tabs[10].title, '新标签页');
    assert.equal(tabs[10].url, 'chrome://newtab/');
    for (const key of ['workspaceId', 'parentTabId', 'order', 'collapsed', 'treeColor', 'tagEmoji', 'manualTag']) {
      assert.deepEqual(tabs[10][key], source[key], key);
    }
    assert.equal(tabs[1].parentTabId, 10);
    assert.equal(tabs[2].parentTabId, 1);
    assert.deepEqual(visibleTabRows(h, workspaceId).filter(id => id !== 20), before.map(id => id === -2 ? 10 : id));
    assert.equal(h.history.undo.length, 1);
    const ids = h.history.undo[0].tabs.map(change => change.id);
    assert.ok(ids.includes('-2') && ids.includes('10') && !ids.includes('20'));
  });
}

test('new tab replacement rejects missing or real sources and keeps the virtual subtree if creation fails', async () => {
  const { h, calls } = setup({ fail: true });
  const { tabs } = h.state;
  tabs[-2] = { ...tabs[1], tabId: -2, virtual: true, url: '' };
  tabs[1].parentTabId = -2;
  const before = JSON.stringify(tabs);
  for (const tabId of [-99, 1, -2]) {
    assert.equal((await h.message({ type: 'REPLACE_WITH_NEW_TAB', tabId })).ok, false);
  }
  assert.equal(calls.length, 1);
  assert.equal(JSON.stringify(tabs), before);
  assert.equal(h.history.undo.length, 0);
});

for (const eventTiming of ['after', 'navigation-during-create']) {
  test(`virtual plus keeps the first slot through ${eventTiming}`, async () => {
    const env = setup({ workspaceId: null, eventTiming });
    const { tabs } = env.h.state;
    tabs[-2] = { ...tabs[1], tabId: -2, virtual: true, title: '', url: '' };
    tabs[1].parentTabId = -2;
    tabs[1].order = 0;
    tabs[3].parentTabId = -2;
    const { tabId } = await env.h.message({ type: 'CREATE_CHILD_TAB', parentTabId: -2, virtualEntry: 'row' });
    if (eventTiming === 'after') {
      // A provisional native snapshot lost both the virtual parent and its order.
      tabs[tabId].parentTabId = null;
      tabs[tabId].order = env.liveTab().index;
      await env.lateEvent();
    }
    assert.equal(tabs[tabId].parentTabId, -2);
    assert.deepEqual(visibleTabRows(env.h, null), [-2, tabId, 1, 2, 3]);
  });
}

for (const eventTiming of ['before', 'after']) {
  test(`ungrouped virtual parent keeps its new child after late native grouping (${eventTiming})`, async () => {
    const env = setup({ eventTiming });
    const { h } = env;
    h.state.tabs[-2] = { ...h.state.tabs[1], tabId: -2, workspaceId: null, virtual: true, title: '', url: '' };
    const { tabId } = await h.message({ type: 'CREATE_CHILD_TAB', parentTabId: -2 });
    if (eventTiming === 'after') await env.lateEvent();
    assert.equal(h.state.tabs[tabId].parentTabId, -2);
    await env.updated({ ...env.liveTab(), groupId: 7 }, { groupId: 7 });
    assert.equal(h.state.tabs[tabId].parentTabId, -2);
    assert.equal(h.state.tabs[tabId].workspaceId, null);
    assert.equal(env.liveTab().groupId, -1);
    assert.equal(h.state.tabs[-2].collapsed, false);

    env.finishGrouping();
    await env.inheritedUpdate();
    assert.equal(h.state.tabs[tabId].workspaceId, 'ws', 'subsequent manual grouping still works');
    assert.equal(h.state.tabs[tabId].parentTabId, null);
  });

  for (const first of [true, false]) test(`ungrouped plus respects workspace placement when Chrome indexes shrink (first=${first}, ${eventTiming})`, async () => {
    const env = setup({ workspaceId: null, eventTiming, inheritedGroup: true });
    const { h } = env;
    if (!first) h.state.settings.newWorkspaceTabFirst = false;
    // Closing earlier tabs lowered the new browser index to 7, but the tree kept its positions.
    h.state.tabs[1].order = 12;
    h.state.tabs[3].order = 9;
    const before = visibleTabRows(h, null);
    const result = await h.message({ type: 'CREATE_WORKSPACE_TAB', workspaceId: null, windowId: 1 });
    assert.equal(result.ok, true);
    if (eventTiming === 'after') await env.lateEvent();
    await env.updated({ ...env.liveTab(), status: 'complete' }, { status: 'complete' });

    assert.deepEqual(visibleTabRows(h, null), first ? [result.tabId, ...before] : [...before, result.tabId]);
    assert.equal(env.calls[0].index, first ? 4 : 7);
    assert.equal(h.state.tabs[result.tabId].parentTabId, null);
    assert.equal(h.state.tabs[2].parentTabId, 1);
    assert.equal(h.state.tabs[1].order, 12);
    assert.equal(h.state.tabs[3].order, 9);
  });

  test(`explicit ungrouped creation removes browser grouping and ignores queued inherited group updates (${eventTiming})`, async () => {
    const { h, calls, lateEvent, inheritedUpdate, finishGrouping } = setup({ eventTiming, inheritedGroup: true });
    const result = await h.message({ type: 'CREATE_WORKSPACE_TAB', workspaceId: null, windowId: 1 });
    assert.equal(result.ok, true);
    assert.equal(result.tabId, 10);
    if (eventTiming === 'after') await lateEvent();
    await inheritedUpdate();
    assert.equal(h.state.tabs[10].workspaceId, null);
    assert.ok(calls.some(call => call.ungroup === 10), 'ungroup even when the create snapshot reports no group');
    assert.equal(h.state.tabs[10].parentTabId, null);
    assert.equal(h.state.tabs[10].windowId, 1);
    assert.ok(!h.state.workspaces[0].rootOrder.some(entry => entry.tabId === 10));
    finishGrouping();
    await inheritedUpdate();
    assert.equal(h.state.tabs[10].workspaceId, 'ws', 'later manual browser grouping still takes effect');
  });
}

for (const eventTiming of ['before', 'after']) {
  test(`explicit ungrouped creation stays ungrouped when native membership arrives late (${eventTiming})`, async () => {
    const env = setup({ eventTiming });
    const result = await env.h.message({ type: 'CREATE_WORKSPACE_TAB', workspaceId: null, windowId: 1 });
    if (eventTiming === 'after') await env.lateEvent();
    await env.updated({ id: result.tabId, windowId: 1, index: 7, groupId: 7,
      url: 'chrome://newtab/', active: true }, { groupId: 7 });
    assert.equal(env.h.state.tabs[result.tabId].workspaceId, null);
    assert.equal(env.h.state.tabs[result.tabId].parentTabId, null);
    assert.equal(env.liveTab().groupId, -1);
    assert.ok(env.calls.filter(call => call.ungroup === result.tabId).length >= 2,
      'late native inheritance must be removed in Chrome as well as the sidebar');
  });
}

test('ungrouped plus makes room before a zero-order root in the target window only', async () => {
  const { h } = setup({ workspaceId: null });
  const { tabs } = h.state;
  tabs[1].ungroupedDividers = { before: [{ id: 'keep' }], after: [] };
  tabs[4] = { ...tabs[3], tabId: 4, windowId: 2, order: 0 };
  const { tabId } = await h.message({ type: 'CREATE_WORKSPACE_TAB', workspaceId: null, windowId: 1 });
  assert.ok(tabs[tabId].order < tabs[1].order && tabs[1].order < tabs[3].order);
  assert.equal(tabs[4].order, 0);
  assert.equal(tabs[1].ungroupedDividers.before[0].id, 'keep');
  assert.equal(tabs[2].parentTabId, 1);
});

test('workspace plus defaults to the first root of the requested workspace', async () => {
  const { h } = setup();
  const result = await h.message({ type: 'CREATE_WORKSPACE_TAB', workspaceId: 'ws', windowId: 1 });
  assert.equal(result.ok, true);
  assert.equal(h.state.tabs[10].workspaceId, 'ws');
  assert.equal(h.state.tabs[10].parentTabId, null);
  assert.deepEqual(visibleTabRows(h, 'ws'), [10, 1, 2, 'divider', 3]);
});

for (const first of [true, false]) for (const eventTiming of ['before', 'after']) {
  for (const { rootOrder, dividers } of [
    { rootOrder: [], dividers: [] },
    { rootOrder: [{ kind: 'tab', tabId: 1 }], dividers: [] },
    { rootOrder: [], dividers: [{ id: 'divider' }] },
    { rootOrder: [{ kind: 'tab', tabId: 1 }], dividers: [{ id: 'divider' }] },
    { rootOrder: [{ kind: 'divider', id: 'divider' }], dividers: [{ id: 'divider' }] },
    { rootOrder: [{ kind: 'tab', tabId: 3 }, { kind: 'divider', id: 'divider' }, { kind: 'tab', tabId: 1 }], dividers: [{ id: 'divider' }] },
  ]) {
    test(`workspace new tab preserves existing rows (first=${first}, ${eventTiming}, dividers=${dividers.length}, order=${JSON.stringify(rootOrder)})`, async () => {
      const { h, calls, lateEvent } = setup({ eventTiming });
      h.state.settings.newWorkspaceTabFirst = first;
      const ws = h.state.workspaces[0];
      ws.rootOrder = structuredClone(rootOrder);
      ws.dividers = structuredClone(dividers);
      const visibleRows = () => Array.from(h.rootRows(Object.values(h.state.tabs), ws.dividers, ws.rootOrder),
        row => row.kind === 'tab' ? row.item.node.tabId : row.divider.id);
      const previousRows = visibleRows();

      const result = await h.message({ type: 'CREATE_WORKSPACE_TAB', workspaceId: 'ws', windowId: 1 });
      assert.equal(result.ok, true);
      if (eventTiming === 'after') await lateEvent();

      assert.deepEqual(visibleRows(), first ? [10, ...previousRows] : [...previousRows, 10]);
      assert.equal(calls[0].index, first ? 4 : 7, 'use the live Chrome indices');
      assert.equal(h.state.tabs[10].parentTabId, null);
      assert.equal(h.state.tabs[2].parentTabId, 1, 'existing child stays attached to its parent');
    });
  }
}

for (const firstEvent of ['created', 'updated']) {
  test(`late opener information keeps the GitHub page under its source (${firstEvent})`, async () => {
    const env = setup();
    const placeholder = { id: 10, windowId: 1, index: 7, groupId: 7,
      url: 'about:blank', status: 'loading' };
    await env[firstEvent](placeholder);
    const github = { ...placeholder, openerTabId: 2, url: 'https://github.com/basketikun/infinite-canvas', status: 'complete' };
    await env.updated(github, { url: github.url, status: 'complete' });
    assert.equal(env.h.state.tabs[10].parentTabId, 2);
    assert.equal(env.h.state.tabs[10].workspaceId, 'ws');
    assert.deepEqual(visibleTabRows(env.h, 'ws'), [1, 2, 10, 'divider', 3]);
  });
}

for (const scenario of ['existing-child', 'manual-root', 'new-tab', 'cross-window', 'duplicate', 'self']) {
  test(`late opener resolution respects established placement (${scenario})`, async () => {
    const env = setup();
    const tab = { id: 10, windowId: 1, index: 7, groupId: 7,
      url: scenario === 'new-tab' ? 'chrome://newtab/' : 'about:blank', status: 'loading' };
    await env.created(tab);
    const node = env.h.state.tabs[10];
    if (scenario === 'existing-child') node.parentTabId = 1;
    if (scenario === 'manual-root') node.url = 'https://github.com/';
    if (scenario === 'cross-window') env.h.state.tabs[2].windowId = 2;
    if (scenario === 'duplicate') node.createdFrom = { tabId: 2, title: '来源' };
    const expectedParent = node.parentTabId;
    const updated = { ...tab, openerTabId: scenario === 'self' ? 10 : 2,
      url: 'https://github.com/basketikun/infinite-canvas', status: 'complete' };
    await env.updated(updated, { url: updated.url, status: 'complete' });
    assert.equal(env.h.state.tabs[10].parentTabId, expectedParent);
    assert.equal(env.h.state.tabs[10].workspaceId, 'ws');
  });
}

test('manual native regrouping overrides a still-pending internal group marker', async () => {
  const { h, updated } = setup();
  h.state.workspaces.push({ ...h.state.workspaces[0], id: 'other', chromeGroupId: 8,
    dividers: [], rootOrder: [] });
  await h.message({ type: 'CREATE_CHILD_TAB', parentTabId: 1 });
  await updated({ id: 10, windowId: 1, index: 8, groupId: 8, url: 'https://other.test/' }, { groupId: 8 });
  assert.equal(h.state.tabs[10].workspaceId, 'other');
  assert.equal(h.state.tabs[10].parentTabId, null);
});

for (const finishBeforeEvent of [false, true]) {
  test(`moving one tab never hides native regrouping of another tab (completed=${finishBeforeEvent})`, async () => {
    const { h, updated } = setup();
    h.state.workspaces.push({ ...h.state.workspaces[0], id: 'other', chromeGroupId: 8,
      dividers: [], rootOrder: [] });
    const finish = h.beginMove([1]);
    if (finishBeforeEvent) finish();
    await updated({ id: 3, windowId: 1, index: 7, groupId: 8, url: 'https://ones.test/' }, { groupId: 8 });
    assert.equal(h.state.tabs[3].workspaceId, 'other');
    assert.equal(h.state.tabs[1].workspaceId, 'ws');
    if (!finishBeforeEvent) finish();
  });
}

test('completed internal movement cannot hide a subsequent manual ungroup of that tab', async () => {
  const { h, updated } = setup();
  h.beginMove([1])();
  await updated({ id: 1, windowId: 1, index: 7, groupId: -1, url: 'https://page.test/' }, { groupId: -1 });
  assert.equal(h.state.tabs[1].workspaceId, null);
});

test('native ungroup directly after completed grouping wins over delayed internal events', async () => {
  const { h, updated } = setup();
  await h.message({ type: 'CREATE_CHILD_TAB', parentTabId: 1 });
  await updated({ id: 10, windowId: 1, index: 8, groupId: -1, url: 'https://child.test/' }, { groupId: -1 });
  assert.equal(h.state.tabs[10].workspaceId, null);
  assert.equal(h.state.tabs[10].parentTabId, null);
  assert.equal(h.state.tabs[1].workspaceId, 'ws');
});

test('creating a workspace with its first tab excludes concurrent native tabs from undo', async () => {
  const { h, calls } = setup({ interleavedTab: { id: 20, windowId: 1, index: 9, groupId: 7,
    url: 'https://example.org/', active: false } });
  const result = await h.message({ type: 'CREATE_WORKSPACE', withNewTab: true, windowId: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.tabId, 10);
  assert.equal(calls[0].active, true);
  assert.equal(calls[0].windowId, 1);
  assert.deepEqual(visibleTabRows(h, result.workspace.id), [10]);
  assert.equal(h.state.tabs[20].workspaceId, 'ws');
  assert.equal(h.history.undo.length, 1);
  assert.deepEqual(Array.from(h.history.undo[0].tabs, change => change.id), ['10']);
  assert.deepEqual(Array.from(h.history.undo[0].workspaces, change => change.id), [result.workspace.id]);
});

test('a rejected first tab leaves no empty workspace or undo step', async () => {
  const { h } = setup({ fail: true });
  const result = await h.message({ type: 'CREATE_WORKSPACE', withNewTab: true, windowId: 1 });
  assert.equal(result.ok, false);
  assert.deepEqual(Array.from(h.state.workspaces, ws => ws.id), ['ws']);
  assert.equal(h.history.undo.length, 0);
});

for (const action of ['duplicate', 'link', 'sibling', 'child']) {
  test(`late native grouping cannot claim an ungrouped ${action}`, async () => {
    const env = setup();
    const { h } = env;
    h.state.tabs[1].workspaceId = h.state.tabs[2].workspaceId = null;
    h.state.workspaces[0].rootOrder = [{ kind: 'tab', tabId: 3 }];
    if (action === 'link') {
      await env.created({ id: 10, windowId: 1, index: 7, groupId: -1, openerTabId: 1, url: 'https://link.test/' });
    } else {
      const request = action === 'duplicate' ? { type: 'DUPLICATE_TAB', tabId: 2 }
        : action === 'child' ? { type: 'CREATE_CHILD_TAB', parentTabId: 1 }
        : { type: 'CREATE_SIBLING_TAB', sourceTabId: 2 };
      assert.equal((await h.message(request)).ok, true);
    }
    assert.equal(h.state.tabs[10].parentTabId, 1);
    const order = h.state.tabs[10].order;
    await env.moved(10, 99);
    await env.updated({ ...env.liveTab(), groupId: 7 }, { groupId: 7 });
    assert.equal(h.state.tabs[10].workspaceId, null);
    assert.equal(h.state.tabs[10].parentTabId, 1);
    assert.equal(h.state.tabs[10].order, order);
    assert.equal(env.liveTab().groupId, -1);
    env.finishGrouping();
    await env.inheritedUpdate();
    assert.equal(h.state.tabs[10].workspaceId, 'ws');
    assert.equal(h.state.tabs[10].parentTabId, null);
  });
}

test('a duplicate created in the wrong native group follows its source workspace', async () => {
  const env = setup({ duplicateGroup: 8 });
  const { h } = env;
  h.state.workspaces.push({ ...h.state.workspaces[0], id: 'other', chromeGroupId: 8, rootOrder: [] });
  assert.equal((await h.message({ type: 'DUPLICATE_TAB', tabId: 2 })).ok, true);
  assert.equal(env.liveTab().groupId, 7);
  assert.equal(h.state.tabs[10].workspaceId, 'ws');
  assert.equal(h.state.tabs[10].parentTabId, 1);
});

for (const request of [
  { type: 'CREATE_WORKSPACE_TAB', workspaceId: 'ws' },
  { type: 'CREATE_CHILD_TAB', parentTabId: 1 },
  { type: 'CREATE_SIBLING_TAB', sourceTabId: 2 },
  { type: 'DUPLICATE_TAB', tabId: 2 },
]) {
  test(`native group change during target lookup keeps explicit destination for ${request.type}`, async () => {
    const env = setup({ groupDuringLookup: 8 });
    const { h } = env;
    h.state.workspaces.push({ ...h.state.workspaces[0], id: 'other', chromeGroupId: 8, rootOrder: [] });
    const { tabId } = await h.message(request);
    assert.equal(h.state.tabs[tabId].workspaceId, 'ws');
    assert.equal(h.state.tabs[tabId].parentTabId, request.type === 'CREATE_WORKSPACE_TAB' ? null : 1);
    assert.equal(env.liveTab().groupId, 7);
  });
}
