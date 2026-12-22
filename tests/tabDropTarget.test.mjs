import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/sidepanel/tabDropTarget.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'node',
});
const {
  OUTDENT_STEP_PX,
  classifyDropIntent,
  computeIndentStep,
  computeTabDropTarget,
  computeTailDropTarget,
  findLastVisibleEntry,
  formatDropLabel,
  offsetAtDepth,
  resolveAfterTarget,
} = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

function tab(tabId, parentTabId = null, order = tabId, collapsed = false) {
  return {
    tabId,
    workspaceId: 'ws-1',
    windowId: 1,
    parentTabId,
    order,
    collapsed,
    title: `Tab ${tabId}`,
    url: `https://example.com/${tabId}`,
    status: 'complete',
    active: false,
    discarded: false,
    audible: false,
    muted: false,
    autoTag: null,
    manualTag: null,
  };
}

function item(node, depth, children = []) {
  return { node, depth, children };
}

function makeScreenshotTree() {
  const fb = tab(1, null, 1);
  const matthew = tab(2, 1, 2);
  const threads = tab(3, 1, 3);
  const x = tab(4, 1, 4);
  const ytStudio = tab(5, 4, 5);
  const google = tab(6, 5, 6);
  const youtube = tab(7, 5, 7);

  const googleItem = item(google, 3);
  const youtubeItem = item(youtube, 3);
  const ytStudioItem = item(ytStudio, 2, [googleItem, youtubeItem]);
  const xItem = item(x, 1, [ytStudioItem]);
  const matthewItem = item(matthew, 1);
  const threadsItem = item(threads, 1);
  const fbItem = item(fb, 0, [matthewItem, threadsItem, xItem]);
  const rows = [{ kind: 'tab', item: fbItem }];

  return {
    nodes: { fb, matthew, threads, x, ytStudio, google, youtube },
    items: { fbItem, matthewItem, threadsItem, xItem, ytStudioItem, googleItem, youtubeItem },
    rows,
    indentStep: computeIndentStep(3),
  };
}

test('dragging the last nested child down into the tail outdents to its parent level and steps out smoothly on leftward pull', () => {
  const { nodes, rows, indentStep } = makeScreenshotTree();
  const treeLeft = 16;
  const youtubeAncestors = [nodes.fb, nodes.x, nodes.ytStudio, nodes.youtube];
  const dragOrigin = {
    tabId: nodes.youtube.tabId,
    depth: 3,
    ancestors: youtubeAncestors,
    clientX: 140,
    clientY: 285,
    rowLeft: treeLeft + offsetAtDepth(3, indentStep),
    rowHeight: 33,
    treeLeft,
  };

  const lastEntry = findLastVisibleEntry(rows, nodes.youtube.tabId, false);
  assert.equal(lastEntry?.kind, 'tab');
  assert.equal(lastEntry.item.node.tabId, nodes.google.tabId);

  // Straight downward drag into the bottom tail exits YouTube Studio (depth 2, sibling after YouTube Studio).
  const step1 = computeTailDropTarget({
    clientX: 140,
    treeLeft,
    lastEntry,
    source: nodes.youtube,
    indentStep,
    previousTarget: null,
    dragOrigin,
  });
  assert.equal(step1?.kind, 'tab');
  assert.equal(step1.mode, 'after');
  assert.equal(step1.targetDepth, 2);
  assert.equal(step1.targetParentTabId, nodes.x.tabId);
  assert.equal(step1.referenceTabId, nodes.ytStudio.tabId);

  // Dragging left inside the open slot steps out to depth 1 (after X) and depth 0 (after Facebook).
  const step2 = resolveAfterTarget(140 - OUTDENT_STEP_PX, step1.outdent, nodes.youtube.tabId, step1.tabId, indentStep);
  assert.equal(step2?.targetDepth, 1);
  assert.equal(step2?.targetParentTabId, nodes.fb.tabId);
  assert.equal(step2?.referenceTabId, nodes.x.tabId);

  const step3 = resolveAfterTarget(140 - OUTDENT_STEP_PX * 2, step2.outdent, nodes.youtube.tabId, step1.tabId, indentStep);
  assert.equal(step3?.targetDepth, 0);
  assert.equal(step3?.targetParentTabId, null);
  assert.equal(step3?.referenceTabId, nodes.fb.tabId);

  // Continuing left across the gutter boundary never jumps deeper.
  const stepGutter = resolveAfterTarget(treeLeft + 25, step3.outdent, nodes.youtube.tabId, step1.tabId, indentStep);
  assert.equal(stepGutter?.targetDepth, 0);
  assert.equal(stepGutter?.referenceTabId, nodes.fb.tabId);

  // Dragging back right steps cleanly back in to depth 1 and depth 2.
  const back1 = resolveAfterTarget(140 - OUTDENT_STEP_PX, stepGutter.outdent, nodes.youtube.tabId, step1.tabId, indentStep);
  assert.equal(back1?.targetDepth, 1);
  assert.equal(back1?.referenceTabId, nodes.x.tabId);

  const back2 = resolveAfterTarget(140, back1.outdent, nodes.youtube.tabId, step1.tabId, indentStep);
  assert.equal(back2?.targetDepth, 2);
  assert.equal(back2?.referenceTabId, nodes.ytStudio.tabId);
});

