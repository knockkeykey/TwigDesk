import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({ entryPoints: ['src/background/aiContext.ts'], bundle: true,
  write: false, platform: 'node', format: 'iife', globalName: 'ai' });
const deep = { aiReading: 'deep', organizeUseAi: true, aiExcludedSites: 'private.test' };
const standard = { ...deep, aiReading: 'standard' };
const page = { tabId: 42, url: 'https://docs.test/a?token=secret' };
const day = 86_400_000;

function setup() {
  const local = {}, session = {}, calls = [];
  const storage = data => ({
    get: async key => ({ [key]: structuredClone(data[key]) }),
    set: async values => Object.assign(data, structuredClone(values)),
    remove: async key => { delete data[key]; },
  });
  let now = 100 * day;
  const scripting = { executeScript: async input => {
    calls.push(input.target.tabId);
    return [{ result: { heading: 'Heading', summary: 'Body password=never-send' } }];
  } };
  const context = vm.createContext({ URL, crypto, TextEncoder, Date: { now: () => now },
    setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
    chrome: { scripting, storage: { local: storage(local), session: storage(session) } } });
  vm.runInContext(outputFiles[0].text, context);
  return { ai: context.ai, local, session, scripting, calls, advance(ms) { now += ms; } };
}

test('AI consent cannot silently upgrade from standard to deep or be granted for a mismatched mode', async () => {
  const { ai } = setup();
  assert.equal(await ai.authorize(deep), false);
  assert.equal(await ai.authorize(standard, 'deep'), false);
  assert.equal(await ai.authorize(standard, 'standard'), true);
  assert.equal(await ai.authorize(deep), false);
  assert.equal(await ai.authorize(deep, 'deep'), true);
  assert.equal(await ai.authorize(standard), true);
});

test('AI context strips tokens, Chinese credentials, links, emails and long identifiers', () => {
  const { ai } = setup();
  for (const secret of ['密码：abc123', '验证码 123456', '密钥=private', 'Bearer sensitive', 'api_key=secret',
    'https://site.test/x?t=1', 'demo+test@foo.test', 'ghp_1234567890', 'a'.repeat(42)]) {
    assert.match(ai.redact('topic ' + secret + ' done'), /^topic \[(隐藏|链接|邮箱)\] done$/);
  }
});

test('AI cache has a 30 minute lifetime, isolates reading modes and never wakes discarded tabs', async () => {
  const { ai, calls, session, advance } = setup();
  const read = async settings => (await ai.pageContexts([page], settings)).get(42);
  assert.equal((await read(deep)).summary, 'Body [隐藏]');
  assert.doesNotMatch(JSON.stringify(session), /docs\.test|secret|never-send/);
  advance(30 * 60_000 - 1);
  await read(deep);
  assert.deepEqual(calls, [42]);
  advance(1);
  await read(deep);
  assert.deepEqual(calls, [42, 42]);
  assert.equal((await read(standard)).summary, undefined);
  assert.equal((await read({ ...standard, aiReadPageHeading: false })).heading, undefined);
  const result = await ai.pageContexts([{ ...page, url: 'https://else.test/', discarded: true },
    { tabId: 7, url: 'https://sub.private.test/a' }], deep);
  assert.equal(result.has(7), false);
  assert.equal(result.get(42).summary, undefined);
  assert.deepEqual(calls, [42, 42, 42]);
});

test('preview diagnostics count cache hits and extraction failures without copying private errors', async () => {
  const { ai, scripting } = setup();
  const stats = { hits: 0, timeouts: 0, failures: 0 };
  await ai.pageContexts([page], deep, stats);
  scripting.executeScript = async () => { throw new Error('secret page'); };
  const rows = await ai.pageContexts([page, { tabId: 7, url: 'https://else.test/' }], deep, stats);
  assert.deepEqual(stats, {hits:1, timeouts:0, failures:1});
  assert.equal(rows.get(7).summary, undefined);
});

test('clearing AI context while extraction is in flight prevents late writes', async () => {
  const { ai, scripting, session } = setup();
  const started = Promise.withResolvers(), output = Promise.withResolvers();
  scripting.executeScript = () => { started.resolve(); return output.promise; };
  const pending = ai.pageContexts([page], deep);
  await started.promise;
  await ai.clearContext();
  output.resolve([{ result: { summary: 'late' } }]);
  await pending;
  assert.deepEqual(session, {});
});

test('activity requires opt-in, sums concurrent writes by hashed URL and drops expired and future days', async () => {
  const { ai, local, advance } = setup();
  ai.trackActivity(page, standard, 10, true);
  await ai.clearContext(); // wait for queued counter updates
  assert.deepEqual(local, {});
  await ai.authorize(standard, 'standard');
  ai.trackActivity(page, { ...standard, organizeUseAi: false }, 11, true);
  ai.trackActivity({ ...page, url: 'https://private.test/' }, standard, 20, true);
  await ai.clearContext();
  assert.equal(local.aiPlanningStatsV1, undefined);
  for (let i = 0; i < 10; i++) ai.trackActivity({ ...page, tabId: i }, standard, 3, i % 2 === 0);
  await ai.clearContext();
  const stats = local.aiPlanningStatsV1;
  assert.doesNotMatch(JSON.stringify(stats), /docs\.test|secret/);
  const [hash] = Object.keys(stats[100]);
  assert.match(hash, /^[a-f0-9]{32}$/);
  assert.deepEqual(stats[100][hash], { visits: 5, seconds: 30 });
  stats[108] = stats[100];
  const read = async () => (await ai.pageContexts([page], { ...standard, aiReadPageHeading: false })).get(42);
  advance(day * 6);
  assert.equal((await read()).seconds, 30);
  advance(day);
  assert.equal((await read()).visits, 0);
  ai.trackActivity(page, standard, 2, true);
  await ai.clearContext();
  assert.deepEqual(Object.keys(local.aiPlanningStatsV1), ['107']);
});
