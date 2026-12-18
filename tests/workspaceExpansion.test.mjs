import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/shared/workspaceExpansion.ts'], bundle: true,
  format: 'esm', write: false, platform: 'node' });
const { syncWorkspaceExpansion } = await import('data:text/javascript;base64,' +
  Buffer.from(bundle.outputFiles[0].text).toString('base64'));

function fixture() {
  const workspaces = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({
    id, name: '同名', collapsed: false, windowId: i % 2 + 1,
  }));
  return { settings: { maxExpandedWorkspaces: 2 }, workspaces, expandedWorkspaceIds: ['e', 'b', 'a', 'd', 'c', 'f'] };
}

test('limits apply per window in opening order even after a rename and card reorder', () => {
  const state = fixture();
  state.workspaces.reverse();
  state.workspaces[0].name = '改名';
  const events = [];
  const record = (ws, limit) => events.push([ws.id, limit]);
  syncWorkspaceExpansion(state, record);
  assert.deepEqual(events, [['b',2], ['e',2]]);
  assert.deepEqual(state.expandedWorkspaceIds, ['a', 'd', 'c', 'f']);
  assert.deepEqual(state.workspaces.filter(w => w.collapsed).map(w => w.id), ['e', 'b']);
  const saved = structuredClone(state);
  syncWorkspaceExpansion(state, record);
  assert.equal(events.length, 2);
  assert.deepEqual(state, saved);
});

test('stale, closed and repeated IDs do not consume slots, reopened cards become newest', () => {
  const state = fixture();
  state.expandedWorkspaceIds = ['deleted', 'e', 'e', 'a', 'd', 'c', 'a'];
  state.workspaces[2].collapsed = true;
  syncWorkspaceExpansion(state);
  assert.deepEqual(state.expandedWorkspaceIds, ['e', 'a', 'b', 'f']);
  state.workspaces[2].collapsed = false;
  syncWorkspaceExpansion(state);
  assert.deepEqual(state.expandedWorkspaceIds, ['a', 'b', 'f', 'c']);
});

test('moving a card while unlimited then enabling limits only folds excess cards in their current window', () => {
  const state = fixture();
  state.settings.limitExpandedWorkspaces = false;
  delete state.expandedWorkspaceIds;
  syncWorkspaceExpansion(state);
  assert.deepEqual(state.expandedWorkspaceIds, ['a', 'b', 'c', 'd', 'e', 'f']);
  state.workspaces[4].windowId = 2;
  state.settings.limitExpandedWorkspaces = true;
  syncWorkspaceExpansion(state);
  assert.deepEqual(state.expandedWorkspaceIds, ['a', 'c', 'e', 'f']);
  state.settings.maxExpandedWorkspaces = 10;
  syncWorkspaceExpansion(state);
  assert.deepEqual(state.expandedWorkspaceIds, ['a', 'c', 'e', 'f']);
});
