import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: {
    contents: ['virtualTabs', 'tree', 'history', 'tabRestore', 'ungroupedRestore', 'smartOrganize', 'snapshotBackup', 'storage']
      .map(file => `export * from './${file}';`).join('\n'),
    resolveDir: fileURLToPath(new URL('../src/shared/', import.meta.url)),
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { createVirtualTab, replaceWithVirtualTab, buildWorkspaceRootRows, searchTree, realTabCount, descendantCounts, removeTabFromTree, createHistoryEntry,
  applyHistoryEntry, planSmartOrganize, restoreWorkspaceTabs, restoreUngroupedTabs, normalizeSnapshotBackup,
  createInitialState } = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

function fixture(workspaceId = 'ws') {
  const state = createInitialState();
  const target = { workspaceId, windowId: 1 };
  const ws = { id: 'ws', name: '工具', windowId: 1, chromeGroupId: 7, color: 'blue', dividers: [{ id: 'line' }],
    todos: [], rootOrder: [{ kind: 'tab', tabId: 4 }, { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: 1 }] };
  if (workspaceId) state.workspaces.push(ws);
  for (let id = 1; id <= 4; id++) {
    state.tabs[id] = { ...target, tabId: id, order: id, title: 'page ' + id, url: 'https://example.org/' + id,
      parentTabId: id === 1 || id === 4 ? null : id - 1 };
  }
  const create = (placement, title = '调研') => createVirtualTab(state, { ...target, placement, title });
  return { state, tabs: state.tabs, ws, create };
}

for (const workspaceId of ['ws', null]) test('replace root in place with a single undo in ' + (workspaceId ?? 'ungrouped'), () => {
  const { state, tabs, ws } = fixture(workspaceId);
  const badge = { label: '资料', tone: 'medium' };
  Object.assign(tabs[1], { treeColor: 'pink', collapsed: true, manualTag: badge, tagEmoji: 'rocket',
    active: true, audible: true, favIconUrl: 'https://example.org/icon' });
  if (!workspaceId) tabs[1].ungroupedDividers = { before: [{ id: 'line' }], after: [] };
  const before = structuredClone(state);
  const node = replaceWithVirtualTab(state, tabs[1], '自定义标题');
  assert.ok(node.virtual && node.tabId < 0);
  assert.equal(node.title, '自定义标题');
  assert.equal(node.url, '');
  assert.equal(node.favIconUrl, undefined);
  assert.equal(node.active || node.audible, false);
  for (const key of ['order', 'treeColor', 'collapsed', 'manualTag', 'tagEmoji', 'ungroupedDividers']) {
    assert.deepEqual(node[key], before.tabs[1][key]);
  }
  assert.equal(tabs[1], undefined);
  assert.equal(tabs[2].parentTabId, node.tabId);
  assert.equal(tabs[3].parentTabId, 2);
  if (workspaceId) assert.deepEqual(ws.rootOrder, [
    { kind: 'tab', tabId: 4 }, { kind: 'divider', id: 'line' }, { kind: 'tab', tabId: node.tabId },
  ]);
  const entry = createHistoryEntry(before, state, '替换为虚拟标签页');
  applyHistoryEntry(state, entry, 'undo');
  assert.deepEqual(state.tabs, before.tabs);
  if (workspaceId) assert.deepEqual(ws.rootOrder, before.workspaces[0].rootOrder);
  applyHistoryEntry(state, entry, 'redo');
  assert.equal(tabs[2].parentTabId, node.tabId);
});

test('multi-select follows visual order, keeps dividers and never detaches selected descendants', () => {
  const { state, tabs, ws, create } = fixture();
  const before = structuredClone(state);
  const parent = create({ mode: 'wrap', tabIds: [3, 1, 4] });
  assert.deepEqual(ws.rootOrder, [{ kind: 'tab', tabId: parent.tabId }, { kind: 'divider', id: 'line' }]);
  assert.equal(tabs[1].parentTabId, parent.tabId);
  assert.equal(tabs[3].parentTabId, 2);
  assert.ok(tabs[4].order < tabs[1].order);
  const entry = createHistoryEntry(before, state, '新建虚拟标签页');
  applyHistoryEntry(state, entry, 'undo');
  assert.deepEqual(state.tabs, before.tabs);
  assert.deepEqual(state.workspaces[0].rootOrder, before.workspaces[0].rootOrder);
  applyHistoryEntry(state, entry, 'redo');
  assert.equal(tabs[4].parentTabId, parent.tabId);
});

test('blank blocks persist immediately and wrap selected roots and nested branches in visual order', () => {
  for (const [tabIds, expected] of [
    [[1], [1]], [[2], [2]], [[3, 4, 1], [4, 1]], [[2, 4], [4, 2]],
  ]) {
    const { tabs, ws, create } = fixture();
    const parent = create({ mode: 'wrap', tabIds }, '  ');
    assert.equal(parent.title, '');
    const rows = buildWorkspaceRootRows(Object.values(tabs), ws.dividers, ws.rootOrder);
    const branches = rows.flatMap(row => row.kind === 'tab' ? [row.item, ...row.item.children] : []);
    const branch = branches.find(item => item.node === parent);
    assert.deepEqual(branch.children.map(child => child.node.tabId), expected);
    assert.equal(branch.depth, expected[0] === 2 ? 1 : 0);
    removeTabFromTree(tabs, parent.tabId, ws);
    assert.equal(tabs[3].parentTabId, 2);
  }
});

test('fixed descendants and stale cross-window selections reject atomically', () => {
  const { state, tabs, create } = fixture(null);
  tabs[3].positionPinned = true;
  tabs[4].windowId = 2;
  const original = structuredClone(state);
  assert.throws(() => create({ mode: 'wrap', tabIds: [1] }), /固定/);
  assert.throws(() => create({ mode: 'wrap', tabIds: [1,4] }), /位置/);
  assert.deepEqual(state, original);
});

test('search preserves virtual paths, counts only pages, and smart grouping respects manual trees', () => {
  const { tabs, state, create } = fixture(null);
  const parent = create({ mode: 'wrap', tabIds: [2] });
  const empty = create({ mode: 'root' }, '');
  empty.parentTabId = parent.tabId;
  const nodes = Object.values(tabs);
  const search = id => searchTree(nodes, t => t.tabId === id).map(t => t.tabId);
  assert.deepEqual(search(3), [1,2,3,parent.tabId]);
  assert.deepEqual(search(parent.tabId), [1,2,3,parent.tabId,empty.tabId]);
  assert.equal(realTabCount(nodes), 4);
  assert.equal(descendantCounts(nodes).get(parent.tabId), 2);
  assert.deepEqual(planSmartOrganize(state), []);
});

for (const workspaceId of ['ws', null]) test('real → virtual → real IDs remap on restart in ' + (workspaceId ?? 'ungrouped'), () => {
  const { tabs, ws, state, create } = fixture(workspaceId);
  const virtual = create({ mode: 'wrap', tabIds: [2] });
  const empty = create({ mode: 'root' }, '');
  const live = [1,2,3,4].map(id => ({ id: id + 50, windowId: 2, index: id, groupId: workspaceId ? 7 : -1, url: tabs[id].url }));
  ws.windowId = 2;
  const restored = workspaceId ? restoreWorkspaceTabs(state, live, false) : restoreUngroupedTabs(state, live, false);
  assert.equal(restored.size, 4);
  assert.equal(virtual.parentTabId, 51);
  assert.equal(restored.get(52).parentTabId, virtual.tabId);
  assert.equal(restored.get(53).parentTabId, 52);
  assert.equal(state.ungroupedRecoveryTabs, undefined);
  assert.equal(ws.recoveryTabs, undefined);
  if (workspaceId) assert.equal(ws.rootOrder.at(-1).tabId, empty.tabId);
  else assert.equal(empty.windowId, 2);
});

test('backup import retains empty virtual roots and nested metadata', async () => {
  const { state, create } = fixture();
  const empty = create({ mode: 'root' }, '');
  const node = create({ mode: 'wrap', tabIds: [1] }, '项目 🚀');
  node.collapsed = true;
  const { snapshots, invalid } = await normalizeSnapshotBackup(state);
  assert.equal(invalid.length, 0);
  const { tabs } = snapshots[0].data;
  assert.equal(tabs[empty.tabId].virtual, true);
  assert.equal(tabs[empty.tabId].title, '');
  assert.equal(tabs[node.tabId].title, '项目 🚀');
  assert.equal(tabs[node.tabId].collapsed, true);
  assert.equal(tabs[1].parentTabId, node.tabId);
});
