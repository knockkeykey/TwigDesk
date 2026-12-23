import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/sidepanel/panelViewport.ts'],
  bundle: true, format: 'esm', write: false, platform: 'node',
});
const { isSpaceThumbnail, watchPanelViewport } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const full = { devicePixelRatio: 2, innerWidth: 360, innerHeight: 807, outerWidth: 1340, outerHeight: 944 };
const tiny = { ...full, innerWidth: 103, innerHeight: 229 };

test('EGO Space preview shrinks both panel dimensions while the browser stays full size', () => {
  assert.ok(isSpaceThumbnail(full, tiny));
  assert.ok(isSpaceThumbnail(full, { ...tiny, innerWidth: 76, innerHeight: 169 }));
  assert.ok(isSpaceThumbnail(full, { ...tiny, innerWidth: 105, innerHeight: 233 }));
});

test('ordinary panel drags, window resizes and zero-size startup frames are ignored', () => {
  for (const size of [full, { ...tiny, devicePixelRatio: 4 }, { ...full, innerWidth: 105 }, { ...full, innerHeight: 229 },
    { ...tiny, outerWidth: 950 }, { ...tiny, outerHeight: 520 },
    { ...tiny, innerWidth: 0, innerHeight: 0 }, { ...tiny, innerWidth: 172 }]) {
    assert.equal(isSpaceThumbnail(full, size), false);
  }
});

const flush = () => new Promise(resolve => setImmediate(resolve));

const normalStyle = { width: '', height: '', transformOrigin: '', scale: '' };

function createPanel(t) {
  let focus;
  const updates = [];
  const shell = { style: { ...normalStyle } };
  const root = { style: { overflow: '' }, querySelector: () => shell };
  const host = { id: 7, focused: true, type: 'normal', state: 'maximized', width: 1340, height: 944 };
  globalThis.window = Object.assign(new EventTarget(), full, { setTimeout, clearTimeout });
  globalThis.document = Object.assign(new EventTarget(), { hidden: false, getElementById: () => root });
  globalThis.chrome = {
    windows: {
      onFocusChanged: {
        addListener(fn) { focus = fn; },
        removeListener(fn) { assert.equal(focus, fn); focus = undefined; },
      },
      getLastFocused: async () => host,
      update: async (id, { width }) => updates.push([id, width]),
    },
    tabs: { getCurrent: async () => undefined },
  };
  const stop = watchPanelViewport(7);
  t.after(() => {
    if (focus) stop();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.chrome;
  });
  function visible(value) {
    document.hidden = !value;
    document.dispatchEvent(new Event('visibilitychange'));
  }
  visible(false);
  Object.assign(window, tiny);
  visible(true);
  window.dispatchEvent(new Event('resize'));
  return { focus, visible, stop, updates, shell, root, host };
}

test('repairs on Space selection without waiting for the transition or panel focus', async t => {
  const { focus, updates } = createPanel(t);
  focus(8);
  await flush();
  assert.deepEqual(updates, []);
  focus(7);
  await flush();
  assert.deepEqual(updates, [[7, 1339], [7, 1340]]);
  focus(7);
  await flush();
  assert.equal(updates.length, 2);
});

test('the entire panel fits each Space thumbnail and returns to normal on selection', async t => {
  const { visible, shell, root, updates, focus } = createPanel(t);
  function checkPreview() {
    const { width, height, scale, transformOrigin } = shell.style;
    assert.equal(width, '360px');
    assert.equal(height, '807px');
    const w = parseFloat(width) * Number(scale || 1);
    const h = parseFloat(height) * Number(scale || 1);
    assert.ok(w <= window.innerWidth && h <= window.innerHeight, `${w}x${h} clipped in ${window.innerWidth}x${window.innerHeight}`);
    assert.ok(w === window.innerWidth || h === window.innerHeight);
    assert.equal(transformOrigin, 'top left');
  }
  checkPreview();
  visible(false);
  Object.assign(window, { innerWidth: 76, innerHeight: 168 });
  visible(true);
  checkPreview();
  Object.assign(window, { innerWidth: 105, innerHeight: 233 });
  window.dispatchEvent(new Event('resize'));
  checkPreview();
  focus(7);
  Object.assign(window, full);
  window.dispatchEvent(new Event('resize'));
  assert.deepEqual(shell.style, normalStyle);
  assert.equal(root.style.overflow, '');
  await flush();
  assert.deepEqual(updates, []);
});

test('cancels pending work on focus loss, hide, window changes and unmount', async t => {
  const { visible, shell, updates, focus, host, stop } = createPanel(t);
  focus(7);
  focus(8);
  await flush();
  focus(7);
  visible(false);
  await flush();
  visible(true);
  focus(7);
  host.width--;
  await flush();
  host.width++;
  focus(7);
  stop();
  await flush();
  assert.deepEqual(updates, []);
  assert.deepEqual(shell.style, normalStyle);
});
