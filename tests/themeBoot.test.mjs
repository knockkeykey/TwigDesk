import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './shared/theme'; export * from './shared/extensionPage';",
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});
const { applyTheme, THEME_CACHE_KEY, notifyOptionsPageReady, openExtensionPageTab } =
  await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);

const themeInitPath = fileURLToPath(new URL('../public/theme-init.js', import.meta.url));
const themeInitCode = await readFile(themeInitPath, 'utf8');

function createDomEnv(initialStorage = {}) {
  const attrs = new Map();
  const store = new Map(Object.entries(initialStorage));
  const document = {
    documentElement: {
      setAttribute: (k, v) => attrs.set(k, String(v)),
      removeAttribute: (k) => attrs.delete(k),
      getAttribute: (k) => attrs.get(k) ?? null,
    },
  };
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  return { document, localStorage, attrs, store };
}

test('applyTheme updates data-theme and syncs localStorage cache', () => {
  const prevDoc = globalThis.document;
  const prevStorage = globalThis.localStorage;
  const { document, localStorage, attrs, store } = createDomEnv();
  globalThis.document = document;
  globalThis.localStorage = localStorage;
  try {
    applyTheme('light');
    assert.equal(attrs.get('data-theme'), 'light');
    assert.equal(store.get(THEME_CACHE_KEY), 'light');

    applyTheme('dark');
    assert.equal(attrs.get('data-theme'), 'dark');
    assert.equal(store.get(THEME_CACHE_KEY), 'dark');

    applyTheme('system');
    assert.equal(attrs.has('data-theme'), false);
    assert.equal(store.has(THEME_CACHE_KEY), false);
  } finally {
    globalThis.document = prevDoc;
    globalThis.localStorage = prevStorage;
  }
});

test('public/theme-init.js synchronously applies cached light/dark mode and ignores invalid values', () => {
  for (const [cached, expected] of [
    ['light', 'light'],
    ['dark', 'dark'],
    ['system', null],
    ['bogus', null],
  ]) {
    const env = createDomEnv({ [THEME_CACHE_KEY]: cached });
    vm.runInNewContext(themeInitCode, { document: env.document, localStorage: env.localStorage });
    assert.equal(env.document.documentElement.getAttribute('data-theme'), expected);
  }
});

test('openExtensionPageTab creates options tab in background and activates once ready', async () => {
  const prevWindow = globalThis.window;
  const prevChrome = globalThis.chrome;
  const prevBC = globalThis.BroadcastChannel;

  const channels = new Set();
  class FakeBroadcastChannel {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      channels.add(this);
    }
    postMessage(data) {
      for (const peer of channels) {
        if (peer !== this && peer.name === this.name) {
          peer.onmessage?.({ data });
        }
      }
    }
    close() {
      channels.delete(this);
    }
  }

  const created = [];
  const updated = [];
  const updatedListeners = new Set();
  const removedListeners = new Set();

  globalThis.BroadcastChannel = FakeBroadcastChannel;
  globalThis.window = {
    location: { href: 'chrome-extension://ext/options.html' },
    setTimeout,
    clearTimeout,
  };
  globalThis.chrome = {
    tabs: {
      create: async (props) => {
        created.push(props);
        return { id: 42, url: props.url, active: props.active, status: 'loading' };
      },
      update: async (id, props) => {
        updated.push({ id, props });
        return { id, ...props };
      },
      get: async (id) => ({ id, status: 'loading' }),
      onUpdated: {
        addListener: (fn) => updatedListeners.add(fn),
        removeListener: (fn) => updatedListeners.delete(fn),
      },
      onRemoved: {
        addListener: (fn) => removedListeners.add(fn),
        removeListener: (fn) => removedListeners.delete(fn),
      },
    },
  };

  try {
    const url = 'chrome-extension://ext/options.html';
    const opening = openExtensionPageTab(url);
    await Promise.resolve();
    assert.equal(created.length, 1);
    assert.equal(created[0].active, false);
    assert.equal(updated.length, 0);

    notifyOptionsPageReady(url);
    const tab = await opening;
    assert.equal(tab.id, 42);
    assert.deepEqual(updated, [{ id: 42, props: { active: true } }]);
    assert.equal(channels.size, 0);
    assert.equal(updatedListeners.size, 0);
    assert.equal(removedListeners.size, 0);
  } finally {
    globalThis.window = prevWindow;
    globalThis.chrome = prevChrome;
    globalThis.BroadcastChannel = prevBC;
  }
});

test('openExtensionPageTab skips activation if tab closes before ready', async () => {
  const prevWindow = globalThis.window;
  const prevChrome = globalThis.chrome;
  const prevBC = globalThis.BroadcastChannel;

  const updated = [];
  const removedListeners = new Set();

  globalThis.BroadcastChannel = class {
    postMessage() {}
    close() {}
  };
  globalThis.window = {
    location: { href: 'chrome-extension://ext/options.html' },
    setTimeout,
    clearTimeout,
  };
  globalThis.chrome = {
    tabs: {
      create: async (props) => ({ id: 99, url: props.url, active: props.active, status: 'loading' }),
      update: async (id, props) => {
        updated.push({ id, props });
        return { id, ...props };
      },
      get: async (id) => ({ id, status: 'loading' }),
      onUpdated: { addListener() {}, removeListener() {} },
      onRemoved: {
        addListener: (fn) => removedListeners.add(fn),
        removeListener: (fn) => removedListeners.delete(fn),
      },
    },
  };

  try {
    const opening = openExtensionPageTab('chrome-extension://ext/options.html');
    await Promise.resolve();
    for (const fn of removedListeners) fn(99);
    await opening;
    assert.deepEqual(updated, []);
    assert.equal(removedListeners.size, 0);
  } finally {
    globalThis.window = prevWindow;
    globalThis.chrome = prevChrome;
    globalThis.BroadcastChannel = prevBC;
  }
});
