// Real MV3 queue and UI. Never send test interactions to the product endpoint.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, launchMockStoreExtension, until } from './helpers/chromeExtension.mjs';
import { normalizeAnalyticsBatch } from '../feedback-worker/index.mjs';

const executable = process.argv[2] || process.env.CHROME_BIN;
const localProfile = await mkdtemp(join(tmpdir(), 'twigdesk-unpacked-'));
let local;
try {
  local = await launchExtension(executable, localProfile, ['--no-proxy-server']);
  const worker = await local.attach(local.worker.targetId);
  await worker.run(() => {
    globalThis.posts = 0;
    globalThis.fetch = async () => { posts++; throw new Error('unexpected request'); };
  });
  const page = await local.page('options.html#privacy');
  const send = msg => page.run(m => chrome.runtime.sendMessage(m), msg);
  await until(() => page.run(() => document.querySelector('[aria-label="发送匿名使用统计"]')?.disabled
    && document.body.innerText.includes('当前安装不会记录或发送统计数据')), 'unpacked privacy notice');
  assert.equal(await worker.run(async () => (await chrome.management.getSelf()).installType), 'development');
  assert.ok((await send({ type: 'CREATE_WORKSPACE', name: 'Local' })).ok);
  assert.equal((await send({ type: 'TRACK_ANALYTICS', event: 'search_started', props: { channel: 'store' } })).ok, false);
  const checkLocal = async w => {
    assert.deepEqual(await w.run(() => chrome.storage.local.get(['twigdesk_analytics_meta_v1', 'twigdesk_analytics_queue_v1'])), {});
    assert.equal(await w.run(async () => !!await chrome.alarms.get('twigdesk-analytics-flush')), false);
  };
  await checkLocal(worker);
  assert.equal(await worker.run(() => posts), 0);
  await worker.run(async () => {
    await chrome.storage.local.set({
      twigdesk_analytics_meta_v1: { installId: 'a'.repeat(32) },
      twigdesk_analytics_queue_v1: [{ event: 'search_started', timestamp: new Date().toISOString(), properties: { channel: 'unpacked' } }],
    });
    await chrome.alarms.create('twigdesk-analytics-flush', { periodInMinutes: 10 });
  });
  await local.close();
  local = undefined;
  local = await launchExtension(executable, localProfile, ['--no-proxy-server']);
  const panel = await local.page('sidepanel.html');
  await panel.run(() => chrome.runtime.sendMessage({ type: 'GET_STATE' }));
  await checkLocal(await local.attach(local.worker.targetId));
  console.log('PASS real unpacked install: no ID, queue, scheduled flush or POST; legacy analytics removed after restart');
} finally {
  await local?.close();
  await rm(localProfile, { recursive: true, force: true });
}

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-analytics-'));
let browser;
try {
  browser = await launchMockStoreExtension(executable, profile, [
    '--window-size=1440,950', '--no-proxy-server',
  ]);
  const worker = await browser.attach(browser.worker.targetId);
  await worker.run(() => {
    globalThis.requests = [];
    globalThis.fetch = async (url, init) => {
      if (url === 'https://twigdesk-feedback.netlify.app/analytics') {
        if (!requests.length) {
          globalThis.firstBatch = init.body;
          return new Response(null, { status: 503 });
        }
      } else if (url !== 'https://twigdesk-feedback.pages.dev/analytics' ||
                 requests.length || init.body !== globalThis.firstBatch) {
        throw new Error('unexpected route or changed payload');
      } else {
        globalThis.usedFallback = true;
      }
      const body = JSON.parse(init.body);
      requests.push(body);
      return Response.json({ ok: true, accepted: body.batch.length });
    };
  });
  await until(async () => (await browser.targets()).some(t => t.url.endsWith('options.html#quests')), 'install tab');
  const page = await browser.page('options.html#quests');
  const send = (type, fields = {}) => page.run(msg => chrome.runtime.sendMessage(msg), { type, ...fields });
  const state = async () => (await send('GET_STATE')).state;
  const queue = () => worker.run(async () => (await chrome.storage.local.get('twigdesk_analytics_queue_v1')).twigdesk_analytics_queue_v1 ?? []);
  const flush = async () => {
    await page.run(() => chrome.alarms.create('twigdesk-analytics-flush', { when: Date.now() + 150 }));
    await until(async () => (await queue()).length === 0, 'alarm drained queue');
    return worker.run(() => requests);
  };
  await until(async () => (await queue()).some(e => e.event === 'options_opened'), 'loaded options');
  await state();
  await state();
  await flush();
  assert.equal(await worker.run(() => globalThis.usedFallback), true);
  console.log('PASS simulated Netlify outage, identical batch delivered to mocked Pages');
  assert.equal((await state()).settings.analyticsEnabled, true);
  assert.equal(await worker.run(async () => (await chrome.storage.local.get('twigdesk_analytics_meta_v1')).twigdesk_analytics_meta_v1.lastActiveDay), undefined);
  await clickElement(page, '[data-quest="snapshot"] .quest-action');
  await until(async () => (await queue()).some(e => e.event === 'quest_started'), 'quest entry');
  const { tabId } = await send('CREATE_WORKSPACE_TAB', { workspaceId: null });
  const created = await send('CREATE_WORKSPACE_WITH_TAB', { tabId });
  assert.ok(created.ok);
  await send('CREATE_SNAPSHOT', { scheduled: true });
  const { snapshot } = await send('CREATE_SNAPSHOT');
  await send('EXPORT_SNAPSHOT_BACKUP');
  const settings = (await state()).settings;
  await send('UPDATE_SETTINGS', { settings: { ...settings, dedupEnabled: !settings.dedupEnabled, deepseekApiKey: 'sk-SENSITIVE' } });
  const panel = await browser.page('sidepanel.html');
  await clickElement(panel, '.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'SENSITIVE' });
  await panel.cdp('Input.insertText', { text: ' more text' });
  await until(async () => (await queue()).some(e => e.event === 'search_started') ||
    await worker.run(() => requests.some(r => r.batch.some(e => e.event === 'search_started'))), 'search');
  const batches = await flush();
  for (const batch of batches) assert.ok(normalizeAnalyticsBatch(batch));
  const events = batches.flatMap(body => body.batch);
  assert.ok(events.every(e => e.properties.channel === 'store'));
  const named = name => events.filter(e => e.event === name);
  for (const name of ['extension_installed', 'quest_started', 'daily_active', 'workspace_created',
    'snapshot_created', 'preferences_changed', 'search_started']) assert.equal(named(name).length, 1, name);
  assert.equal(named('workspace_created')[0].properties.via, 'from_tab');
  assert.equal(named('preferences_changed')[0].properties.dedup, !settings.dedupEnabled);
  assert.equal(named('search_started')[0].properties.source, 'sidepanel');
  assert.equal(named('tab_moved').length, 0);
  assert.equal(named('backup_exported').length, 0);
  assert.doesNotMatch(JSON.stringify(batches), /SENSITIVE|more text|chrome:|https?:|sk-/);
  console.log('PASS passive opens, alarms, daily active, compound creation, snapshots, preferences and search', events.length);
  const privacy = await browser.page('options.html#privacy');
  await until(async () => (await queue()).length > 0, 'pending event');
  await clickElement(privacy, '[aria-label="发送匿名使用统计"]');
  await until(async () => (await state()).settings.analyticsEnabled === false && !(await queue()).length, 'opt out');
  await send('UPDATE_SETTINGS', { settings: { ...settings, organizeUseAi: true }, preserveAnalytics: true });
  assert.equal((await state()).settings.analyticsEnabled, false, 'an unrelated stale settings write preserves opt-out');
  assert.ok((await send('RESTORE_SNAPSHOT', { snapshotId: snapshot.id, workspaceIds: [], restoreSettings: true })).ok);
  assert.equal((await state()).settings.analyticsEnabled, false, 'snapshot settings preserve opt-out');
  assert.ok((await send('IMPORT_STATE', { payload: { settings: { analyticsEnabled: true, theme: 'dark' } } })).ok);
  assert.equal((await state()).settings.analyticsEnabled, false, 'old backups preserve opt-out');
  await send('CREATE_WORKSPACE', { name: 'SENSITIVE' });
  assert.equal((await send('TRACK_ANALYTICS', { event: 'search_started' })).ok, false);
  assert.equal((await queue()).length, 0);
  assert.equal(await worker.run(() => requests.length), batches.length);
  console.log('PASS disabling clears queued events and suppresses new ones');
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
