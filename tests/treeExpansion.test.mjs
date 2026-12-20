import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/shared/treeExpansion.ts'], bundle: true,
  format: 'esm', write: false, platform: 'node' });
const { syncTreeExpansion, setTabExpansionOrder, revealTabInTree } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].text).toString('base64'));

function tab(tabId, workspaceId, order, parentTabId = null, collapsed = false, windowId = 1, active = false) {
  return { tabId, workspaceId, windowId, parentTabId, order, collapsed, title: String(tabId), url: '',
    active, discarded: false, audible: false, muted: false, autoTag: null, manualTag: null,
    openedExternally: false };
}

test('limits expanded root trees independently for each workspace and keeps the newest open', () => {
  const state = {
    settings: { maxExpandedTrees: 1 },
    expandedTreeIds: [1, 3, 5],
    tabs: {
      1: tab(1, 'a', 1), 2: tab(2, 'a', 1, 1),
      3: tab(3, 'a', 2), 4: tab(4, 'a', 2, 3),
      5: tab(5, 'b', 1), 6: tab(6, 'b', 1, 5),
    },
  };
  const collapsed = [];
  syncTreeExpansion(state, (node, limit) => collapsed.push([node.tabId, limit]));
  assert.deepEqual(state.expandedTreeIds, [3, 5]);
  assert.equal(state.tabs[1].collapsed, true);
  assert.equal(state.tabs[3].collapsed, false);
  assert.equal(state.tabs[5].collapsed, false);
  assert.deepEqual(collapsed, [[1, 1]]);
});

test('opening a collapsed root makes it newest and unlimited mode preserves all roots', () => {
  const state = {
    settings: { maxExpandedTrees: 1 },
    expandedTreeIds: [1],
    tabs: {
      1: tab(1, 'a', 1), 2: tab(2, 'a', 1, 1),
      3: tab(3, 'a', 2, null, true), 4: tab(4, 'a', 2, 3),
    },
  };
  state.tabs[3].collapsed = false;
  setTabExpansionOrder(state, state.tabs[3]);
  syncTreeExpansion(state);
  assert.deepEqual(state.expandedTreeIds, [3]);
  assert.equal(state.tabs[1].collapsed, true);

  state.settings.limitExpandedTrees = false;
  state.tabs[1].collapsed = false;
  setTabExpansionOrder(state, state.tabs[1]);
  syncTreeExpansion(state);
  assert.deepEqual(state.expandedTreeIds, [3, 1]);
  assert.equal(state.tabs[1].collapsed, false);
});

test('nested branches do not consume the root-tree slots', () => {
  const state = {
    settings: { maxExpandedTrees: 1 },
    expandedTreeIds: [],
    tabs: {
      1: tab(1, 'a', 1), 2: tab(2, 'a', 1, 1), 3: tab(3, 'a', 1, 2),
      4: tab(4, 'a', 2), 5: tab(5, 'a', 2, 4),
    },
  };
  syncTreeExpansion(state);
  assert.deepEqual(state.expandedTreeIds, [4]);
  assert.equal(state.tabs[1].collapsed, true);
  assert.equal(state.tabs[2].collapsed, false);
  assert.equal(state.tabs[4].collapsed, false);
});

test('revealTabInTree expands collapsed ancestors and promotes root so limit folds older tree', () => {
  const state = {
    settings: { maxExpandedTrees: 1 },
    expandedTreeIds: [10],
    tabs: {
      1: tab(1, 'a', 1, null, true),
      2: tab(2, 'a', 1, 1, true),
      3: tab(3, 'a', 1, 2, false),
      10: tab(10, 'a', 2, null, false),
      11: tab(11, 'a', 1, 10, false),
    },
  };
  assert.equal(revealTabInTree(state, 3), true);
  syncTreeExpansion(state);
  assert.equal(state.tabs[1].collapsed, false);
  assert.equal(state.tabs[2].collapsed, false);
  assert.equal(state.tabs[10].collapsed, true);
  assert.deepEqual(state.expandedTreeIds, [1]);
});

test('seeding untracked roots keeps the tree containing the active tab open', () => {
  const state = {
    settings: { maxExpandedTrees: 1 },
    expandedTreeIds: [],
    tabs: {
      1: tab(1, 'a', 1, null, false),
      2: tab(2, 'a', 1, 1, false, 1, true),
      3: tab(3, 'a', 2, null, false),
      4: tab(4, 'a', 1, 3, false),
    },
  };
  syncTreeExpansion(state);
  assert.equal(state.tabs[1].collapsed, false);
  assert.equal(state.tabs[3].collapsed, true);
  assert.deepEqual(state.expandedTreeIds, [1]);
});

test('effective root detection ignores cross-workspace parent pointers and scopes ungrouped per window', () => {
  const state = {
    settings: { maxExpandedTrees: 1 },
    expandedTreeIds: [],
    tabs: {
      // Tab 1 has stale parentTabId from workspace b; in workspace a it is an effective root.
      99: tab(99, 'b', 1, null, false, 1),
      1: tab(1, 'a', 1, 99, false, 1),
      2: tab(2, 'a', 1, 1, false, 1),
      3: tab(3, 'a', 2, null, false, 1),
      4: tab(4, 'a', 1, 3, false, 1),
      // Ungrouped roots in two different windows count independently.
      10: tab(10, null, 1, null, false, 1),
      11: tab(11, null, 1, 10, false, 1),
      20: tab(20, null, 1, null, false, 2),
      21: tab(21, null, 1, 20, false, 2),
    },
  };
  syncTreeExpansion(state);
  assert.equal(state.tabs[1].collapsed, true);
  assert.equal(state.tabs[3].collapsed, false);
  assert.equal(state.tabs[10].collapsed, false);
  assert.equal(state.tabs[20].collapsed, false);
});
