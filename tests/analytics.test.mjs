import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import gateway, { normalizeAnalyticsBatch } from '../feedback-worker/index.mjs';

const { outputFiles } = await build({
  stdin: {
    contents: [
      "export * from './src/shared/analytics';",
      "export { createDefaultSettings, createInitialState, migrateSettings } from './src/shared/storage';",
    ].join('\n'),
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'node',
  format: 'esm',
});

const {
  ANALYTICS_META_KEY,
  ANALYTICS_QUEUE_KEY,
  analyticsForMessage,
  bucketCount,
  createAnalyticsController,
  createDefaultSettings,
  createInitialState,
  migrateSettings,
  matchesStoreInstall,
  sanitizeAnalyticsEvent,
} = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

function createMemoryStorage() {
  const store = new Map();
  return {
    store,
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const result = {};
      for (const key of list) {
        if (store.has(key)) result[key] = structuredClone(store.get(key));
      }
      return result;
    },
    async set(items) {
      for (const [key, value] of Object.entries(items)) {
        store.set(key, structuredClone(value));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) store.delete(key);
    },
  };
}

const official = {
  id: 'pcbpobadajhbekkjhmbblaeeoceigjke', installType: 'normal', version: '1.0.8',
  updateUrl: 'https://clients2.google.com/service/update2/crx',
};
const storeDeps = { storeInstall: Promise.resolve(matchesStoreInstall(official)), getVersion: () => official.version };
const envProps = { channel: 'store', app_version: official.version };

test('only a normal official store installation is eligible; unknown metadata fails closed', async () => {
  assert.equal(matchesStoreInstall(official), true);
  for (const patch of [{ id: 'a'.repeat(32) }, { installType: 'development' }, { installType: 'admin' },
    { installType: 'sideload' }, { installType: 'other' }, { installType: undefined }, { updateUrl: undefined },
    { updateUrl: official.updateUrl + '.example' }, { version: 'dev' }]) {
    assert.equal(matchesStoreInstall({ ...official, ...patch }), false);
  }
  const storage = createMemoryStorage();
  let calls = 0;
  const controller = createAnalyticsController({ storage, isEnabled: () => true, fetchFn: () => { calls++; } });
  assert.equal(await controller.track('search_started', envProps), false);
  assert.equal(await controller.trackDailyActive(createInitialState()), false);
  assert.equal(storage.store.size, 0);
  await storage.set({ [ANALYTICS_QUEUE_KEY]: [sanitizeAnalyticsEvent('search_started', envProps)] });
  assert.equal((await controller.flush(true)).skipped, 'disabled');
  assert.equal(calls, 0);
  assert.equal(storage.store.size, 0);
});

test('official installations drop legacy non-store records without losing valid events', async () => {
  const storage = createMemoryStorage();
  const valid = sanitizeAnalyticsEvent('search_started', envProps);
  await storage.set({ [ANALYTICS_QUEUE_KEY]: [valid, ...[{}, { ...envProps, channel: 'unpacked' },
    { ...envProps, app_version: 'dev' }].map(properties => ({ ...valid, properties }))] });
  const controller = createAnalyticsController({ ...storeDeps, storage, isEnabled: () => true, fetchFn: async (_, init) => {
    assert.deepEqual(JSON.parse(init.body).batch.map(e => e.properties), [envProps]);
    return Response.json({ ok: true, accepted: 1 });
  } });
  assert.equal((await controller.flush()).sent, 1);
});

test('analyticsEnabled defaults to true and migrates cleanly while preserving explicit false', () => {
  assert.equal(createDefaultSettings().analyticsEnabled, true);
  assert.equal(migrateSettings({ theme: 'dark' }).analyticsEnabled, true);
  assert.equal(migrateSettings({ analyticsEnabled: false }).analyticsEnabled, false);
});

