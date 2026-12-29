import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  stdin: {
    contents: `
      export * from './src/shared/aiClient';
      export { requestAiPlan } from './src/shared/deepseekOrganize';
      export { localAiConnection } from './src/shared/aiProvider';
      export { languageKey, startLanguage } from './src/shared/i18n';
      export { migrateSettings, createDefaultSettings } from './src/shared/storage';
      export * from './src/shared/aiUsage';
      export * from './src/shared/aiPlan';
      export * from './src/shared/tabTitles';
      export * from './src/background/titles/generate';
      export * from './src/background/aiVirtualName';
      export * from './src/background/aiSemanticSearch';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'node',
});

const api = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);

const {
  resolveAiConfig,
  normalizeAiBaseUrl,
  isAiConfigured,
  requestAiChat,
  testAiConnection,
  normalizeAiUsage,
  parseSections,
  applyWorkspacePlan,
  titleConfig,
  contextFor,
  effectiveTitleExcluded,
  collectVirtualDescendants,
  parseVirtualNameReply,
  generateVirtualTabName,
  buildSemanticCandidates,
  parseSemanticSearchReply,
  runAiSemanticSearch,
} = api;

function mockChromeStorage(initial = {}) {
  const data = { ...initial };
  const prevChrome = globalThis.chrome;
  globalThis.chrome = {
    storage: {
      local: {
        get: async (key) => ({ [key]: structuredClone(data[key]) }),
        set: async (values) => Object.assign(data, structuredClone(values)),
        remove: async (key) => { delete data[key]; },
      },
      session: {
        get: async () => ({}),
        set: async () => {},
        remove: async () => {},
      },
    },
  };
  return {
    data,
    restore: () => {
      if (prevChrome === undefined) delete globalThis.chrome;
      else globalThis.chrome = prevChrome;
    },
  };
}

test('language defaults follow the UI until selection and preserve legacy keys and endpoints', async () => {
  const env = mockChromeStorage({ [api.languageKey]: 'en' });
  const previousFetch = globalThis.fetch;
  try {
    globalThis.chrome.runtime = { getURL: path => path };
    globalThis.chrome.storage.onChanged = { addListener() {} };
    globalThis.fetch = async () => Response.json({});
    await api.startLanguage();
    const fresh = api.createDefaultSettings();
    assert.equal(fresh.aiProvider, 'openai');
    assert.equal(resolveAiConfig(fresh).baseUrl, 'https://api.openai.com/v1');
    const emptyLegacy = api.migrateSettings({ aiProvider: 'deepseek', aiBaseUrl: '', aiModel: '', deepseekApiKey: '' });
    assert.equal(emptyLegacy.aiProvider, 'openai');
    for (const original of [{ deepseekApiKey: 'legacy' }, { aiProvider: 'deepseek', aiModel: 'deepseek-flash' },
      { aiProvider: 'deepseek', aiBaseUrl: 'https://api.deepseek.com' }, { aiProvider: 'deepseek', aiProviderAuto: false }]) {
      const saved = api.migrateSettings(original);
      assert.equal(resolveAiConfig(saved).provider, 'deepseek');
      assert.equal(saved.aiProviderAuto, false);
    }
    const configured = api.migrateSettings({ ...fresh, deepseekApiKey: 'openai-test' });
    env.data[api.languageKey] = 'zh-TW';
    await api.startLanguage();
    assert.equal(resolveAiConfig(emptyLegacy).provider, 'deepseek');
    assert.equal(resolveAiConfig(fresh).model, 'deepseek-flash');
    assert.equal(resolveAiConfig(configured).baseUrl, 'https://api.openai.com/v1');
    const restored = api.migrateSettings({ ...api.createDefaultSettings(), ...api.localAiConnection(configured) });
    assert.equal(resolveAiConfig(restored).provider, 'openai');
    assert.equal(restored.deepseekApiKey, 'openai-test');
    assert.deepEqual(api.localAiConnection(fresh), {});
    for (const aiProvider of ['openai', 'custom', 'ollama']) {
      assert.equal(resolveAiConfig(api.migrateSettings({ aiProvider })).provider, aiProvider);
    }
  } finally {
    env.data[api.languageKey] = 'zh-CN';
    await api.startLanguage();
    globalThis.fetch = previousFetch;
    env.restore();
  }
});

test('unified AI client resolves DeepSeek, OpenAI, local Ollama and custom endpoints cleanly', () => {
  assert.equal(normalizeAiBaseUrl('https://api.example.com/v1/chat/completions/'), 'https://api.example.com/v1');
  assert.equal(normalizeAiBaseUrl('http://localhost:11434/v1/'), 'http://localhost:11434/v1');
  assert.equal(normalizeAiBaseUrl('javascript:alert(1)'), '');

  const dsMissing = resolveAiConfig({ aiProvider: 'deepseek', deepseekApiKey: '' });
  assert.equal(dsMissing.ready, false);
  assert.equal(dsMissing.isDeepSeek, true);

  const ollama = resolveAiConfig({ aiProvider: 'ollama', deepseekApiKey: '' });
  assert.equal(ollama.ready, true);
  assert.equal(ollama.isLocal, true);
  assert.equal(ollama.isDeepSeek, false);
  assert.equal(ollama.baseUrl, 'http://localhost:11434/v1');
  assert.equal(isAiConfigured({ aiProvider: 'ollama' }), true);

  const custom = resolveAiConfig({
    aiProvider: 'custom',
    aiBaseUrl: 'https://openrouter.ai/api/v1/',
    aiModel: 'openai/gpt-4o-mini',
    deepseekApiKey: '',
  });
  assert.equal(custom.ready, true);
  assert.equal(custom.baseUrl, 'https://openrouter.ai/api/v1');
});

test('requestAiChat sends thinking only to DeepSeek and falls back to /api/tags on Ollama', async () => {
  const env = mockChromeStorage();
  try {
    const sent = [];
    const fakeFetch = async (url, init) => {
      sent.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
          usage: { total_tokens: 123 },
        }),
      };
    };

    const dsCfg = resolveAiConfig({ aiProvider: 'deepseek', deepseekApiKey: 'sk-test' });
    await requestAiChat(dsCfg, { feature: 'organize', systemPrompt: 'sys', userContent: { a: 1 } }, fakeFetch);
    assert.deepEqual(JSON.parse(sent[0].init.body).thinking, { type: 'disabled' });
    assert.equal(sent[0].init.headers.Authorization, 'Bearer sk-test');

    const ollamaCfg = resolveAiConfig({ aiProvider: 'ollama' });
    await requestAiChat(ollamaCfg, { feature: 'virtualName', systemPrompt: 'sys', userContent: { a: 1 } }, fakeFetch);
    assert.equal('thinking' in JSON.parse(sent[1].init.body), false);
    assert.equal('Authorization' in sent[1].init.headers, false);

    // Wait microtasks for serialized usage write
    await new Promise((r) => setTimeout(r, 20));
    const savedUsage = normalizeAiUsage(env.data.aiGlobalUsageV1);
    assert.equal(savedUsage.totalRequests, 2);
    assert.equal(savedUsage.totalTokens, 246);
    assert.equal(savedUsage.byFeature.organize.requests, 1);
    assert.equal(savedUsage.byFeature.virtualName.requests, 1);

    // Ollama /v1/models 404 -> falls back to /api/tags
    const conn = await testAiConnection({ aiProvider: 'ollama' }, async (url) => {
      if (url.endsWith('/v1/models')) return { ok: false, status: 404 };
      if (url.endsWith('/api/tags')) {
        return { ok: true, status: 200, json: async () => ({ models: [{ name: 'qwen2.5:7b' }] }) };
      }
      throw new Error('unexpected url ' + url);
    });
    assert.equal(conn.ok, true);
    assert.deepEqual(conn.models, ['qwen2.5:7b']);
  } finally {
    env.restore();
  }
});

test('global AI excluded sites apply to AI title context extraction', () => {
  const cfg = titleConfig();
  const settings = { aiExcludedSites: 'secret.corp, mail.example.com' };
  assert.deepEqual(effectiveTitleExcluded(cfg, settings), ['secret.corp', 'mail.example.com']);

  const state = {
    settings,
    workspaces: [],
    tabs: {
      1: { tabId: 1, url: 'https://sub.secret.corp/doc', title: 'Private', parentTabId: null, workspaceId: null },
      2: { tabId: 2, url: 'https://public.dev/guide', title: 'Guide', parentTabId: null, workspaceId: null },
    },
  };
  assert.deepEqual(contextFor(state.tabs[1], state, cfg, { h1: 'Secret' }), {});
  assert.equal(contextFor(state.tabs[2], state, cfg, { h1: 'Guide H1' }).title, 'Guide');
});

test('AI organize supports wrapVirtual folding into virtual parent tabs while preserving manual dividers', () => {
  const tab = (tabId, extra = {}) => ({
    tabId, order: tabId, windowId: 1, workspaceId: 'ws', parentTabId: null,
    url: `https://docs.test/${tabId}`, title: `Doc ${tabId}`, ...extra,
  });
  const tabs = [tab(1), tab(2), tab(3), tab(4)];
  const sections = parseSections(
    {
      sections: [
        { title: '参考文档', tabIds: [1, 2, 3], parents: { 3: 2 }, wrapVirtual: true },
        { title: '单页不折叠', tabIds: [4], wrapVirtual: true },
      ],
    },
    [1, 2, 3, 4],
    [],
    false,
    true,
  );
  assert.equal(sections[0].wrapVirtual, true);
  assert.equal(sections[1].wrapVirtual, undefined);

  const ws = {
    dividers: [{ id: 'manual', label: '手动区' }],
    rootOrder: [
      { kind: 'divider', id: 'manual' },
      { kind: 'tab', tabId: 1 },
      { kind: 'tab', tabId: 2 },
      { kind: 'tab', tabId: 3 },
      { kind: 'tab', tabId: 4 },
    ],
  };
  const folders = [];
  let divSeq = 0;
  applyWorkspacePlan(ws, tabs, sections, () => `auto_${++divSeq}`, (title, directRootIds) => {
    const folder = {
      virtual: true, tabId: -100 - folders.length, windowId: 1, workspaceId: 'ws',
      parentTabId: null, order: 0, url: '', title, collapsed: true,
    };
    folders.push({ folder, directRootIds });
    return folder;
  });

  assert.equal(folders.length, 1);
  assert.equal(folders[0].folder.title, '参考文档');
  assert.deepEqual(folders[0].directRootIds, [1, 2]);
  assert.equal(tabs[0].parentTabId, -100);
  assert.equal(tabs[1].parentTabId, -100);
  assert.equal(tabs[2].parentTabId, 2); // existing intra-section parent preserved!
  assert.equal(tabs[3].parentTabId, null);
  assert.deepEqual(ws.rootOrder, [
    { kind: 'divider', id: 'manual' },
    { kind: 'tab', tabId: -100 },
    { kind: 'divider', id: 'auto_1' },
    { kind: 'tab', tabId: 4 },
  ]);
});

