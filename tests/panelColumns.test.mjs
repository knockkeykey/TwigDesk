import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/sidepanel/panelColumns.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'node',
});
const {
  PANEL_COLUMN_MIN_WIDTH,
  PANEL_COLUMN_GAP,
  computePanelColumns,
  distributeIntoColumns,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

test('computePanelColumns adapts cleanly to width and caps at item count', () => {
  assert.equal(computePanelColumns(0, 10), 1);
  assert.equal(computePanelColumns(420, 10), 1);
  assert.equal(computePanelColumns(PANEL_COLUMN_MIN_WIDTH * 2 + PANEL_COLUMN_GAP - 1, 10), 1);
  assert.equal(computePanelColumns(PANEL_COLUMN_MIN_WIDTH * 2 + PANEL_COLUMN_GAP, 10), 2);
  assert.equal(computePanelColumns(PANEL_COLUMN_MIN_WIDTH * 3 + PANEL_COLUMN_GAP * 2, 10), 3);
  assert.equal(computePanelColumns(PANEL_COLUMN_MIN_WIDTH * 4 + PANEL_COLUMN_GAP * 3, 10), 4);
  // Caps column count when fewer items are visible (e.g. search results)
  assert.equal(computePanelColumns(1200, 1), 1);
  assert.equal(computePanelColumns(1200, 2), 2);
  assert.equal(computePanelColumns(1200, 0), 1);
});

test('distributeIntoColumns lays out items in row-major order across columns', () => {
  assert.deepEqual(
    distributeIntoColumns(['a', 'b', 'c', 'd', 'e'], 2),
    [['a', 'c', 'e'], ['b', 'd']],
  );
  assert.deepEqual(
    distributeIntoColumns(['a', 'b', 'c', 'd', 'e'], 3),
    [['a', 'd'], ['b', 'e'], ['c']],
  );
});

test('distributeIntoColumns places drag indicator at target slot and keeps lifted item in original column', () => {
  const items = ['a', 'b', 'c', 'd'];
  // Lifting index 0 ('a'), hovering slot 0 (its own spot): visible [IND, b, c, d]
  assert.deepEqual(
    distributeIntoColumns(items, 2, { source: 0, slot: 0, indicator: 'IND' }),
    [['IND', 'c', 'a'], ['b', 'd']],
  );
  // Hovering slot 1 (Col 1 Row 0): visible [b, IND, c, d], lifted 'a' stays in Col 0
  assert.deepEqual(
    distributeIntoColumns(items, 2, { source: 0, slot: 1, indicator: 'IND' }),
    [['b', 'c', 'a'], ['IND', 'd']],
  );
  // Hovering slot 3 (end): visible [b, c, d, IND], lifted 'a' stays in Col 0
  assert.deepEqual(
    distributeIntoColumns(items, 2, { source: 0, slot: 3, indicator: 'IND' }),
    [['b', 'd', 'a'], ['c', 'IND']],
  );
  // Outside drop zone (slot: null): visible [b, c, d], lifted 'a' stays in Col 0
  assert.deepEqual(
    distributeIntoColumns(items, 2, { source: 0, slot: null, indicator: 'IND' }),
    [['b', 'd', 'a'], ['c']],
  );
});
