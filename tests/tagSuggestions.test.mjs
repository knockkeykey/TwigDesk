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
  ['malformed response', () => Response.json({}), /格式/],
  ['empty plan', () => Response.json({ choices: [{ message: { content: '{"rules":[]}' } }] }), /没有返回规则/],
  ['truncated', () => Response.json({ choices: [{ finish_reason: 'length' }] }), /截断/],
  ['filtered', () => Response.json({ choices: [{ finish_reason: 'content_filter' }] }), /过滤/],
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

const localScopes = async (addresses, exclude = []) => {
  const parse = (s) => new URL(s);
  const data = { include: addresses.map(parse), exclude: exclude.map(parse) };
  const { suggestions } = await api.suggest({}, data, '', signal);
  for (const s of suggestions) {
    assert.equal(api.validatePattern(s.pattern, data), '');
    assert.doesNotMatch(s.description + s.detail, /路径段|查询参数|正则|上级目录/);
  }
  return suggestions;
};
const matches = (s, href) => new RegExp(s.pattern, 'i').test(href);

test('weekly scopes distinguish other issues, the same page, the blog, the site and the exact link', async () => {
  const host = 'https://www.ruanyifeng.com/';
  const example = host + 'blog/2026/12/weekly-issue-424.html';
  const [weekly, page, blog, site, exact] = await localScopes([example]);
  assert.match(weekly.detail, /第 425 期/);
  assert.match(page.description, /这一期/);
  assert.ok(exact.exact);
  const cases = [
    [example + '?share=1#top', [true, true, true, true, false]],
    [host + 'blog/2027/01/weekly-issue-425.html', [true, false, true, true, false]],
    [host + 'blog/2026/12/other.html', [false, false, true, true, false]],
    [host + 'about', [false, false, false, true, false]],
    ['https://elsewhere.test/?next=' + example, [false, false, false, false, false]],
  ];
  for (const [address, expected] of cases)
    assert.deepEqual([weekly, page, blog, site, exact].map((s) => matches(s, address)), expected);
});

test('numbered series retain their literal prefix, extension, fixed IDs and exclusions on other sites', async () => {
  const base = 'https://reports.example.test/org/42/';
  const input = base + 'data.v2_009.pdf';
  const [first] = await localScopes([input, base + 'data.v2_008.pdf'], [base + 'summary.pdf']);
  assert.match(first.detail, /data.v2_010.pdf/);
  assert.ok(matches(first, base + 'data.v2_010.pdf'));
  assert.ok(!matches(first, base + 'dataXv2_010.pdf'));
  assert.ok(!matches(first, base + 'data.v2_010.html'));
  assert.ok(!matches(first, base.replace('42', '43') + 'data.v2_010.pdf'));
  const [narrow] = await localScopes([input], [base + 'data.v2_010.pdf']);
  assert.ok(!matches(narrow, base + 'data.v2_010.pdf'));
});

test('product scope stays within a shop, regular pages stay literal, and home differs from site', async () => {
  const base = 'https://example.test/';
  const [products] = await localScopes([base + 'shops/42/products/123']);
  assert.match(products.description, /商品详情/);
  assert.ok(matches(products, base + 'shops/42/products/124'));
  assert.ok(!matches(products, base + 'shops/43/products/124'));
  assert.ok(!matches(products, base + 'shops/42/products'));
  const [plain] = await localScopes([base + 'docs/start']);
  assert.ok(!matches(plain, base + 'docs/end'));
  const [home, site] = await localScopes([base]);
  assert.match(home.description, /首页/);
  assert.ok(!matches(home, base + 'about'));
  assert.ok(matches(site, base + 'about'));
});

test('search, sensitive links and hash routes explain scope without storing private values', async () => {
  const base = 'https://example.test/';
  const [search] = await localScopes([base + 'search?q=private']);
  assert.match(search.detail, /关键词/);
  assert.ok(matches(search, base + 'search?q=other'));
  const [orders] = await localScopes([base + 'app/#!/orders/123?code=private']);
  assert.match(orders.description, /订单/);
  assert.ok(matches(orders, base + 'app/#!/orders/456'));
  assert.ok(!matches(orders, base + 'app/#!/reports/456'));
  const secret = await localScopes([base + 'token/123456789123?key=private']);
  assert.doesNotMatch(JSON.stringify([search, orders, secret]), /private|123456789123/);
});