test('sanitizeAnalyticsEvent strips sensitive keys, URLs, emails and invalid event names', () => {
  assert.equal(sanitizeAnalyticsEvent('BadEventName', {}), null);
  assert.equal(sanitizeAnalyticsEvent('a', {}), null);
  const clean = sanitizeAnalyticsEvent(
    'workspace_created',
    {
      via: 'blank',
      count: 3,
      enabled: true,
      url: 'https://secret.example.com/private',
      title: 'Private Doc',
      email: 'user@example.com',
      api_key: 'sk-secret',
      sneaky_link: 'https://private.internal/path',
      sneaky_mail: 'admin@corp.test',
      multiline: 'line1\nline2',
      long_str: 'x'.repeat(120),
      bad_num: Number.NaN,
    },
    1766100000000,
  );
  assert.ok(clean);
  assert.equal(clean.event, 'workspace_created');
  assert.deepEqual(clean.properties, {
    via: 'blank',
  });
});

test('bucketCount produces coarse low-cardinality buckets', () => {
  assert.equal(bucketCount(0), '0');
  assert.equal(bucketCount(2), '1-3');
  assert.equal(bucketCount(10), '4-10');
  assert.equal(bucketCount(25), '11-30');
  assert.equal(bucketCount(70), '31-80');
  assert.equal(bucketCount(200), '81+');
});

test('analyticsForMessage maps core actions without leaking URLs, titles or API keys', () => {
  const ws = analyticsForMessage({ type: 'CREATE_WORKSPACE', name: 'Secret Project', withNewTab: true }, { ok: true });
  assert.deepEqual(ws, { event: 'workspace_created', props: { via: 'blank', with_new_tab: true } });

  const todo = analyticsForMessage({ type: 'ADD_TODO', workspaceId: 'w1', title: 'Confidential task', dueAt: 12345 }, { ok: true });
  assert.deepEqual(todo, { event: 'todo_added', props: { has_due: true, is_countdown: false } });

  const search = analyticsForMessage({ type: 'AI_SEMANTIC_SEARCH', query: 'my secret query', includeSnapshots: true }, { ok: true, matches: [{ title: 'private' }] });
  assert.deepEqual(search, { event: 'ai_semantic_search_used', props: { include_snapshots: true, result_bucket: '1-3' } });

  const cleanup = analyticsForMessage({
    type: 'EXECUTE_WORKSPACE_CLEANUP',
    workspaceId: 'w1',
    tabIds: [1, 2, 3, 4],
    aiActions: { 1: 'close' },
  }, { ok: true, closedCount: 2 });
  assert.deepEqual(cleanup, { event: 'workspace_cleanup_executed', props: { target: 'workspace', use_ai: true, closed_bucket: '1-3' } });

  // High-frequency / internal actions are intentionally excluded.
  assert.equal(analyticsForMessage({ type: 'GET_STATE' }, { ok: true }), null);
  assert.equal(analyticsForMessage({ type: 'ACTIVATE_TAB', tabId: 1 }, { ok: true }), null);
  assert.equal(analyticsForMessage({ type: 'CREATE_SNAPSHOT', scheduled: true }, { ok: true }), null);
});