test('dragging a sibling onto the bottom edge of a nested row opens at its depth and allows horizontal slot outdent/indent', () => {
  const { nodes, items, indentStep } = makeScreenshotTree();
  const treeLeft = 16;
  const ytLeft = treeLeft + offsetAtDepth(3, indentStep);
  const ytAncestors = [nodes.fb, nodes.x, nodes.ytStudio, nodes.youtube];

  // Google dragged onto YouTube's bottom edge starts at depth 3 (reorder sibling after YouTube).
  const atBottom = computeTabDropTarget({
    clientX: 150,
    clientY: 299,
    rect: { top: 270, left: ytLeft, height: 33 },
    item: items.youtubeItem,
    ancestors: ytAncestors,
    source: nodes.google,
    indentStep,
    previousTarget: null,
    dragOrigin: null,
  });
  assert.equal(atBottom?.mode, 'after');
  assert.equal(atBottom?.targetDepth, 3);
  assert.equal(atBottom?.targetParentTabId, nodes.ytStudio.tabId);
  assert.equal(atBottom?.referenceTabId, nodes.youtube.tabId);

  // Pulling left in the open slot steps out 3 -> 2 -> 1 -> 0.
  const depth2 = resolveAfterTarget(150 - OUTDENT_STEP_PX, atBottom.outdent, nodes.google.tabId, atBottom.tabId, indentStep);
  assert.equal(depth2?.targetDepth, 2);
  assert.equal(depth2?.targetParentTabId, nodes.x.tabId);
  assert.equal(depth2?.referenceTabId, nodes.ytStudio.tabId);

  const depth1 = resolveAfterTarget(150 - OUTDENT_STEP_PX * 2, depth2.outdent, nodes.google.tabId, atBottom.tabId, indentStep);
  assert.equal(depth1?.targetDepth, 1);
  assert.equal(depth1?.targetParentTabId, nodes.fb.tabId);
  assert.equal(depth1?.referenceTabId, nodes.x.tabId);

  const depth0 = resolveAfterTarget(150 - OUTDENT_STEP_PX * 3, depth1.outdent, nodes.google.tabId, atBottom.tabId, indentStep);
  assert.equal(depth0?.targetDepth, 0);
  assert.equal(depth0?.targetParentTabId, null);
  assert.equal(depth0?.referenceTabId, nodes.fb.tabId);

  // Pulling right returns all the way to depth 3.
  const back3 = resolveAfterTarget(150, depth0.outdent, nodes.google.tabId, atBottom.tabId, indentStep);
  assert.equal(back3?.targetDepth, 3);
  assert.equal(back3?.referenceTabId, nodes.youtube.tabId);
});

test('pulling a depth-1 child horizontally left on its own row band outdents to root instead of nesting under the next sibling', () => {
  const { nodes, items, indentStep } = makeScreenshotTree();
  const treeLeft = 16;
  const depth1Left = treeLeft + offsetAtDepth(1, indentStep);
  const dragOrigin = {
    tabId: nodes.matthew.tabId,
    depth: 1,
    ancestors: [nodes.fb, nodes.matthew],
    clientX: 140,
    clientY: 50,
    rowLeft: depth1Left,
    rowHeight: 33,
    treeLeft,
  };

  // Threads slid up into y=35..68 when Matthew lifted; dragging left at y=50 must outdent Matthew, not nest in Threads.
  const outdented = computeTabDropTarget({
    clientX: 140 - OUTDENT_STEP_PX,
    clientY: 50,
    rect: { top: 35, left: depth1Left, height: 33 },
    item: items.threadsItem,
    ancestors: [nodes.fb, nodes.threads],
    source: nodes.matthew,
    indentStep,
    previousTarget: null,
    dragOrigin,
  });
  assert.equal(outdented?.mode, 'after');
  assert.equal(outdented?.targetDepth, 0);
  assert.equal(outdented?.targetParentTabId, null);
  assert.equal(outdented?.referenceTabId, nodes.fb.tabId);
});