test('virtual tab AI auto-naming respects excluded sites and validates reply + emoji', async () => {
  const env = mockChromeStorage();
  try {
    assert.equal(parseVirtualNameReply('{"title":"其他"}'), null);
    assert.deepEqual(parseVirtualNameReply('{"title":"React 性能调研","emoji":"memo"}'), {
      title: 'React 性能调研',
      emoji: 'memo',
    });
    assert.deepEqual(parseVirtualNameReply('{"title":"API 文档","emoji":"invalid-id"}'), {
      title: 'API 文档',
      emoji: undefined,
    });

    const state = {
      settings: { aiProvider: 'ollama', aiExcludedSites: 'private.test' },
      workspaces: [{ id: 'w1', name: '前端项目' }],
      tabs: {
        [-10]: { virtual: true, tabId: -10, workspaceId: 'w1', windowId: 1, parentTabId: null, order: 0, url: '', title: '' },
        1: { tabId: 1, workspaceId: 'w1', windowId: 1, parentTabId: -10, order: 0, url: 'https://react.dev/learn', title: 'React Docs' },
        2: { tabId: 2, workspaceId: 'w1', windowId: 1, parentTabId: -10, order: 1, url: 'https://private.test/secret', title: 'Secret' },
      },
    };
    assert.deepEqual(collectVirtualDescendants(state, -10).map((t) => t.tabId), [1]);

    const res = await generateVirtualTabName(state, -10, async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '{"title":"React 学习资料","emoji":"bookmark"}' } }],
        usage: { total_tokens: 42 },
      }),
    }));
    assert.deepEqual(res, { ok: true, title: 'React 学习资料', emoji: 'bookmark' });
  } finally {
    env.restore();
  }
});