test('controller queues events, deduplicates daily_active, flushes in batch and clears on opt-out', async () => {
  const storage = createMemoryStorage();
  let enabled = true;
  let now = Date.parse('2026-12-19T10:00:00.000Z');
  const sentBodies = [];

  const controller = createAnalyticsController({
    storage,
    now: () => now,
    isEnabled: () => enabled,
    getVersion: () => '1.0.8',
    storeInstall: Promise.resolve(true),
    getUserAgent: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0.0.0',
    getLocale: () => 'zh-CN',
    debounceMs: 60_000,
    fetchFn: async (url, init) => {
      assert.equal(url, 'https://twigdesk-feedback.netlify.app/analytics');
      assert.equal(init.redirect, 'error');
      assert.equal(init.credentials, 'omit');
      const body = JSON.parse(init.body);
      sentBodies.push(body);
      return Response.json({ ok: true, accepted: body.batch.length });
    },
  });

  const state = createInitialState();
  state.workspaces.push({
    id: 'ws-1',
    name: 'Private WS',
    color: 'blue',
    windowId: 1,
    chromeGroupId: null,
    collapsed: false,
    activeTab: 'tree',
    todos: [],
    dividers: [],
    rootOrder: [],
    createdAt: now,
    updatedAt: now,
  });

  assert.equal(await controller.trackDailyActive(state), true);
  assert.equal(await controller.trackDailyActive(state), false);
  assert.equal(await controller.track('workspace_created', { via: 'blank' }, 'sidepanel'), true);

  const flushed = await controller.flush(true);
  assert.equal(flushed.sent, 2);
  assert.equal(sentBodies.length, 1);
  assert.match(sentBodies[0].distinct_id, /^[a-f0-9]{32}$/);
  assert.deepEqual(
    sentBodies[0].batch.map(item => item.event),
    ['daily_active', 'workspace_created'],
  );
  assert.equal(sentBodies[0].batch[0].properties.workspace_bucket, '1-3');
  assert.equal(sentBodies[0].batch[0].properties.channel, 'store');
  assert.equal(sentBodies[0].batch[0].properties.os, 'macOS');
  assert.equal(storage.store.has(ANALYTICS_QUEUE_KEY), false);

  // Next local day records daily_active again.
  now += 86400000;
  assert.equal(await controller.trackDailyActive(state), true);
  assert.equal(storage.store.get(ANALYTICS_QUEUE_KEY).length, 1);

  // Disabling immediately clears pending queue and ignores subsequent events.
  enabled = false;
  await controller.clearQueue();
  assert.equal(storage.store.has(ANALYTICS_QUEUE_KEY), false);
  assert.equal(await controller.track('workspace_created', { via: 'blank' }), false);
  assert.equal(storage.store.has(ANALYTICS_QUEUE_KEY), false);
});

test('a gateway HTML page or mismatched receipt cannot acknowledge queued analytics', async () => {
  for (const reply of [new Response('<html>Login</html>'), Response.json({ ok: true, accepted: 0 }),
    Response.json({ ok: false, accepted: 1 })]) {
    const storage = createMemoryStorage();
    const controller = createAnalyticsController({ ...storeDeps, storage, isEnabled: () => true, fetchFn: async () => reply });
    await controller.track('sidepanel_opened');
    assert.equal((await controller.flush()).sent, 0);
    assert.equal(storage.store.get(ANALYTICS_QUEUE_KEY).length, 1);
    assert.equal((await controller.flush()).skipped, 'backoff');
  }
});

test('controller retains queue with exponential backoff on 5xx and drops malformed 400 batches', async () => {
  const storage = createMemoryStorage();
  let now = Date.parse('2026-12-19T10:00:00.000Z');
  let nextStatus = 503;
  let calls = 0;

  const controller = createAnalyticsController({
    storage,
    now: () => now,
    isEnabled: () => true,
    getVersion: () => '1.0.8',
    storeInstall: Promise.resolve(true),
    debounceMs: 60_000,
    fetchFn: async () => {
      calls++;
      return new Response(null, { status: nextStatus });
    },
  });

  await controller.track('sidepanel_opened', {}, 'sidepanel');
  const first = await controller.flush();
  assert.equal(first.sent, 0);
  assert.equal(first.status, 503);
  assert.equal(storage.store.get(ANALYTICS_QUEUE_KEY).length, 1);
  assert.ok(storage.store.get(ANALYTICS_META_KEY).nextRetryAt > now);

  // Backoff skips immediate retry without calling fetch.
  const skipped = await controller.flush();
  assert.equal(skipped.skipped, 'backoff');
  assert.equal(calls, 3);

  // After backoff expires, a 400 drops the bad batch so it does not stall future telemetry.
  now = storage.store.get(ANALYTICS_META_KEY).nextRetryAt + 1;
  nextStatus = 400;
  const dropped = await controller.flush();
  assert.equal(dropped.status, 400);
  assert.equal(calls, 4);
  assert.equal(storage.store.has(ANALYTICS_QUEUE_KEY), false);
});