test('dragging a depth-1 child straight down to the bottom tail exits its parent to root', () => {
  const { nodes, rows, indentStep } = makeScreenshotTree();
  const treeLeft = 16;
  const dragOrigin = {
    tabId: nodes.matthew.tabId,
    depth: 1,
    ancestors: [nodes.fb, nodes.matthew],
    clientX: 140,
    clientY: 50,
    rowLeft: treeLeft + offsetAtDepth(1, indentStep),
    rowHeight: 33,
    treeLeft,
  };

  const lastEntry = findLastVisibleEntry(rows, nodes.matthew.tabId, false);
  assert.equal(lastEntry?.kind, 'tab');
  assert.equal(lastEntry.item.node.tabId, nodes.youtube.tabId);

  const dropped = computeTailDropTarget({
    clientX: 140,
    treeLeft,
    lastEntry,
    source: nodes.matthew,
    indentStep,
    previousTarget: null,
    dragOrigin,
  });
  assert.equal(dropped?.kind, 'tab');
  assert.equal(dropped.mode, 'after');
  assert.equal(dropped.targetDepth, 0);
  assert.equal(dropped.targetParentTabId, null);
  assert.equal(dropped.referenceTabId, nodes.fb.tabId);
});

test('dragging an only child down into the tail makes it a sibling after its parent', () => {
  const parent = tab(10, null, 1);
  const onlyChild = tab(11, 10, 2);
  const rows = [{ kind: 'tab', item: item(parent, 0, [item(onlyChild, 1)]) }];
  const indentStep = computeIndentStep(1);
  const treeLeft = 16;

  const lastEntry = findLastVisibleEntry(rows, onlyChild.tabId, false);
  assert.equal(lastEntry?.kind, 'tab');
  assert.equal(lastEntry.item.node.tabId, parent.tabId);

  const target = computeTailDropTarget({
    clientX: 120,
    treeLeft,
    lastEntry,
    source: onlyChild,
    indentStep,
    previousTarget: null,
    dragOrigin: {
      tabId: onlyChild.tabId,
      depth: 1,
      ancestors: [parent, onlyChild],
      clientX: 120,
      clientY: 50,
      rowLeft: treeLeft + offsetAtDepth(1, indentStep),
      rowHeight: 33,
      treeLeft,
    },
  });
  assert.equal(target?.kind, 'tab');
  assert.equal(target.mode, 'after');
  assert.equal(target.targetDepth, 0);
  assert.equal(target.targetParentTabId, null);
  assert.equal(target.referenceTabId, parent.tabId);
});

test('diagonal drag from right side of a root tab to bottom edge of a deep tab keeps the deep sibling parent', () => {
  const chain = Array.from({ length: 9 }, (_, d) => tab(100 + d, d ? 99 + d : null, d));
  const root2 = tab(200, null, 100);
  const indentStep = computeIndentStep(8);
  const treeLeft = 16;
  const deepLeft = treeLeft + offsetAtDepth(8, indentStep);
  const deepItem = item(chain[8], 8);

  const target = computeTabDropTarget({
    clientX: deepLeft + 35,
    clientY: 299,
    rect: { top: 270, left: deepLeft, height: 33 },
    item: deepItem,
    ancestors: chain,
    source: root2,
    indentStep,
    previousTarget: null,
    dragOrigin: {
      tabId: root2.tabId,
      depth: 0,
      ancestors: [root2],
      clientX: 240,
      clientY: 320,
      rowLeft: treeLeft,
      rowHeight: 33,
      treeLeft,
    },
  });
  assert.equal(target?.mode, 'after');
  assert.equal(target?.targetDepth, 8);
  assert.equal(target?.targetParentTabId, 107);
  assert.equal(target?.referenceTabId, 108);
});