test('AI semantic search indexes open tabs, todos and deduplicated snapshot tabs while enforcing consent & exclusions', async () => {
  const env = mockChromeStorage();
  try {
    const state = {
      settings: { aiProvider: 'ollama', aiExcludedSites: 'bank.test', aiSemanticSearch: true, aiReading: 'standard' },
      workspaces: [
        {
          id: 'w1',
          name: '前端研发',
          windowId: 1,
          todosEnabled: true,
          todos: [{ id: 'td1', title: '周五前完成发版评审', completed: false, createdAt: 1 }],
        },
      ],
      tabs: {
        1: { tabId: 1, workspaceId: 'w1', windowId: 1, parentTabId: null, order: 0, url: 'https://css-tricks.com/grid', title: 'A Complete Guide to CSS Grid', lastAccessed: Date.now() },
        2: { tabId: 2, workspaceId: 'w1', windowId: 1, parentTabId: null, order: 1, url: 'https://bank.test/account', title: 'My Bank' },
      },
    };
    const snapshots = [
      {
        id: 'snap1',
        createdAt: Date.now() - 86_400_000,
        reason: 'manual',
        label: '昨天备份',
        data: {
          workspaces: [{ id: 'old1', name: '报销' }],
          tabs: {
            10: { tabId: 10, workspaceId: 'old1', windowId: 1, parentTabId: null, order: 0, url: 'https://css-tricks.com/grid', title: 'Duplicate Open Tab' },
            11: { tabId: 11, workspaceId: 'old1', windowId: 1, parentTabId: null, order: 1, url: 'https://oa.company.dev/invoice', title: '差旅发票申请入口' },
            12: { tabId: 12, workspaceId: 'old1', windowId: 1, parentTabId: null, order: 2, url: 'https://bank.test/old', title: 'Excluded Snapshot' },
          },
        },
      },
    ];

    const candidates = buildSemanticCandidates(state, snapshots, true);
    assert.deepEqual(
      candidates.map((c) => [c.alias, c.match.kind]),
      [['T1', 'tab'], ['D1', 'todo'], ['S1', 'snapshot']],
    );

    const parsed = parseSemanticSearchReply(
      JSON.stringify({
        matches: [
          { id: 'S1', reason: '历史快照里的发票报销入口' },
          { id: 'S1', reason: 'duplicate ignored' },
          { id: 'NOPE', reason: 'fabricated ignored' },
        ],
      }),
      candidates,
    );
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].kind, 'snapshot');
    assert.equal(parsed[0].url, 'https://oa.company.dev/invoice');

    // Requires consent on first call
    const needsConsent = await runAiSemanticSearch(state, '报销发票', snapshots);
    assert.equal(needsConsent.ok, false);
    assert.equal(needsConsent.needsConsent, 'standard');

    // Succeeds once consent is granted
    const okRes = await runAiSemanticSearch(
      state,
      '报销发票',
      snapshots,
      { consent: 'standard' },
      async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: '{"matches":[{"id":"S1","reason":"匹配发票报销入口"}]}' } }],
          usage: { total_tokens: 88 },
        }),
      }),
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.matches.length, 1);
    assert.equal(okRes.matches[0].snapshotLabel, '昨天备份');
  } finally {
    env.restore();
  }
});