test('worker /analytics validates payloads, enforces rate limits, strips IP and forwards to PostHog', async t => {
  const distinctId = 'a'.repeat(32);
  const validBody = {
    distinct_id: distinctId,
    batch: [
      {
        event: 'workspace_created',
        timestamp: new Date().toISOString(),
        properties: { ...envProps, via: 'blank', with_new_tab: true },
      },
    ],
  };

  assert.equal(normalizeAnalyticsBatch({ distinct_id: 'bad', batch: validBody.batch }), null);
  assert.equal(
    normalizeAnalyticsBatch({
      distinct_id: distinctId,
      batch: [{ event: 'workspace_created', properties: { ...envProps, url: 'https://secret.test' } }],
    }),
    null,
  );
  assert.equal(
    normalizeAnalyticsBatch({
      distinct_id: distinctId,
      batch: [{ event: 'workspace_created', properties: { ...envProps, note: 'https://secret.test' } }],
    }),
    null,
  );
  assert.equal(
    normalizeAnalyticsBatch({
      distinct_id: distinctId,
      batch: [{ event: 'BadName', properties: {} }],
    }),
    null,
  );

  const makeReq = (body, headers = { 'Content-Type': 'application/json' }) =>
    new Request('https://tabspace-feedback.knockkeykey.workers.dev/analytics', {
      method: 'POST',
      headers: { Origin: 'chrome-extension://' + official.id, ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });

  // Rate limit -> 429
  const limitedEnv = {
    POSTHOG_API_KEY: 'phc_test_key',
    ANALYTICS: { limit: async () => ({ success: false }) },
  };
  assert.equal((await gateway.fetch(makeReq(validBody), limitedEnv)).status, 429);

  // Missing secret -> 503
  const unconfiguredEnv = {
    ANALYTICS: { limit: async () => ({ success: true }) },
  };
  assert.equal((await gateway.fetch(makeReq(validBody), unconfiguredEnv)).status, 503);

  // Invalid content type -> 415, invalid payload -> 400
  const okEnv = {
    POSTHOG_API_KEY: 'phc_test_key',
    POSTHOG_HOST: 'https://eu.i.posthog.com/',
    ANALYTICS: { limit: async () => ({ success: true }) },
  };
  assert.equal((await gateway.fetch(makeReq(validBody, { 'Content-Type': 'text/plain' }), okEnv)).status, 415);
  assert.equal((await gateway.fetch(makeReq({ distinct_id: 'short', batch: [] }), okEnv)).status, 400);

  // Valid batch forwards cleanly to PostHog /batch/ with API key and IP stripped.
  let forwardedUrl = '';
  let forwardedPayload = null;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    forwardedUrl = url;
    forwardedPayload = JSON.parse(init.body);
    return Response.json({ status: 1 });
  });

  for (const origin of [null, 'chrome-extension://' + 'a'.repeat(32), 'https://example.test']) {
    const req = makeReq(validBody);
    if (origin) req.headers.set('Origin', origin);
    else req.headers.delete('Origin');
    assert.equal((await gateway.fetch(req, okEnv)).status, 403);
  }
  for (const properties of [{ channel: 'unpacked', app_version: '1.0.8' }, { app_version: '1.0.8' },
    { channel: 'store' }, { channel: 'store', app_version: 'dev' }]) {
    const mixed = { ...validBody, batch: [...validBody.batch, { event: 'search_started', properties }] };
    assert.equal((await gateway.fetch(makeReq(mixed), okEnv)).status, 400);
  }
  assert.equal(forwardedPayload, null);
  const res = await gateway.fetch(makeReq(validBody), okEnv);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, accepted: 1 });
  assert.equal(forwardedUrl, 'https://eu.i.posthog.com/batch/');
  assert.equal(forwardedPayload.api_key, 'phc_test_key');
  assert.equal(forwardedPayload.batch.length, 1);
  assert.equal(forwardedPayload.batch[0].distinct_id, distinctId);
  assert.equal(forwardedPayload.batch[0].properties.$ip, null);
  assert.equal(forwardedPayload.batch[0].properties.$geoip_disable, true);
  assert.equal(forwardedPayload.batch[0].properties.$lib, 'twigdesk-extension');
  assert.equal(forwardedPayload.batch[0].uuid, undefined);
  validBody.batch[0].uuid = crypto.randomUUID();
  assert.equal((await gateway.fetch(makeReq(validBody), okEnv)).status, 200);
  assert.equal(forwardedPayload.batch[0].uuid, validBody.batch[0].uuid);
  validBody.batch[0].uuid = 'private@example.test';
  assert.equal((await gateway.fetch(makeReq(validBody), okEnv)).status, 400);
});

