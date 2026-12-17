import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/shared/treeColors.ts', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const {
  assignTreeColors,
  clampPercent,
  DEFAULT_TREE_BACKGROUND_OPACITY,
  DEFAULT_TREE_COLORS,
  indexTreeRoots,
  resolveTreeBackgroundOpacity,
  setTreeColor,
  visibleTreeColor,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const tab = (tabId, parentTabId = null) => ({ tabId, parentTabId, workspaceId: 'ws', windowId: 1, order: tabId });
function fixture() {
  const rootOrder = [5, 3, 1].map(tabId => ({ kind: 'tab', tabId }));
  return {
    settings: {}, workspaces: [{ id: 'ws', rootOrder }],
    tabs: { 1: tab(1), 2: tab(2, 1), 3: tab(3), 4: tab(4, 3), 5: tab(5), 6: tab(6, 5) },
  };
}

test('initial colors use workspace order and survive reordering', () => {
  const state = fixture();
  const colors = () => [5, 3, 1].map(id => state.tabs[id].autoTreeColor);
  assignTreeColors(state);
  assert.deepEqual(colors(), ['green', 'purple', 'orange']);
  state.workspaces[0].rootOrder.reverse();
  assignTreeColors(state);
  assert.deepEqual(colors(), ['green', 'purple', 'orange']);
});

test('new roots avoid both neighbors, including manual colors', () => {
  const state = fixture();
  setTreeColor(state.tabs, 5, 'purple');
  state.tabs[1].autoTreeColor = 'orange';
  assignTreeColors(state);
  assert.equal(state.tabs[3].autoTreeColor, 'blue');
  assert.equal(state.tabs[5].treeColor, 'purple');
  assert.equal(state.tabs[1].autoTreeColor, 'orange');
});

test('losing the last child hides both colors and keeps the choices for the next child', () => {
  const state = fixture();
  assignTreeColors(state);
  const root = state.tabs[5];
  const color = (children, settings = {}) => visibleTreeColor(root, children, { ...DEFAULT_TREE_COLORS, ...settings })?.id;
  assert.equal(color(false), undefined);
  assert.equal(color(true, { automatic: false }), undefined);
  assert.equal(setTreeColor(state.tabs, 5, 'pink'), true);
  delete state.tabs[6];
  assert.equal(color(false), undefined);
  assert.equal(color(false, { automatic: false }), undefined);
  assert.equal(setTreeColor(state.tabs, 5, 'auto'), false);
  assert.equal(setTreeColor(state.tabs, 5, 'blue'), false);
  state.tabs[7] = tab(7, 5);
  assert.equal(color(true, { automatic: false }), 'pink');
  assert.equal(color(true, { enabled: false }), undefined);
  setTreeColor(state.tabs, 5, 'none');
  assert.equal(color(true), undefined);
  setTreeColor(state.tabs, 5, 'auto');
  assert.equal(color(true), 'green');
  assert.equal(setTreeColor(state.tabs, 5, 'invalid'), false);
  assert.equal(setTreeColor(state.tabs, 7, 'pink'), false);
});

test('a saved color on a standalone tab does not affect neighboring trees', () => {
  const state = fixture();
  delete state.tabs[6];
  state.tabs[5].treeColor = 'green';
  assignTreeColors(state);
  assert.equal(state.tabs[3].autoTreeColor, 'green');
  assert.equal(state.tabs[1].autoTreeColor, 'purple');
});

test('a child in another window or workspace cannot enable tree colors', () => {
  const { tabs } = fixture();
  tabs[6].windowId = 2;
  assert.equal(setTreeColor(tabs, 5, 'blue'), false);
  tabs[6].windowId = 1;
  tabs[6].workspaceId = null;
  assert.equal(setTreeColor(tabs, 5, 'blue'), false);
});

test('filtered descendants inherit the original root even if it appears later in the tab map', () => {
  const { tabs } = fixture();
  tabs[3].parentTabId = 5;
  const { roots, parents } = indexTreeRoots(tabs);
  assert.equal(roots.get(4), tabs[5]);
  assert.equal(roots.get(3), tabs[5]);
  assert.ok(parents.has(5));
  tabs[4].windowId = 2;
  assert.equal(indexTreeRoots(tabs).roots.get(4), tabs[4]);
});

test('tree background opacity resolves percentage directly and falls back cleanly from legacy intensity', () => {
  assert.equal(resolveTreeBackgroundOpacity(undefined), DEFAULT_TREE_BACKGROUND_OPACITY);
  assert.equal(resolveTreeBackgroundOpacity({ intensity: 'subtle' }), DEFAULT_TREE_BACKGROUND_OPACITY);
  assert.equal(resolveTreeBackgroundOpacity({ intensity: 'soft' }), 50);
  assert.equal(resolveTreeBackgroundOpacity({ intensity: 'strong' }), 90);
  assert.equal(resolveTreeBackgroundOpacity({ intensity: 'strong', backgroundOpacity: 0 }), 0);
  assert.equal(resolveTreeBackgroundOpacity({ backgroundOpacity: 135 }), 100);
  assert.equal(clampPercent(-5, 18), 0);
  assert.equal(clampPercent(42.6, 18), 43);
  assert.equal(clampPercent(Number.NaN, 18), 18);
});

test('empty virtual blocks can be colored and nested blocks inherit until explicitly recolored', () => {
  const block = { ...tab(-2), virtual: true, autoTreeColor: 'orange' };
  const tabs = { 1: tab(1), '-2': block };
  const visible = () => visibleTreeColor(block, false, DEFAULT_TREE_COLORS)?.id;
  assert.equal(visible(), 'orange');
  assert.ok(setTreeColor(tabs, -2, 'blue'));
  assert.equal(visible(), 'blue');
  block.parentTabId = 1;
  assert.ok(setTreeColor(tabs, -2, 'purple'));
  assert.equal(visible(), 'purple');
  assert.ok(setTreeColor(tabs, -2, 'auto'));
  assert.equal(visible(), undefined);
  block.parentTabId = null;
  assert.equal(visible(), 'orange');
});