test('master switch defaults on, persists off and blocks all providers even with credentials', async () => {
  assert.equal(api.createDefaultSettings().aiEnabled, true);
  assert.equal(api.migrateSettings({}).aiEnabled, true);
  let calls = 0;
  const fetch = async () => { calls++; throw Error('unexpected request'); };
  for (const aiProvider of ['deepseek', 'openai', 'ollama', 'custom']) {
    const settings = api.migrateSettings({
      aiProvider, aiProviderAuto: false, aiEnabled: false, deepseekApiKey: 'fixture',
      aiBaseUrl: 'https://example.test/v1', aiModel: 'demo', cleanupUseAi: false, organizeUseAi: true,
    });
    const enabled = { ...settings, aiEnabled: true };
    assert.equal(settings.aiEnabled, false);
    assert.equal(settings.deepseekApiKey, 'fixture');
    assert.equal(settings.cleanupUseAi, false);
    assert.equal(settings.organizeUseAi, true);
    assert.equal(resolveAiConfig(settings).ready, false);
    assert.equal(resolveAiConfig(enabled).ready, true);
    assert.notEqual(api.aiConfigSignature(enabled), api.aiConfigSignature(settings));
    assert.match((await testAiConnection(settings, fetch)).error, /总开关已关闭/);
    await assert.rejects(requestAiChat(resolveAiConfig(settings), { feature: 'organize' }, fetch), /总开关已关闭/);
    assert.match((await generateVirtualTabName({ settings }, 3, fetch)).error, /总开关已关闭/);
    assert.match((await runAiSemanticSearch({ settings }, 'design', [], {}, fetch)).error, /总开关已关闭/);
  }
  assert.equal(calls, 0);
});