test('model captions cannot misrepresent the scope and numbered templates are compiled locally', async (t) => {
  const include = [new URL('https://example.test/reports/summary-13.html')];
  const rules = [
    { parts: ['reports', '{n}'], name: 'wrong', children: false },
    { parts: [], name: 'site', children: true, description: '只给本页打标签' },
    { parts: ['reports', '{series}'], name: '报告', children: false, description: '保留相同路径段' },
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { content: JSON.stringify({ rules }) } }],
  }));
  const { suggestions } = await suggest({ include, exclude: [] });
  assert.equal(suggestions[0].name, '报告');
  assert.ok(matches(suggestions[0], 'https://example.test/reports/summary-14.html'));
  assert.equal(suggestions.find((s) => s.name === 'site').description, '整个网站');
  assert.doesNotMatch(JSON.stringify(suggestions), /保留相同路径段|只给本页|wrong/);
});

test('accept the numbered filename returned by DeepSeek for a monthly series', async (t) => {
  const rules = [{
    parts: ['blog', '{n}', '{n}', 'weekly-issue-{n}.html'],
    children: false, name: '阮一峰周刊文章',
    description: '匹配阮一峰博客中“科技爱好者周刊”的任意一期文章页面',
  }];
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ rules }) } }],
  }));
  const host = 'https://www.ruanyifeng.com/blog/';
  const input = new URL(host + '2026/12/weekly-issue-424.html');
  const result = await suggest({ include: [input], exclude: [] });
  assert.equal(result.reason, '');
  const [weekly] = result.suggestions;
  assert.equal(weekly.local, false);
  assert.equal(weekly.name, '阮一峰周刊文章');
  assert.ok(matches(weekly, host + '2027/01/weekly-issue-425.html'));
  assert.ok(!matches(weekly, host + '2027/01/other-425.html'));
});

test('a fixed issue with changing dates keeps a single-page choice alongside the local series', async (t) => {
  const rules = [{
    parts: ['blog', '{n}', '{n}', 'weekly-issue-424.html'], children: false, name: '阮一峰周刊文章',
    description: '匹配阮一峰博客中编号为 424 的周刊文章页面',
  }];
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ rules }) } }],
  }));
  const base = 'https://www.ruanyifeng.com/blog/';
  const input = new URL(base + '2026/12/weekly-issue-424.html');
  const result = await suggest({ include: [input], exclude: [] });
  assert.equal(result.reason, '');
  const [weekly, one] = result.suggestions;
  assert.equal(weekly.local, true);
  assert.ok(matches(weekly, base + '2027/01/weekly-issue-425.html'));
  assert.equal(one.local, false);
  assert.ok(matches(one, input.href + '?share=1'));
  assert.ok(!matches(one, base + '2027/01/weekly-issue-424.html'));
  assert.ok(!matches(one, base + '2026/12/weekly-issue-425.html'));
  assert.equal(result.suggestions.filter(s => s.description === one.description).length, 1);
  const requested = await suggest({ include: [input], exclude: [] }, '只要第424期，不限年月');
  assert.equal(requested.suggestions.length, 1);
  assert.ok(matches(requested.suggestions[0], base + '2027/01/weekly-issue-424.html'));
});

test('model numbered filename templates must match the examples literally and respect exclusions', async (t) => {
  const base = 'https://example.test/reports/';
  const include = [new URL(base + 'data.v2_009.pdf')];
  let file;
  t.mock.method(globalThis, 'fetch', async () => {
    const rules = [{ parts: ['reports', file], children: false, name: '报表' }];
    return Response.json({ choices: [{ message: { content: JSON.stringify({ rules }) } }] });
  });
  for (file of ['other_{n}.pdf', 'data.v2_{n}.html', '.*_{n}.pdf', 'data.v2_(.+).pdf']) {
    const rejected = await suggest({ include, exclude: [] });
    assert.match(rejected.reason, /写法/);
    assert.ok(rejected.suggestions.every(s => s.local));
  }
  file = 'data.v2_{n}.pdf';
  const { suggestions: [series] } = await suggest({ include, exclude: [] });
  assert.equal(series.local, false);
  assert.ok(matches(series, base + 'data.v2_010.pdf'));
  assert.ok(!matches(series, base + 'dataXv2_010.pdf'));
  const exclude = [new URL(base + 'data.v2_010.pdf')];
  const blocked = await suggest({ include, exclude });
  assert.match(blocked.reason, /排除/);
  assert.ok(blocked.suggestions.every(s => s.local && !matches(s, exclude[0].href)));
});
