import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import vm from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: `export { triggerArrivalFlash } from './src/shared/motion';
               export { TabCloseFocus } from './src/shared/tabCloseFocus';`,
    resolveDir: process.cwd(),
  },
  bundle: true, write: false, platform: 'node', format: 'iife', globalName: 'api',
  define: { 'process.env.NODE_ENV': '"production"' },
});

function setup() {
  const timers = new Map();
  let id = 0;
  const window = {
    setTimeout(fn) { timers.set(++id, fn); return id; },
    clearTimeout(key) { timers.delete(key); },
  };
  const context = vm.createContext({ window });
  vm.runInContext(outputFiles[0].text, context);
  return { ...context.api, timers };
}

function flashTarget() {
  const el = new EventTarget();
  const classes = new Set();
  el.classList = { add: name => classes.add(name), remove: name => classes.delete(name) };
  return { el, highlighted: () => classes.has('causal-arrival-flash'),
    listeners: () => getEventListeners(el, 'animationend').length };
}

test('1000 arrival timeouts on one surviving row leave no animation listeners', () => {
  const { triggerArrivalFlash, timers } = setup();
  const { el, highlighted, listeners } = flashTarget();
  for (let i = 0; i < 1000; i++) {
    triggerArrivalFlash(el);
    assert.ok(highlighted());
    const [[id, expire]] = timers;
    timers.delete(id);
    expire();
    assert.ok(!highlighted());
  }
  assert.equal(timers.size, 0);
  assert.equal(listeners(), 0);
});

test('retrigger replaces the previous flash and a late timeout cannot clear its replacement', () => {
  const { triggerArrivalFlash, timers } = setup();
  const { el, highlighted, listeners } = flashTarget();
  triggerArrivalFlash(el);
  const [oldTimeout] = timers.values();
  triggerArrivalFlash(el);
  assert.equal(listeners(), 1);
  assert.equal(timers.size, 1);
  oldTimeout();
  assert.ok(highlighted());
  el.dispatchEvent(new Event('animationend'));
  assert.ok(!highlighted());
  assert.equal(listeners(), 0);
  assert.equal(timers.size, 0);
});

function focusHarness() {
  const { TabCloseFocus } = setup();
  const live = new Map([[1, { id: 1, windowId: 1, active: true, lastAccessed: 1 }]]);
  const focus = new TabCloseFocus({
    async query() { return [...live.values()]; },
    async get(id) { return live.get(id); },
    async update(id) { for (const tab of live.values()) tab.active = tab.id === id; },
  });
  focus.initialize({ 1: { ...live.get(1), tabId: 1 } });
  async function correct(closingId, neighborId) {
    focus.created({ id: closingId, windowId: 1, active: true });
    live.get(1).active = false;
    live.set(neighborId, { id: neighborId, windowId: 1, active: true });
    await focus.removed(closingId, 1);
    assert.ok(live.get(1).active);
    assert.ok(focus.correctedNeighbors.get(1)?.has(neighborId));
  }
  return { live, focus, correct };
}

test('1000 native close corrections release closed neighbor IDs without closing the window', async () => {
  const { focus, live, correct } = focusHarness();
  for (let i = 0; i < 1000; i++) {
    const neighbor = 3 + 2 * i;
    await correct(neighbor - 1, neighbor);
    live.delete(neighbor);
    await focus.removed(neighbor, 1);
  }
  assert.deepEqual([...focus.snapshot().mru[1]], [1]);
  assert.equal(focus.correctedNeighbors.get(1)?.size ?? 0, 0);
  assert.equal(focus.correctedNeighbors.size, 0);
});

test('forgetting a moved neighbor keeps delayed activation protection for the other live neighbor', async () => {
  const { focus, live, correct } = focusHarness();
  await correct(2, 3);
  await correct(4, 5);
  focus.forget(3);
  assert.deepEqual([...focus.correctedNeighbors.get(1)], [5]);
  assert.equal(await focus.activated(5, 1), false);
  live.get(1).active = false;
  live.get(5).active = true;
  assert.equal(await focus.activated(5, 1), true);
  assert.equal(focus.correctedNeighbors.size, 0);
  assert.deepEqual([...focus.snapshot().mru[1]], [5, 1]);
});

test('a stale tab query cannot put an already closed neighbor back in the correction set', async () => {
  const { focus, live } = focusHarness();
  const started = Promise.withResolvers();
  const response = Promise.withResolvers();
  focus.tabs.query = () => { started.resolve(); return response.promise; };
  focus.created({ id: 2, windowId: 1, active: true });
  live.get(1).active = false;
  const closing = focus.removed(2, 1);
  await started.promise;
  const staleNeighbor = { id: 3, windowId: 1, active: true };
  await focus.removed(3, 1);
  response.resolve([live.get(1), staleNeighbor]);
  await closing;
  assert.ok(live.get(1).active);
  assert.equal(focus.correctedNeighbors.size, 0);
});
