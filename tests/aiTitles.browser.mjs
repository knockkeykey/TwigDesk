// Real MV3 worker, settings, side panel and IndexedDB. Model responses and store metadata are simulated.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchMockStoreExtension, reloadExtension, until, clickElement } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-ai-'));
const server = createServer((req, res) => {
  const slug = new URL(req.url, 'http://titles.test').pathname.slice(1);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><title>Original ${slug}</title><meta name="description" content="Summary ${slug}">
    <main><h1>Topic ${slug}</h1><article><p>Article ${slug}</p></article></main>
    <form><input type=password value="must-not-send"></form>`);
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const executable = process.argv[2] || process.env.CHROME_BIN;
const start = extra => launchMockStoreExtension(executable, profile, ['--no-proxy-server',
  '--host-resolver-rules=MAP titles.test 127.0.0.1, MAP api.deepseek.com ~NOTFOUND',
  '--window-size=1350,920', ...extra]);
const url = slug => 'http://titles.test:' + server.address().port + '/' + slug + '?token=must-not-send';
let browser, options, worker;
const send = message => options.run(msg => chrome.runtime.sendMessage(msg), message);
const title = async (kind, details = {}) => {
  const reply = await send({ type: 'TABSPACE_AI_TITLES', action: { kind, ...details } });
  assert.ok(reply.ok, reply.error);
  return reply.view;
};
const view = () => title('view');
const state = async () => (await send({ type: 'GET_STATE' })).state;
const mock = async () => {
  worker = await browser.attach((await browser.targets()).find(t => t.url === browser.worker.url).targetId);
  await worker.run(() => {
    globalThis.seen = [];
    globalThis.metrics = [];
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/analytics')) {
        const body = JSON.parse(init.body);
        metrics.push(...body.batch);
        return Response.json({ ok: true, accepted: body.batch.length });
      }
      if (url.endsWith('/models')) return Response.json({});
      const data = JSON.parse(init.body);
      const pages = JSON.parse(data.messages[1].content).pages;
      seen.push({ model: data.model, pages });
      if (globalThis.deny) return new Response('', { status: 401 });
      if (globalThis.malformed) return Response.json({ choices: [{ message: { content: 'SENSITIVE{' } }] });
      if (globalThis.busyOnce) {
        globalThis.busyOnce = false;
        return new Response('SENSITIVE', { status: 503 });
      }
      if (globalThis.hold) await new Promise(resolve => { globalThis.release = resolve; });
      const titles = pages.map(p => ({ id: p.id, title: '精简 · ' + (p.title || p.h1).split(' ').at(-1) }));
      return Response.json({ choices: [{ message: { content: JSON.stringify({ titles }) } }], usage: { total_tokens: 45 } });
    };
  });
};
const calls = () => worker.run(() => globalThis.seen);
const waitFor = (id, expected) => until(async () => (await view()).rows[id]?.display === expected, 'title ' + expected);
try {
  browser = await start([]);
  options = await browser.page('options.html#ai-titles');
  await mock();
  await options.cdp('Page.bringToFront');
  // Start the opt-in scenario with the switch off, even on fresh installs that default to on.
  const enableTitles = '#ai-titles [aria-label="启用 AI 标题精简"]';
  if ((await view()).config.enabled) {
    await clickElement(options, enableTitles);
    await until(async () => !(await view()).config.enabled, 'disable titles before opt-in');
  }
  await clickElement(options, enableTitles + '[aria-checked="false"]');
  await until(() => options.run(() => !!document.querySelector('.ai-key-dialog[open]')), 'title key prompt');
  assert.equal(await options.run(() => !!document.querySelector('.ai-key-local')), false);
  await clickElement(options, '.ai-key-configure');
  await until(() => options.run(() => location.hash === '#ai-organize' && document.activeElement.id === 'deepseek-key'), 'focus key');
  assert.equal((await view()).config.enabled, false);
  assert.equal((await calls()).length, 0);
  await until(() => options.run(() => !!document.querySelector('.ai-setup-return')), 'title return notice');
  await options.cdp('Input.insertText', { text: 'offline-test-key' });
  assert.equal((await state()).settings.deepseekApiKey, '');
  await clickElement(options, '.ai-key-controls .btn-secondary');
  await until(() => options.run(() => location.hash === '#ai-titles' &&
    !!document.querySelector('#ai-titles .title-confirm:not(:disabled)')), 'resume title consent');
  assert.equal((await state()).settings.deepseekApiKey, 'offline-test-key');
  assert.equal((await view()).config.enabled, false);
  assert.equal((await calls()).length, 0);
  console.log('PASS verified key returns to title opt-in without auto-enabling');
  const ws = (await send({ type: 'CREATE_WORKSPACE', name: 'Sample' })).workspace.id;
  const add = async (name, parentTabId) => {
    const { tabId } = await send(parentTabId ? { type: 'CREATE_CHILD_TAB', parentTabId } : { type: 'CREATE_WORKSPACE_TAB', workspaceId: ws });
    await options.run((tabId, url) => chrome.tabs.update(tabId, { url }), tabId, url(name));
    await until(async () => (await state()).tabs[tabId]?.title === 'Original ' + name, 'loaded ' + name);
    return tabId;
  };
  const root = await add('Design');
  const child = await add('Guide', root);
  const copy = await add('Design');
  const before = await state();
  assert.equal((await view()).config.enabled, false);
  assert.equal((await calls()).length, 0);
  await options.cdp('Page.bringToFront');
  await until(async () => (await view()).pending === 3, 'three pages before consent');
  if (process.env.AI_SHOT) await writeFile(process.env.AI_SHOT, Buffer.from((await options.cdp('Page.captureScreenshot')).data, 'base64'));
  // Headless Chrome can leave this tab hidden after opening the workspace tabs.
  await options.run(() => document.querySelector('#ai-titles .title-confirm:not(:disabled)').click());
  await waitFor(child, '精简 · Guide');
  await waitFor(root, '精简 · Design');
  await waitFor(copy, '精简 · Design');
  const requests = await calls();
  assert.equal(requests.flatMap(r => r.pages).length, 2);
  assert.ok(requests.every(r => r.model === 'deepseek-flash'));
  assert.doesNotMatch(JSON.stringify(requests), /must-not-send|offline-test-key|http:|tabId/);
  const item = requests.flatMap(r => r.pages).find(p => p.title === 'Original Guide');
  assert.equal(item.parent, 'Original Design');
  assert.equal(item.workspace, 'Sample');
  assert.equal(item.excerpt, 'Article Guide');
  const panel = await browser.page('sidepanel.html');
  const selector = '#tab-row-' + child;
  const displayed = () => panel.run(sel => document.querySelector(sel + ' .tab-title')?.textContent, selector);
  await until(async () => (await displayed()) === '精简 · Guide', 'rendered title');
  const menu = async label => {
    await clickElement(panel, selector, { button: 'right' });
    await until(() => panel.run(label => {
      const btn = [...document.querySelectorAll('[role=menuitem]')].find(b => b.textContent === label);
      if (!btn) return false;
      btn.click(); return true;
    }, label), 'menu ' + label);
  };
  const saved = (await state()).settings;
  assert.ok((await send({ type: 'UPDATE_SETTINGS', settings: { ...saved, deepseekApiKey: '' } })).ok);
  await until(() => panel.run(() => document.querySelector('.sp-title-progress')?.innerText.includes('去配置')), 'deleted key');
  const beforeMissingKey = (await calls()).length;
  await menu('重新生成标题');
  await clickElement(panel, '.ai-key-dialog[open] .ai-key-actions button:first-child');
  await clickElement(panel, '[aria-label="更多操作"]');
  await until(() => panel.run(() => {
    const batch = [...document.querySelectorAll('.ws-more-menu button')].find(b => b.textContent === 'AI 精简全部标题');
    if (!batch) return false;
    batch.click();
    return true;
  }), 'batch action');
  await until(() => panel.run(() => !!document.querySelector('.ai-key-dialog[open]')), 'batch key prompt');
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until(() => panel.run(() => !document.querySelector('.ai-key-dialog')), 'dismiss key prompt');
  assert.equal((await calls()).length, beforeMissingKey);
  assert.equal(await displayed(), '精简 · Guide');
  assert.ok((await send({ type: 'UPDATE_SETTINGS', settings: saved })).ok);
  await until(() => panel.run(() => !document.querySelector('.sp-title-progress[role=alert]')), 'key restored');
  console.log('PASS title activation, single and batch prompts, cached title preserved on key removal');
  await menu('自定义标题');
  await until(() => panel.run(() => document.activeElement?.classList.contains('tab-title-editor')), 'edit focused');
  await panel.cdp('Input.insertText', { text: '我的手动名称' });
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await waitFor(child, '我的手动名称');
  for (const q of ['精简 · Guide', 'Original Guide', '我的手动名称']) {
    await panel.run(q => {
      const box = document.querySelector('.sp-search-input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(box, q);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    }, q);
    await until(async () => await displayed() === '我的手动名称', 'search ' + q);
  }
  await clickElement(panel, '.sp-search-input');
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  const data = (await send({ type: 'EXPORT_SNAPSHOT_BACKUP' })).data;
  assert.ok(data.aiTitles.records.some(r => r.custom === '我的手动名称'));
  assert.ok(!JSON.stringify(data).includes('offline-test-key'));
  assert.equal(data.aiTitles.config.enabled, false);
  assert.equal(data.current.tabs[child].title, before.tabs[child].title);
  const after = await state();
  for (const id of [root,child,copy]) for (const k of ['workspaceId','parentTabId','title','manualTag','order'])
    assert.deepEqual(after.tabs[id][k], before.tabs[id][k], k);
  console.log('PASS opt-in, extraction, duplicate cache, inline edit, search, group integrity and export');

  const action = async (kind, id, extra = {}) => title(kind, { tabId: id, identity: (await view()).rows[id].identity, ...extra });
  await action('original', child);
  await title('batch');
  assert.equal((await view()).rows[child].display, undefined);
  await action('generate', child);
  await waitFor(child, '精简 · Guide');
  await worker.run(() => { globalThis.hold = true; });
  const late = await add('Late');
  await until(() => worker.run(() => !!globalThis.release), 'delayed model response');
  await options.run((id, url) => chrome.tabs.update(id, { url }), late, url('Current'));
  await until(async () => (await state()).tabs[late].title === 'Original Current', 'navigation');
  await worker.run(() => { globalThis.hold = false; globalThis.release(); });
  await waitFor(late, '精简 · Current');
  assert.ok(!(await send({ type: 'EXPORT_SNAPSHOT_BACKUP' })).data.aiTitles.records.some(r => r.ai === '精简 · Late'));
  await worker.run(() => { globalThis.deny = true; });
  const denied = await add('Denied');
  await until(async () => (await view()).error.includes('Key'), '401 stopped queue');
  assert.equal((await state()).tabs[denied].title, 'Original Denied');
  await worker.run(() => { globalThis.deny = false; globalThis.busyOnce = true; });
  await title('resume');
  await waitFor(denied, '精简 · Denied');
  await worker.run(() => { globalThis.malformed = true; });
  const malformed = await add('Malformed');
  await until(() => panel.run(() => document.querySelector('.sp-title-progress[role=alert] span')?.textContent === 'AI 标题 JSON 无效'),
    'persistent malformed response shows its reason in the side panel');
  assert.equal((await calls()).filter(r => r.pages.some(p => p.title === 'Original Malformed')).length, 3);
  assert.equal((await view()).rows[malformed].display, undefined);
  await worker.run(() => { globalThis.malformed = false; });
  await panel.cdp('Page.bringToFront');
  await clickElement(panel, '.sp-title-progress[role=alert] button');
  await waitFor(malformed, '精简 · Malformed');
  await until(() => panel.run(() => !document.querySelector('.sp-title-progress[role=alert]')), 'retry clears error');
  await until(() => worker.run(async () => [...metrics,
    ...((await chrome.storage.local.get('twigdesk_analytics_queue_v1')).twigdesk_analytics_queue_v1 ?? [])]
    .some(item => item.event === 'ai_title_batch' && item.properties.result === 'saved' &&
      item.properties.generated_bucket !== '0')), 'manual title batch saved');
  console.log('PASS malformed response retry limit, side panel reason and manual recovery');
  await action('edit', child, { text: '持久化名称' });
  await title('clear');
  assert.equal((await view()).rows[child].display, '持久化名称');
  assert.equal((await view()).rows[root].display, undefined);
  const imported = await send({ type: 'IMPORT_SNAPSHOT_BACKUP', snapshots: [], aiTitles: data.aiTitles });
  assert.ok(imported.ok && !imported.titlesUnavailable);
  assert.equal((await view()).rows[root].display, '精简 · Design');
  assert.equal((await view()).rows[child].display, '持久化名称');
  await title('clear');
  await title('pause');
  await title('batch');
  await title('resume');
  await waitFor(root, '精简 · Design');
  console.log('PASS lock, late navigation, auth failure, retry, clear cache and manual override');

  const point = (await title('snapshot')).points[0];
  assert.equal(point.reason, 'snapshot');
  await worker.run(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (this.name === 'meta' && key === 'points' && this.transaction.db.name === 'tabspace-ai-titles-v1') {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('SENSITIVE private data', 'QuotaExceededError');
      }
      return put.apply(this, arguments);
    };
  });
  assert.equal((await send({ type: 'TABSPACE_AI_TITLES', action: { kind: 'clear' } })).ok, false);
  const rolledBack = await view();
  assert.equal(rolledBack.points[0].id, point.id);
  assert.equal(rolledBack.rows[child].custom, '持久化名称');
  assert.equal(rolledBack.rows[root].display, '精简 · Design');
  assert.match(rolledBack.error, /保存失败/);
  await title('resume');
  await action('edit', child, { text: '覆盖测试' });
  const cleared = await title('clear');
  assert.equal(cleared.points[0].reason, 'clear');
  assert.equal(cleared.points.length, 5);
  assert.equal(cleared.rows[root].display, undefined);
  const recovered = await title('recover', { id: point.id });
  assert.equal(recovered.points[0].reason, 'recover');
  assert.equal(recovered.config.enabled, false);
  assert.equal(recovered.progress.total, 0);
  const exported = (await send({ type: 'EXPORT_SNAPSHOT_BACKUP' })).data.aiTitles;
  assert.ok(exported.records.some(r => r.custom === '持久化名称'));
  assert.doesNotMatch(JSON.stringify(exported), /覆盖测试|offline-test-key/);
  assert.ok(!(await send({ type: 'TABSPACE_AI_TITLES', action: { kind: 'settings',
    config: { ...recovered.config, enabled: true } } })).ok);
  await title('settings', { config: { ...recovered.config, enabled: true }, confirm: true });
  await waitFor(child, '持久化名称');
  await waitFor(root, '精简 · Design');
  const logs = await until(() => options.run(async () => {
    const get = req => new Promise(resolve => { req.onsuccess = () => resolve(req.result); });
    const db = await get(indexedDB.open('tabspace-diagnostics'));
    const rows = (await get(db.transaction('events').objectStore('events').getAll())).filter(r => r.action.startsWith('AI 标题'));
    db.close();
    return rows.some(r => r.action === 'AI 标题快照提交' && r.detail.startsWith('recover')) && rows;
  }), 'title restore log');
  const pause = logs.find(r => r.action === 'AI 标题暂停' && r.failed && r.phase === '模型请求');
  assert.equal(pause?.reason, 'HTTP 401 · 密钥无效');
  assert.match(pause.detail, /第 1 次.*待处理/);
  const retry = logs.find(r => r.action === 'AI 标题自动重试' && r.warning && !r.failed);
  assert.equal(retry?.reason, 'HTTP 503 · AI 服务异常');
  const parsePause = logs.find(r => r.action === 'AI 标题暂停' && r.failed && r.phase === '解析响应');
  assert.equal(parsePause?.reason, 'AI 标题 JSON 无效');
  assert.equal(logs.filter(r => r.action === 'AI 标题自动重试' && r.trace === parsePause.trace &&
    r.run === parsePause.run && r.phase === '解析响应' && r.reason === parsePause.reason).length, 2);
  assert.ok(logs.some(r => r.run === retry.run && r.trace === retry.trace && r.action === 'AI 标题缓存提交'));
  console.log('PASS title pause and transient retry', pause, retry);
  assert.ok(logs.some(r => r.action === 'AI 标题缓存写入失败' && r.failed && r.reason === '存储空间不足'));
  assert.ok(logs.some(r => r.action === 'AI 标题批次开始' && r.trace &&
    logs.some(done => done.action === 'AI 标题缓存提交' && done.run === r.run && done.trace === r.trace)));
  assert.ok(logs.every(r => Buffer.byteLength(JSON.stringify(r)) <= 500));
  assert.doesNotMatch(JSON.stringify(logs), /SENSITIVE|offline-test-key|must-not-send|持久化名称|覆盖测试|titles\.test|Original Guide|[a-f0-9]{64}/);
  console.log('PASS atomic quota rollback, recovery, consent, trace correlation and redaction');

  await options.cdp('ServiceWorker.enable');
  await options.cdp('ServiceWorker.stopAllWorkers');
  await until(async () => !(await browser.targets()).some(t => t.targetId === worker.targetId), 'worker stopped');
  await waitFor(child, '持久化名称');
  await waitFor(root, '精简 · Design');
  const native = await options.run(id => chrome.tabs.get(id), child);
  assert.equal(native.groupId, before.workspaces.find(w => w.id === ws).chromeGroupId);
  await title('pause');
  const legacy = await add('Legacy');
  await until(async () => {
    const { progress } = await view();
    return progress.total - progress.done === 1;
  }, 'queued while paused');
  await options.run(async () => {
    const open = indexedDB.open('tabspace-ai-titles-v1');
    const db = await new Promise(resolve => { open.onsuccess = () => resolve(open.result); });
    const tx = db.transaction('meta', 'readwrite');
    const table = tx.objectStore('meta');
    const get = table.get('state');
    get.onsuccess = () => table.put({ ...get.result, error: 'AI 返回格式异常' }, 'state');
    await new Promise((resolve, reject) => { tx.oncomplete = resolve; tx.onabort = reject; });
    db.close();
  });
  await reloadExtension(browser);
  await mock();
  options = await browser.page('options.html#ai-titles');
  const reopened = await browser.page('sidepanel.html');
  await until(() => reopened.run(() => document.querySelector('.sp-title-progress[role=status]')?.textContent.includes('待处理 1 页')),
    'legacy error becomes a paused queue');
  assert.equal((await view()).error, '');
  assert.equal((await calls()).length, 0);
  await clickElement(reopened, '.sp-title-progress[role=status] button');
  await waitFor(legacy, '精简 · Legacy');
  assert.equal((await calls()).length, 1);
  console.log('PASS legacy title queue waits for explicit resume after extension reload');
  await waitFor(child, '持久化名称');
  await waitFor(root, '精简 · Design');
  await browser.close();
  browser = await start(['--restore-last-session']);
  options = await browser.page('options.html#ai-titles');
  await until(async () => Object.values((await view()).rows).some(row => row.display === '持久化名称'), 'new browser process keeps manual title');
  await until(async () => Object.values((await view()).rows).some(row => row.display === '精简 · Design'), 'new browser process keeps cache');
  assert.ok((await view()).points.some(p => p.id === point.id));
  await until(() => options.run(() => document.querySelectorAll('.title-recover').length === 5), 'restore controls');
  await options.cdp('Page.bringToFront');
  assert.equal(await options.run(() => {
    const confirm = window.confirm;
    let confirmed = false;
    try {
      window.confirm = () => (confirmed = true);
      document.querySelector('.title-recover').click();
      return confirmed;
    } finally { window.confirm = confirm; }
  }), true);
  await until(async () => !(await view()).config.enabled, 'restore via settings');
  // Inject an unreadable queue in the disposable database. Recovery must remain accessible.
  await options.run(async () => {
    const open = indexedDB.open('tabspace-ai-titles-v1');
    const db = await new Promise(resolve => { open.onsuccess = () => resolve(open.result); });
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put(null, 'state');
    await new Promise(resolve => { tx.oncomplete = resolve; });
    db.close();
  });
  const old = (await browser.targets()).find(t => t.url === browser.worker.url);
  await options.cdp('ServiceWorker.enable');
  await options.cdp('ServiceWorker.stopAllWorkers');
  await until(async () => !(await browser.targets()).some(t => t.targetId === old.targetId), 'damaged worker stopped');
  const damaged = await view();
  assert.match(damaged.error, /队列损坏/);
  assert.equal(damaged.config.enabled, false);
  const repaired = await title('recover', { id: damaged.points[0].id });
  assert.equal(repaired.error, '');
  assert.equal(repaired.config.enabled, false);
  console.log('PASS corrupt metadata isolation and recovery through an existing title snapshot');
  await title('forgetPoints');
  assert.equal((await view()).points.length, 0);
  assert.ok((await send({ type: 'EXPORT_SNAPSHOT_BACKUP' })).data.aiTitles.records.some(r => r.custom === '持久化名称'));
  console.log('PASS worker restart, extension reload and full browser restart');
} finally {
  await browser?.close({ graceful: false });
  server.close();
  await rm(profile, { recursive: true, force: true });
}