test('AI previews allow a slow response body but bound both phases without retrying', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const feature of ['organize', 'combined', 'cleanup']) {
    let calls = 0;
    const preview = (headersMs, bodyMs) => api.requestAiPlan('stub', 'JSON', {}, async (_, { signal }) => {
      calls++;
      const wait = ms => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        setTimeout(resolve, ms);
      });
      if (headersMs) await wait(headersMs);
      return { ok: true, async json() {
        await wait(bodyMs);
        return { choices: [{ message: { content: '{}' } }] };
      } };
    }, feature);
    const slow = preview(0, 75_000);
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(75_000);
    assert.equal(await slow, '{}');
    const noHeaders = assert.rejects(preview(35_000, 0), { phase: 'headers' });
    t.mock.timers.tick(28_000);
    await noHeaders;
    const stalled = assert.rejects(preview(0, 125_000), { phase: 'body' });
    await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(120_000);
    await stalled;
    assert.equal(calls, 3);
  }
});

test('switching AI off cancels pending model and connection requests without reporting a timeout', async () => {
  const config = { aiProvider: 'ollama' };
  const hold = (_, { signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')));
  });
  const chat = requestAiChat(resolveAiConfig(config), { feature: 'organize', systemPrompt: 'fixture', userContent: {} }, hold);
  const connection = testAiConnection(config, hold);
  api.cancelAiRequests();
  await assert.rejects(chat, /总开关已关闭/);
  assert.match((await connection).error, /总开关已关闭/);
});