test('direct left-gutter drag at compressed depth 8 maps to exact rendered ancestor levels', () => {
  const chain = Array.from({ length: 9 }, (_, d) => tab(100 + d, d ? 99 + d : null, d));
  const indentStep = computeIndentStep(8);
  const treeLeft = 16;
  const deepLeft = treeLeft + offsetAtDepth(8, indentStep);
  const deepItem = item(chain[8], 8);

  const dragOrigin = {
    tabId: 108,
    depth: 8,
    ancestors: chain,
    clientX: deepLeft + 57,
    clientY: 280,
    rowLeft: deepLeft,
    rowHeight: 33,
    treeLeft,
  };

  const level5 = computeTabDropTarget({
    clientX: deepLeft - 6,
    clientY: 299,
    rect: { top: 270, left: deepLeft, height: 33 },
    item: deepItem,
    ancestors: chain,
    source: chain[8],
    indentStep,
    previousTarget: null,
    dragOrigin,
  });
  assert.equal(level5?.targetDepth, 5);
  assert.equal(level5?.targetParentTabId, 104);
  assert.equal(level5?.referenceTabId, 105);

  const level0 = computeTabDropTarget({
    clientX: deepLeft - 36,
    clientY: 299,
    rect: { top: 270, left: deepLeft, height: 33 },
    item: deepItem,
    ancestors: chain,
    source: chain[8],
    indentStep,
    previousTarget: null,
    dragOrigin,
  });
  assert.equal(level0?.targetDepth, 0);
  assert.equal(level0?.targetParentTabId, null);
  assert.equal(level0?.referenceTabId, 100);
});

test('prevents cycles when dragging an ancestor into its own subtree while still allowing outdent above itself', () => {
  const { nodes, items, indentStep } = makeScreenshotTree();
  const treeLeft = 16;
  const googleLeft = treeLeft + offsetAtDepth(3, indentStep);
  const googleAncestors = [nodes.fb, nodes.x, nodes.ytStudio, nodes.google];

  // X cannot drop after Google (inside X's own subtree).
  const cycle = computeTabDropTarget({
    clientX: 140,
    clientY: 266,
    rect: { top: 237, left: googleLeft, height: 33 },
    item: items.googleItem,
    ancestors: googleAncestors,
    source: nodes.x,
    indentStep,
    previousTarget: null,
    dragOrigin: null,
  });
  assert.equal(cycle, null);

  // Pulling X into the root gutter (depth 0) after Facebook IS valid and not a cycle.
  const outToRoot = computeTabDropTarget({
    clientX: treeLeft + 2,
    clientY: 266,
    rect: { top: 237, left: googleLeft, height: 33 },
    item: items.googleItem,
    ancestors: googleAncestors,
    source: nodes.x,
    indentStep,
    previousTarget: null,
    dragOrigin: null,
  });
  assert.equal(outToRoot?.targetDepth, 0);
  assert.equal(outToRoot?.targetParentTabId, null);
  assert.equal(outToRoot?.referenceTabId, nodes.fb.tabId);
});

test('findLastVisibleEntry stops at collapsed branches unless forceExpanded is true', () => {
  const root = tab(1, null, 1, true);
  const child = tab(2, 1, 2);
  const rows = [{ kind: 'tab', item: item(root, 0, [item(child, 1)]) }];

  const collapsed = findLastVisibleEntry(rows, null, false);
  assert.equal(collapsed?.kind, 'tab');
  assert.equal(collapsed.item.node.tabId, 1);

  const expanded = findLastVisibleEntry(rows, null, true);
  assert.equal(expanded?.kind, 'tab');
  assert.equal(expanded.item.node.tabId, 2);
});