test('actual outcomes separate no change, partial failure, consent and internal reads', () => {
  const ok = { ok: true };
  const mapped = (msg, result = ok, phase, context) => {
    const event = analyticsForMessage(msg, result, phase, context);
    if (!event) return null;
    const clean = sanitizeAnalyticsEvent(event.event, event.props);
    assert.deepEqual(clean.properties, JSON.parse(JSON.stringify(event.props)));
    return clean;
  };
  assert.equal(mapped({ type: 'EXPORT_SNAPSHOT_BACKUP' }), null);
  assert.equal(mapped({ type: 'QUICK_ORGANIZE_WORKSPACE' }, { ...ok, changed: false }).properties.changed, false);
  assert.equal(mapped({ type: 'QUICK_LINK_IMPORT', links: [{}, {}] }, { ...ok, added: 0 }).properties.count_bucket, '0');
  const plan = { type: 'APPLY_AI_UNGROUPED', moveToWorkspaces: true, sections: [{ title: 'secret' }, { destination: 'secret' }] };
  const applied = mapped(plan, { ...ok, created: 1, groupCount: 2 });
  assert.equal(applied.properties.created_count, 1);
  assert.equal(applied.properties.section_count, 2);
  assert.equal(mapped({ type: 'PREVIEW_AI_CLEANUP' }, { ok: false, needsConsent: 'deep' }).event, 'ai_consent_required');
  assert.equal(mapped({ type: 'AI_SEMANTIC_SEARCH' }, { ok: false, needsApiKey: true }), null);
  const partial = mapped({ type: 'EXECUTE_WORKSPACE_CLEANUP', workspaceId: null, aiActions: {}, tabIds: [1,2,3,4] },
    { ok: false, closedCount: 1, error: 'sensitive' }, '保存');
  assert.equal(partial.event, 'operation_failed');
  assert.equal(partial.properties.partial, true);
  assert.equal(partial.properties.closed_bucket, '1-3');
  assert.equal(partial.properties.stage, 'persistence');
  assert.equal(mapped(plan, { ok: false, snapshotBlocked: true }).properties.stage, 'snapshot');
  const restore = mapped({ type: 'RESTORE_SNAPSHOT', workspaceIds: ['secret'] },
    { ...ok, restored: 4, partial: true, workspaceIds: ['secret'] }, undefined, { resumed: true });
  assert.equal(restore.properties.restored_bucket, '4-10');
  assert.ok(restore.properties.resumed && restore.properties.partial);
  assert.doesNotMatch(JSON.stringify([partial, applied, restore]), /secret|sensitive/);
});

test('client and gateway allow only defined event fields and enumerated values', () => {
  const bad = { via: 'private-name', label: 'work', custom: 'sk-abcd', with_new_tab: 'true', note: 'private' };
  assert.deepEqual(sanitizeAnalyticsEvent('workspace_created', bad).properties, {});
  assert.equal(sanitizeAnalyticsEvent('private_event', {}), null);
  for (const [key, value] of Object.entries(bad)) {
    assert.equal(normalizeAnalyticsBatch({ distinct_id: 'a'.repeat(32),
      batch: [{ event: 'workspace_created', properties: { ...envProps, [key]: value } }] }), null);
  }
});

test('concurrent flushes share one POST and acknowledge only the sent IDs after overflow', async () => {
  const storage = createMemoryStorage();
  const batches = [];
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  const controller = createAnalyticsController({ storage, ...storeDeps, isEnabled: () => true, fetchFn: async (_, init) => {
    const body = JSON.parse(init.body);
    assert.ok(normalizeAnalyticsBatch(body));
    batches.push(body.batch);
    started.resolve();
    await pending.promise;
    return Response.json({ ok: true, accepted: body.batch.length });
  } });
  await controller.track('workspace_created', { via: 'blank' });
  const flush = controller.flush();
  await started.promise;
  assert.equal(controller.flush(), flush);
  for (let i = 0; i < 100; i++) await controller.track('search_started');
  pending.resolve();
  assert.equal((await flush).sent, 101);
  assert.deepEqual(batches.map(b => b.length), [1, 50, 50]);
  assert.equal(batches.flat().filter(e => e.event === 'workspace_created').length, 1);
  assert.equal(storage.store.has(ANALYTICS_QUEUE_KEY), false);
});

