import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  stdin: {
    contents:
      "export * from './options/tagSuggestions'; export * from './options/tagPreview'; export * from './shared/storage';",
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  write: false,
});
const api = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
const url = (path) => new URL('https://github.com/' + path);
const signal = new AbortController().signal;
const examples = {
  include: [url('vuejs/core/issues/12'), url('vitejs/vite/issues/98')],
  exclude: [url('vuejs/core/issues')],
};
const settings = { ...api.createDefaultSettings(), deepseekApiKey: 'mock' };
const suggest = (data = examples, note = '') => api.suggest(settings, data, note, signal);

test('local generation respects host boundaries, every example and counterexample', async () => {
  const { suggestions } = await api.suggest({}, examples, '', signal);
  assert.ok(suggestions.length);
  for (const s of suggestions) {
    const re = new RegExp(s.pattern, 'i');
    assert.equal(s.local, true);
    assert.ok(examples.include.every((u) => re.test(u.href)));
    for (const u of [
      'https://github.com.evil.test/vuejs/core/issues/1',
      'https://githubXcom/vuejs/core/issues/1',
      'https://evil.test/?next=https://github.com/vuejs/core/issues/1',
      examples.exclude[0].href,
    ])
      assert.equal(re.test(u), false, u);
  }
  assert.equal(api.parseAddress('https://user:pass@example.com'), null);
  assert.equal(api.parseAddress('chrome://extensions'), null);
  assert.equal(api.parseAddress('example.com/a').hostname, 'example.com');
});

test('model cannot inject regex and receives redacted examples only', async (t) => {
  let payload;
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    payload = JSON.parse(init.body).messages[1].content;
    const rules = [
      { parts: ['(a+)+'], name: 'bad', children: true, description: 'bad' },
      { parts: ['*', '*', 'issues', '{n}'], name: 'Issue', children: false, description: '所有 Issue' },
    ];
    return Response.json({ choices: [{ message: { content: JSON.stringify({ rules }) } }] });
  });
  const result = await suggest(
    { ...examples, include: [url('token/mySecret/issues/123?token=privateArg#hidden')] },
    '只看 https://github.com/session/mySession?arg=abc',
  );
  assert.doesNotMatch(payload, /mySecret|privateArg|mySession|123|abc|#hidden/);
  assert.equal(result.suggestions[0].name, 'Issue');
  assert.ok(!result.suggestions.some((s) => s.name === 'bad'));
  assert.equal(result.reason, '');
});

test('site exclusions never reach DeepSeek', async (t) => {
  const request = t.mock.method(globalThis, 'fetch', async () => {
    throw Error();
  });
  const result = await api.suggest({ ...settings, aiExcludedSites: 'github.com' }, examples, '', signal);
  assert.match(result.reason, /排除/);
  assert.equal(request.mock.callCount(), 0);
});

for (const [why, reply, reason] of [
  ['malformed response', () => Response.json({}), /有效规则/],
  ['HTTP error', () => new Response('hidden', { status: 429 }), /限流/],
  [
    'network error',
    () => {
      throw Error('privateArg');
    },
    /网络/,
  ],
  [
    'timeout',
    () => {
      throw Error();
    },
    /超时/,
  ],
])
  test(why + ' falls back without leaking the error', async (t) => {
    if (why === 'timeout') t.mock.method(AbortSignal, 'timeout', () => AbortSignal.abort());
    t.mock.method(globalThis, 'fetch', reply);
    const result = await suggest();
    assert.match(result.reason, reason);
    assert.ok(!result.reason.includes('privateArg'));
    assert.ok(result.suggestions.length && result.suggestions.every((x) => x.local));
  });

test('invalid, excessive or inaccurate expressions cannot be adopted', () => {
  for (const p of ['[', '(a+)+$', '(a|aa)*', '.*', '^https?://github', 'does-not-match'])
    assert.ok(api.validatePattern(p, examples), p);
});

test('preview distinguishes matching and effective pages, before and after promotion', () => {
  const draft = { id: 'new', urlPattern: 'github\\.com/.+/issues/\\d+', enabled: true, name: 'Issue' };
  const tabs = [{}, { manualTag: {} }, { autoTag: { ruleId: 'host' } }].map((t, tabId) => ({
    ...t,
    tabId,
    url: examples.include[0].href,
    title: '',
  }));
  const domain = { id: 'host', name: '网站', enabled: true, matchMode: 'host', urlPattern: 'github.com' };
  const blocked = api.previewRule([domain], draft, tabs, examples.include, false);
  assert.equal(blocked.rows[2].reason, '优先匹配「网站」');
  const promoted = api.previewRule([domain], draft, tabs, examples.include, true);
  assert.equal(promoted.rows[2].reason, '');
  const before = api.previewRule(settings.tagRules, draft, tabs, examples.include, false);
  assert.equal(before.conflict.id, 'rule-gitlab');
  assert.equal(before.rows.filter((r) => !r.reason).length, 0);
  const after = api.previewRule(settings.tagRules, draft, tabs, examples.include, true);
  assert.deepEqual(
    after.rows.map((r) => r.reason),
    ['', '手动标签', ''],
  );
  const order = api.putRule(settings.tagRules, draft, after.before);
  assert.deepEqual(
    order.filter((r) => r !== draft),
    settings.tagRules,
  );
  assert.equal(order.at(-2), draft);
});