test('classifyDropIntent and formatDropLabel distinguish sibling, nest, outdent, and root across all edge cases', () => {
  const { nodes } = makeScreenshotTree();
  const otherRoot = tab(20, null, 20);
  const otherChild = tab(21, 20, 21);
  nodes.fb.title = 'Facebook';
  nodes.x.title = 'X';
  nodes.ytStudio.title = 'YouTube Studio';
  nodes.google.title = 'Google';
  nodes.youtube.title = 'YouTube';
  otherRoot.title = 'Docs';
  otherChild.title = 'API';

  const byId = new Map([
    ...Object.values(nodes).map((n) => [n.tabId, n]),
    [otherRoot.tabId, otherRoot],
    [otherChild.tabId, otherChild],
  ]);
  const lookup = (id) => byId.get(id);
  const titleOf = (id) => byId.get(id)?.title;

  // 1. Same parent reorder => sibling (no label)
  const sameParent = classifyDropIntent(
    nodes.youtube,
    { kind: 'tab', tabId: nodes.google.tabId, mode: 'before', targetDepth: 3, targetParentTabId: nodes.ytStudio.tabId, referenceTabId: nodes.google.tabId },
    lookup,
    'ws-1',
  );
  assert.deepEqual(sameParent, { intent: 'sibling' });
  assert.equal(formatDropLabel(sameParent, titleOf), null);

  // 2. Root-to-root reorder => sibling (not leaving a tree)
  const rootToRoot = classifyDropIntent(
    nodes.fb,
    { kind: 'tab', tabId: otherRoot.tabId, mode: 'after', targetDepth: 0, targetParentTabId: null, referenceTabId: otherRoot.tabId },
    lookup,
    'ws-1',
  );
  assert.deepEqual(rootToRoot, { intent: 'sibling' });

  // 3. Root-to-divider => sibling
  assert.deepEqual(
    classifyDropIntent(nodes.fb, { kind: 'divider', dividerId: 'd1', mode: 'after' }, lookup, 'ws-1'),
    { intent: 'sibling' },
  );

  // 4. Nested-to-divider => root (leaving tree)
  const nestedToDivider = classifyDropIntent(
    nodes.youtube,
    { kind: 'divider', dividerId: 'd1', mode: 'before' },
    lookup,
    'ws-1',
  );
  assert.deepEqual(nestedToDivider, { intent: 'root' });
  assert.deepEqual(formatDropLabel(nestedToDivider, titleOf), { prefix: '移出到根级' });

  // 5. Nested tab outdenting to parent level inside tree => outdent with reference sibling title
  const toYtStudioLevel = classifyDropIntent(
    nodes.youtube,
    { kind: 'tab', tabId: nodes.google.tabId, mode: 'after', targetDepth: 2, targetParentTabId: nodes.x.tabId, referenceTabId: nodes.ytStudio.tabId },
    lookup,
    'ws-1',
  );
  assert.deepEqual(toYtStudioLevel, { intent: 'outdent', labelTabId: nodes.ytStudio.tabId });
  assert.deepEqual(formatDropLabel(toYtStudioLevel, titleOf), { prefix: '与「', name: 'YouTube Studio', suffix: '」同级' });

  // 6. Nested tab outdenting to grandparent level => outdent with grandparent title
  const toXLevel = classifyDropIntent(
    nodes.youtube,
    { kind: 'tab', tabId: nodes.google.tabId, mode: 'after', targetDepth: 1, targetParentTabId: nodes.fb.tabId, referenceTabId: nodes.x.tabId },
    lookup,
    'ws-1',
  );
  assert.deepEqual(toXLevel, { intent: 'outdent', labelTabId: nodes.x.tabId });
  assert.deepEqual(formatDropLabel(toXLevel, titleOf), { prefix: '与「', name: 'X', suffix: '」同级' });

  // 7. Nested tab outdenting all the way to depth 0 => root
  const toRoot = classifyDropIntent(
    nodes.youtube,
    { kind: 'tab', tabId: nodes.google.tabId, mode: 'after', targetDepth: 0, targetParentTabId: null, referenceTabId: nodes.fb.tabId },
    lookup,
    'ws-1',
  );
  assert.deepEqual(toRoot, { intent: 'root' });
  assert.deepEqual(formatDropLabel(toRoot, titleOf), { prefix: '移出到根级' });

  // 8. Explicit nest mode => nest with target parent title
  const nestMode = classifyDropIntent(
    nodes.youtube,
    { kind: 'tab', tabId: nodes.google.tabId, mode: 'nest', childIndex: 0, targetDepth: 4, targetParentTabId: nodes.google.tabId, referenceTabId: nodes.google.tabId },
    lookup,
    'ws-1',
  );
  assert.deepEqual(nestMode, { intent: 'nest', labelTabId: nodes.google.tabId });
  assert.deepEqual(formatDropLabel(nestMode, titleOf), { prefix: '成为「', name: 'Google', suffix: '」子级' });

  // 9. Moving into a different tree's child slot (before/after) => nest under new parent
  const crossTreeChild = classifyDropIntent(
    nodes.youtube,
    { kind: 'tab', tabId: otherChild.tabId, mode: 'after', targetDepth: 1, targetParentTabId: otherRoot.tabId, referenceTabId: otherChild.tabId },
    lookup,
    'ws-1',
  );
  assert.deepEqual(crossTreeChild, { intent: 'nest', labelTabId: otherRoot.tabId });
  assert.deepEqual(formatDropLabel(crossTreeChild, titleOf), { prefix: '成为「', name: 'Docs', suffix: '」子级' });

  // 10. Moving shallower sibling deeper into another branch of the same tree => nest under new parent
  const deeperBranch = classifyDropIntent(
    nodes.matthew,
    { kind: 'tab', tabId: nodes.google.tabId, mode: 'after', targetDepth: 3, targetParentTabId: nodes.ytStudio.tabId, referenceTabId: nodes.google.tabId },
    lookup,
    'ws-1',
  );
  assert.deepEqual(deeperBranch, { intent: 'nest', labelTabId: nodes.ytStudio.tabId });
});
