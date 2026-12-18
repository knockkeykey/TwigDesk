import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const { outputFiles } = await build({ stdin: { contents: `
  export * from './src/shared/tabTitles';
  export * from './src/shared/snapshotBackup';
  export * from './src/background/titles/generate';
  export * from './src/background/titles/store';
  export * from './src/background/titles/service';
`, resolveDir: process.cwd() }, platform: 'node', bundle: true, write: false, format: 'esm' });
const api = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const { titleConfig, pageIdentity, allowedUrl, stableTitle, displayTitles, contextFor, validateTitles, prune } = api;
const tab = { tabId: 1, windowId: 2, title: '(3) Project SF-1234', url: 'https://www.google.com/search?q=test&token=private',
  status: 'complete', workspaceId: 'work', parentTabId: 2, manualTag: { label: '代码' } };
const state = { settings: { deepseekApiKey: 'test' }, workspaces: [{ id: 'work', name: 'Research' }],
  tabs: { 1: tab, 2: { ...tab, tabId: 2, title: 'Parent', url: 'https://hidden.test/' } } };

test('no local rewrite, stale AI rows cannot replace titles after navigation', () => {
  const page = Object.freeze({ ...tab, title: 'test - Google 搜索' });
  const rows = { 1: { identity: pageIdentity(page), display: 'AI 结果' } };
  assert.equal(displayTitles([page]).size, 0);
  assert.equal(displayTitles([page], { config: titleConfig(), rows }).size, 0);
  const view = { config: titleConfig({ enabled: true }), rows };
  assert.equal(displayTitles([page], view).get(1), 'AI 结果');
  assert.equal(displayTitles([{ ...page, url: 'https://new.test/' }], view).size, 0);
  assert.equal(page.title, 'test - Google 搜索');
});

test('fingerprints ignore counts, playback and tracking but separate content and SPA routes', () => {
  assert.equal(stableTitle('(23) 00:14 / 03:40 - 章节'), '章节');
  assert.equal(pageIdentity(tab), pageIdentity({ ...tab, title: '(5) Project SF-1234', url: tab.url + '&utm_source=x' }));
  for (const other of [{ title: 'New' }, { url: tab.url + '#/new' }, { url: 'https://www.google.com/search?q=other' }])
    assert.notEqual(pageIdentity(tab), pageIdentity({ ...tab, ...other }));
});

test('sources default on without authorizing network and respect individual switches and 600-character budget', () => {
  const cfg = titleConfig({ budget: 9999 });
  assert.equal(cfg.enabled, false);
  assert.equal(Object.values(cfg.sources).filter(Boolean).length, 10);
  const fields = contextFor(tab, state, cfg, { h1: 'Project SF-1234', description: '摘要', excerpt: '正文' });
  assert.equal(fields.h1, undefined);
  assert.equal(fields.query, 'test');
  assert.equal(fields.workspace, 'Research');
  assert.equal(fields.parent, 'Parent');
  assert.equal(fields.tag, '代码');
  assert.equal(fields.excerpt, '正文');
  assert.doesNotMatch(JSON.stringify(fields), /private|token=|https:/);
  cfg.excluded.push('hidden.test');
  assert.equal(contextFor(tab, state, cfg, {}).parent, undefined);
  const big = contextFor(tab, state, cfg, { h1: '甲'.repeat(120), h2: '乙'.repeat(200), description: '丙'.repeat(240), specific: '丁'.repeat(300) });
  assert.ok([...Object.values(big).join('')].length <= 600);
  for (const name of Object.keys(cfg.sources)) cfg.sources[name] = false;
  assert.deepEqual(contextFor(tab, state, cfg, { h1: 'secret', specific: 'secret', excerpt: 'secret' }), {});
});

test('domain exclusions match exact subdomains, skip private forms and non-web tabs', () => {
  for (const url of ['https://sub.hidden.test/', 'https://hidden.test', 'chrome://settings', 'file:///etc',
    'http://localhost:4444/', 'https://user:abc@site.test/', 'https://checkout.stripe.com']) assert.equal(allowedUrl(url, ['hidden.test']), undefined);
  assert.ok(allowedUrl('https://nothidden.test/', ['hidden.test']));
  assert.ok(allowedUrl('https://mail.google.com/', []));
});

test('reject ambiguous ids, unsafe responses, omissions and missing issue numbers', () => {
  const parse = titles => validateTitles(JSON.stringify({ titles }), [{ title: 'SF-1234 release' }]);
  for (const title of ['<script>', 'bad\nSF-1234', 'a'.repeat(120), '', 'release']) assert.equal(parse([{ id: 1, title }]).size, 0);
  const good = { id: 1, title: 'SF-1234 · 发布' };
  assert.equal(parse([]).size, 0);
  assert.equal(parse([{ id: '1', title: good.title }]).size, 0);
  assert.equal(parse([good]).get(0), good.title);
  assert.equal(parse([good, good]).size, 0);
  assert.equal(parse([{ ...good, id: 9 }]).size, 0);
});