test('a delayed response cannot clear a new queue after disabling and re-enabling', async () => {
  const storage = createMemoryStorage();
  let enabled = true;
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  const controller = createAnalyticsController({ storage, ...storeDeps, isEnabled: () => enabled, fetchFn: () => {
    started.resolve();
    return pending.promise;
  } });
  await controller.track('sidepanel_opened');
  const flush = controller.flush();
  await started.promise;
  enabled = false;
  await controller.clearQueue();
  enabled = true;
  await controller.track('search_started');
  pending.resolve(Response.json({ ok: true, accepted: 1 }));
  await flush;
  assert.deepEqual(storage.store.get(ANALYTICS_QUEUE_KEY).map(e => e.event), ['search_started']);
});

test('analytics retries a lost receipt via the Worker with stable UUIDs, then prefers Netlify again', async () => {
  const storage = createMemoryStorage();
  const calls = [];
  const controller = createAnalyticsController({ ...storeDeps, storage, isEnabled: () => true,
    fetchFn: async (url, init) => {
      calls.push([url, init.body]);
      if (calls.length === 1) return new Response('<html>Oops</html>');
      if (calls.length === 2) throw new TypeError('Pages unavailable');
      return Response.json({ ok: true, accepted: 1 });
    } });
  for (let i = 0; i < 2; i++) {
    await controller.track('sidepanel_opened');
    const queued = storage.store.get(ANALYTICS_QUEUE_KEY)[0];
    assert.equal((await controller.flush()).sent, 1);
    assert.equal(normalizeAnalyticsBatch(JSON.parse(calls.at(-1)[1]))[0].uuid, queued.id);
    assert.equal(storage.store.has(ANALYTICS_QUEUE_KEY), false);
  }
  assert.equal(calls[0][1], calls[1][1]);
  assert.equal(calls[0][1], calls[2][1]);
  assert.deepEqual(calls.map(([url]) => url), [
    'https://twigdesk-feedback.netlify.app/analytics',
    'https://twigdesk-feedback.pages.dev/analytics',
    'https://tabspace-feedback.knockkeykey.workers.dev/analytics',
    'https://twigdesk-feedback.netlify.app/analytics',
  ]);
});

test('analytics respects opt-out during failover, 429, and isolated endpoints', async () => {
  for (const mode of ['disable', 'limited', 'custom']) {
    const storage = createMemoryStorage();
    let enabled = true;
    const calls = [];
    const endpoint = mode === 'custom' ? 'https://example.test/events' : undefined;
    const controller = createAnalyticsController({ ...storeDeps, storage, endpoint, isEnabled: () => enabled,
      fetchFn: async url => {
        calls.push(url);
        if (mode === 'disable') enabled = false;
        return new Response(null, { status: mode === 'limited' ? 429 : 503 });
      } });
    await controller.track('sidepanel_opened');
    assert.equal((await controller.flush()).sent, 0);
    assert.deepEqual(calls, [endpoint ?? 'https://twigdesk-feedback.netlify.app/analytics']);
    if (enabled) assert.equal((await controller.flush()).skipped, 'backoff');
  }
});

test('disabling analytics while Pages is pending prevents a direct Worker retry', async () => {
  const storage = createMemoryStorage();
  let enabled = true;
  const calls = [];
  const controller = createAnalyticsController({ ...storeDeps, storage, isEnabled: () => enabled,
    fetchFn: async url => {
      calls.push(url);
      if (calls.length === 2) enabled = false;
      throw new TypeError('offline');
    } });
  await controller.track('sidepanel_opened');
  assert.equal((await controller.flush()).sent, 0);
  assert.deepEqual(calls, ['https://twigdesk-feedback.netlify.app/analytics', 'https://twigdesk-feedback.pages.dev/analytics']);
});