test('one-time format conversion backs up rule data only, preserves legacy conditions and linked groups', async (t) => {
  const old = structuredClone(settings);
  delete old.tagRuleFormat;
  old.tagRules.forEach((r) => delete r.matchMode);
  old.tagRules[0].domSelector = '';
  old.tagRules[0].titlePattern = 'title';
  old.tagRules[1].enabled = false;
  old.tagRules.reverse();
  const store = { [api.STORAGE_KEY]: { settings: old } };
  let writes = 0;
  globalThis.chrome = {
    storage: {
      local: {
        get: async () => structuredClone(store),
        set: async (data) => {
          writes++;
          Object.assign(store, structuredClone(data));
        },
      },
    },
  };
  t.after(() => {
    delete globalThis.chrome;
  });
  const state = await api.loadAppState();
  assert.deepEqual(store.tabspace_tags_before_migration.tagRules, old.tagRules);
  assert.ok(!('deepseekApiKey' in store.tabspace_tags_before_migration));
  assert.equal(state.settings.tagRuleFormat, 2);
  assert.deepEqual(
    state.settings.tagRules,
    old.tagRules.map((r) => ({ ...r, matchMode: 'legacy' })),
  );
  assert.deepEqual(state.settings.smartGroupRules, old.smartGroupRules);
  await api.saveAppState(state);
  assert.deepEqual((await api.loadAppState()).settings, state.settings);
  assert.equal(writes, 2);
  store[api.STORAGE_KEY] = { settings: old };
  chrome.storage.local.set = async () => {
    throw Error('quota');
  };
  const fallback = await api.loadAppState();
  assert.deepEqual(fallback.settings.tagRules, old.tagRules);
  assert.equal(fallback.settings.tagRuleFormat, 1);
});

test('manual domain input is literal and constrained to the intended host', () => {
  const section = new RegExp(api.manualPattern('figma.com/design/*'), 'i');
  assert.ok(section.test('https://figma.com/design/123'));
  assert.ok(!section.test('https://figma.com/designers/123'));
  assert.ok(!section.test('https://other.test/?ref=figma.com/design/123'));
  const pattern = new RegExp(api.manualPattern('github.com/vuejs'), 'i');
  assert.ok(pattern.test('https://github.com/vuejs/core'));
  assert.ok(!pattern.test('https://githubXcom/vuejs/core'));
  assert.ok(!pattern.test('https://example.com/?next=github.com/vuejs'));
  assert.equal(api.manualPattern('^https://foo\\.test/.*$'), '^https://foo\\.test/.*$');
});

test('hash routes match the issue detail, ignoring query parameters before and after #', async (t) => {
  const route = (path) => new URL('https://ones.cn/project/?org=privateOrg#/team/demo/' + path);
  const data = {
    include: [route('issue/123?code=privateCode'), route('issue/456')],
    exclude: [route('dashboard')],
  };
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const message = JSON.parse(init.body).messages[1].content;
    assert.doesNotMatch(message, /privateOrg|privateCode|123|456/);
    assert.deepEqual(JSON.parse(message).routeParts[0], ['team', 'demo', 'issue', '{n}']);
    const rules = [
      { parts: ['team', 'demo', 'issue', '{n}'], children: false, name: 'Issue', description: '详情页' },
    ];
    return Response.json({ choices: [{ message: { content: JSON.stringify({ rules }) } }] });
  });
  const result = await suggest(data, '只看详情页');
  assert.equal(result.reason, '');
  assert.equal(result.suggestions.length, 1, 'do not add a broader local rule when prose restricts scope');
  const local = await api.suggest({}, data, '', signal);
  for (const item of [result, local]) {
    const pattern = item.suggestions[0].pattern;
    const re = new RegExp(pattern, 'i');
    assert.ok(re.test('https://ones.cn/project/#/team/demo/issue/789'));
    assert.ok(!re.test(route('dashboard').href));
    assert.ok(!re.test(route('issue/789/files').href));
    assert.ok(!re.test('https://ones.cn/other/#/team/demo/issue/789'));
    assert.doesNotMatch(pattern, /private/);
  }
});