test('idle eviction bounds cache, preserves active pages, manual names and original locks', () => {
  const rows = new Map(Array.from({ length: 5002 }, (_, i) => [i, { key: i, ai: 'test', lastUsed: Date.now() }]));
  rows.set('old', { key: 'old', ai: 'old', lastUsed: 0 });
  rows.set('live', { key: 'live', ai: 'live', lastUsed: 0 });
  rows.set('custom', { key: 'custom', ai: 'a', custom: 'keep', lastUsed: 0 });
  rows.set('lock', { key: 'lock', original: true, lastUsed: 0 });
  prune(rows, new Set(['live']), 'expired');
  assert.equal(rows.size, 5003);
  assert.ok(rows.has('live'));
  prune(rows, new Set(), 'all');
  assert.equal(rows.size, 2);
  assert.equal(rows.get('custom').custom, 'keep');
  assert.equal(rows.get('lock').original, true);
});

function harness(t, n = 1, fetcher) {
  const nodes = Array.from({ length: n }, (_, i) => ({ ...tab, tabId: i + 1, parentTabId: null,
    title: 'Sample ' + (i + 1), url: 'https://demo.test/' + (i + 1) }));
  const source = { ...state, tabs: Object.fromEntries(nodes.map(node => [node.tabId, node])) };
  const saved = structuredClone(source);
  const db = { records: new Map(), meta: api.fresh() };
  const requests = [];
  let concurrent = 0, peak = 0;
  const old = { chrome: globalThis.chrome, fetch: globalThis.fetch };
  globalThis.chrome = { runtime: { sendMessage: async () => {} }, tabs: {
    get: async id => source.tabs[id] && { ...source.tabs[id], id },
    sendMessage: async id => ({ url: source.tabs[id]?.url, fields: {} }),
  } };
  globalThis.fetch = async (_, req) => {
    const input = JSON.parse(JSON.parse(req.body).messages[1].content).pages;
    concurrent++;
    peak = Math.max(peak, concurrent);
    requests.push(input);
    try {
      await new Promise(resolve => setTimeout(resolve, 80));
      if (fetcher) return await fetcher(input, requests.length);
      return reply(input);
    } finally { concurrent--; }
  };
  const mockStore = {
    read: async () => structuredClone(db),
    write: async (meta, records, dirty, points = db.points) => Object.assign(db, structuredClone({ meta, records, points })),
  };
  const create = () => {
    const service = new api.TitleService(() => source);
    service.store = mockStore;
    return service;
  };
  const service = create();
  const run = (kind, data) => service.command({ kind, ...data });
  const start = async (config = {}) => {
    await run('view');
    for (const page of service.pages.values()) page.ready = 0;
    return run('settings', { confirm: true, config: api.titleConfig({ ...config, enabled: true }) });
  };
  t.after(() => { service.abort(); Object.assign(globalThis, old); });
  return { run, start, db, requests, peak: () => peak, saved, source, service, create };
}
function reply(input, label = p => '结果 ' + p.title) {
  return Response.json({ choices: [{ message: { content: JSON.stringify({
    titles: input.map(p => ({ id: p.id, title: label(p) })),
  }) } }], usage: { total_tokens: 100 } });
}
async function wait(condition) {
  for (let i = 0; i < 200; i++) {
    if (await condition()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail('Timed out waiting for title queue');
}

test('200 pages stay independent of the title queue, batches and concurrency are bounded', async t => {
  const h = harness(t, 200);
  await h.start();
  assert.equal(h.requests.length, 0);
  await wait(() => h.db.records.size === 200);
  assert.equal(h.requests.length, 20);
  assert.equal(h.peak(), 2);
  assert.ok(h.requests.every(r => r.length <= 10));
  assert.equal(h.db.meta.usage.tokens, 2000);
  assert.deepEqual(h.source, h.saved);
  const wake = h.create();
  assert.equal((await wake.command({ kind: 'view' })).pending, 0);
  assert.equal(h.requests.length, 20);
  wake.abort();
});

test('invalid records, corruption and storage failure never write to the workspace model', async t => {
  const h = harness(t);
  assert.equal(api.validRecord({ key: 'unsafe', custom: 'x' }), undefined);
  const broken = h.create();
  broken.store = { read: async () => { throw new Error('unavailable'); } };
  await assert.rejects(broken.command({ kind: 'view' }), /缓存无法读取/);
  h.service.store.write = async () => { throw new Error('quota'); };
  await assert.rejects(h.start(), /保存失败/);
  assert.deepEqual(h.source, h.saved);
  assert.equal(h.requests.length, 0);
});

test('same short titles get one disambiguation pass and skip when evidence is insufficient', async t => {
  const h = harness(t, 3, (input, n) => reply(input, p => n === 1 || p.id === 3 ? '重复标题' : '差异 ' + p.title));
  await h.start();
  await wait(() => h.db.meta.progress.done === 3);
  assert.equal(h.requests.length, 2);
  assert.ok(h.requests[1].every(p => p.avoid === '重复标题'));
  assert.equal(h.db.meta.progress.failed, 1);
  assert.equal(h.db.records.size, 2);
});

test('manual batches can finish remaining pages after hitting the optional automatic limit', async t => {
  const h = harness(t, 3);
  await h.start({ limit: 1 });
  await wait(() => h.db.records.size === 1);
  await h.run('batch');
  await wait(() => h.db.records.size === 3);
  assert.equal(h.db.meta.usage.charged, 1);
});

test('manual name wins during generation and cancel survives a worker wake', async t => {
  const h = harness(t, 12);
  await h.start();
  await wait(() => h.requests.length === 1);
  const row = (await h.run('view')).rows[1];
  await h.run('edit', { tabId: 1, identity: row.identity, text: '锁定' });
  await h.run('cancel');
  await new Promise(resolve => setTimeout(resolve, 140));
  const wake = h.create();
  const restored = await wake.command({ kind: 'view' });
  assert.equal(restored.rows[1].display, '锁定');
  assert.equal(restored.progress.total, 0);
  assert.deepEqual(h.source, h.saved);
  wake.abort();
});

test('disambiguation respects the total page budget even at the smallest setting', () => {
  const fields = contextFor(tab, state, titleConfig({ budget: 100 }), { specific: '稿'.repeat(300) }, '重'.repeat(90));
  assert.ok(fields.avoid && fields.title);
  assert.equal(Array.from(Object.values(fields).join('')).length, 100);
});

test('a fenced title response is accepted without pausing or resending the page', async t => {
  const h = harness(t, 1, () => Response.json({ choices: [{ message: {
    content: '\n```json\n{"titles":[{"id":1,"title":"示例"}]}\n```\n',
  } }] }));
  await h.start();
  await wait(() => h.db.meta.progress.paused || h.db.records.size);
  assert.equal(h.db.meta.error, '');
  assert.equal((await h.run('view')).rows[1].display, '示例');
  assert.equal(h.requests.length, 1);
});

test('an empty completion retries automatically without a second page charge', async t => {
  const h = harness(t, 1, (pages, n) => n === 1
    ? Response.json({ choices: [{ message: { content: '' } }], usage: { total_tokens: 32 } })
    : reply(pages));
  await h.start({ limit: 1 });
  await wait(() => h.db.meta.progress.paused || h.db.records.size);
  assert.equal(h.db.meta.error, '');
  assert.equal(h.requests.length, 2);
  assert.equal(h.db.meta.usage.charged, 1);
  assert.equal(h.db.meta.usage.tokens, 132);
});

test('complete title arrays still require explicit numeric ids and pass the same safety checks', () => {
  const pages = [{ title: 'One' }, { title: 'Two' }];
  const rows = [{ id: 2, title: '第二页' }, { id: 1, title: '<unsafe>' }];
  assert.deepEqual([...validateTitles(JSON.stringify(rows), pages)], [[1, '第二页']]);
  assert.throws(() => validateTitles('["不能按顺序猜测"]', pages));
  assert.throws(() => validateTitles('解释 ' + JSON.stringify(rows), pages));
});

test('failed completions have distinct safe reasons and never commit truncated titles', async t => {
  for (const [body, reason] of [
    ['SENSITIVE', 'AI 响应不是有效 JSON'],
    [{ choices: [] }, 'AI 响应缺少消息'],
    [{ choices: [{ message: { content: '  ' } }] }, 'AI 响应为空'],
    [{ choices: [{ message: { content: '{"titles":' } }] }, 'AI 标题 JSON 无效'],
    [{ choices: [{ message: { content: '{"SENSITIVE":1}' } }] }, 'AI 响应缺少标题列表'],
    [{ choices: [{ finish_reason: 'length', message: { content: '{"titles":[{"id":1,"title":"示例"}]}' } }] }, 'AI 回复被截断'],
  ]) {
    t.mock.method(globalThis, 'fetch', async () => typeof body === 'string' ? new Response(body) : Response.json(body));
    await assert.rejects(api.requestTitles([{ title: 'One' }], titleConfig(), 'test', new AbortController().signal),
      { message: reason, retry: true });
    t.mock.restoreAll();
  }
});

test('a timeout while reading the response body is retryable, not a format error', async t => {
  let expire;
  t.mock.method(globalThis, 'setTimeout', callback => { expire = callback; });
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => ({
    ok: true, status: 200,
    json: async () => { expire(); signal.throwIfAborted(); },
  }));
  await assert.rejects(api.requestTitles([{ title: 'One' }], titleConfig(), 'test', new AbortController().signal),
    { message: 'AI 请求超时', retry: true });
});

test('a legacy format error stays paused on wake without reporting a fresh failure', async t => {
  const h = harness(t);
  await h.start({ limit: 1 });
  await h.run('pause');
  h.db.meta.error = 'AI 返回格式异常';
  const wake = h.create();
  t.after(() => wake.abort());
  const initial = await wake.command({ kind: 'view' });
  assert.equal(initial.error, '');
  assert.equal(initial.progress.paused, true);
  assert.equal(h.db.meta.error, '');
  assert.equal(h.db.meta.queue.length, 1);
  assert.equal(h.requests.length, 0);
  await wake.command({ kind: 'resume' });
  await wait(() => h.db.records.size === 1);
  assert.equal(h.requests.length, 1);
});

test('retry transient errors twice, pause and preserve the pending task until resumed', async t => {
  const h = harness(t, 1, (pages, n) => n <= 3 ? new Response('', { status: 503 }) : reply(pages));
  await h.start({ limit: 1 });
  await wait(() => h.db.meta.progress.paused);
  assert.equal(h.requests.length, 3);
  assert.equal(h.db.meta.queue.length, 1);
  assert.match(h.db.meta.error, /503/);
  const wake = h.create();
  t.after(() => wake.abort());
  const initial = await wake.command({ kind: 'view' });
  assert.ok(initial.progress.paused);
  assert.match(initial.error, /503/);
  await wake.command({ kind: 'resume' });
  await wait(() => h.db.records.size === 1);
  assert.equal(h.db.meta.queue.length, 0);
  assert.equal(h.requests.length, 4);
  assert.equal(h.db.meta.usage.charged, 1);
  assert.deepEqual(h.source, h.saved);
});

test('snapshot ring survives wake, rejects damaged points and never resumes a paid job', async t => {
  const h = harness(t);
  await h.start({ automatic: false, preference: 'private preference' });
  for (let i = 0; i < 7; i++) await h.run('snapshot');
  assert.equal(h.db.points.length, 5);
  assert.equal(new Set(h.db.points.map(p => p.id)).size, 5);
  for (const point of h.db.points) {
    assert.equal(point.data.config.enabled, false);
    assert.deepEqual(Object.keys(point.data).sort(), ['config', 'records', 'version']);
  }
  h.db.points[0].data.records.push({ key: 'broken' });
  h.db.damaged = true;
  const wake = h.create();
  t.after(() => wake.abort());
  const v = await wake.command({ kind: 'view' });
  assert.match(v.error, /队列损坏/);
  assert.equal(v.config.enabled, false);
  await assert.rejects(wake.command({ kind: 'clear' }), /队列损坏/);
  await assert.rejects(wake.command({ kind: 'recover', id: v.points[0].id }), /快照损坏/);
  const recovered = await wake.command({ kind: 'recover', id: v.points[1].id });
  assert.equal(recovered.config.enabled, false);
  assert.equal(recovered.config.preference, 'private preference');
  assert.equal(recovered.points[0].reason, 'recover');
  assert.equal(h.requests.length, 0);
  assert.deepEqual(h.source, h.saved);
});

test('a malformed title import is rejected before merging any record or rotating safety points', async t => {
  const h = harness(t);
  await h.start({ automatic: false });
  const before = structuredClone(h.db);
  await assert.rejects(h.service.restore({ version: 1, records: [
    { key: 'a'.repeat(64), custom: 'new' }, { key: 'invalid', custom: 'broken' },
  ] }), /备份格式错误/);
  assert.deepEqual(h.db, before);
  assert.equal((await h.service.backup()).records.length, 0);
});

test('first manual generation cannot leave an unrestorable placeholder after cancellation', async t => {
  const h = harness(t);
  await h.start({ automatic: false });
  await h.run('pause');
  await h.run('generate', { tabId: 1, identity: (await h.run('view')).rows[1].identity });
  await h.run('cancel');
  assert.equal((await h.service.backup()).records.length, 0);
  const { points } = await h.run('snapshot');
  await h.run('recover', { id: points[0].id });
  assert.equal(h.requests.length, 0);
});
