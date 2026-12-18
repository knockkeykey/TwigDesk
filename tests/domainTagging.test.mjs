import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { contents: `export * from './domainTagging'; export * from './storage';
    export { getEffectiveTag, evaluateTagRules } from './tagEngine'; export { planWorkspaceCleanup } from './workspaceCleanup';`,
    resolveDir: fileURLToPath(new URL('../src/shared/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, format: 'iife', globalName: 'api', platform: 'node',
});
const context = vm.createContext({ URL, console });
vm.runInContext(outputFiles[0].text, context);
const api = context.api;
const plain = value => JSON.parse(JSON.stringify(value));
const host = 'hub.ihapilive.com';
const url = `https://${host}/fe-app-feature/ai-customer-service/index.html#/aiChat`;
const now = new Date(2026, 11, 9, 12).getTime();
const day = 86_400_000;
const sample = (tabId = 1, patch = {}) => ({ tabId, windowId: 1, url, title: 'Hapi', workspaceId: 'ws',
  parentTabId: null, manualTag: null, autoTag: null, active: false, audible: false, ...patch });
function sampleState() {
  const state = api.createInitialState();
  state.tabs[1] = sample();
  return state;
}

test('exact hostname unifies business routes, parameters, protocol, port; subdomains stay separate', () => {
  for (const value of [url, `http://${host}:8003/another?x=1#/other`, `https://HUB.IHAPILIVE.COM./`]) {
    assert.equal(api.getTagHost(value), host);
  }
  assert.notEqual(api.getTagHost('https://admin.ihapilive.com'), host);
  for (const value of ['', 'not-a-url', 'chrome://newtab/', 'file:///tmp/page']) assert.equal(api.getTagHost(value), null);
  for (const value of ['example.com/path', 'example.com?x=1', 'example.com#route', 'EXAMPLE.com', '__proto__']) {
    assert.equal(api.isTagHost(value), false);
  }
});

const legacy = { enabled: true, hosts: {
  [host]: { tag: { label: ' Hapi生产客户端 ', tone: 'medium' }, visits: [now], lastVisitedAt: now, snoozedUntil: now + day },
  'ignored.test': { ignored: true, visits: [], lastVisitedAt: 0 },
  'visited.test': { visits: [now], lastVisitedAt: now },
} };

test('legacy hosts migrate once, before existing rules, with a retryable backup and no credentials', async () => {
  const old = api.createDefaultSettings();
  old.deepseekApiKey = 'private';
  const store = { [api.STORAGE_KEY]: { settings: old, tabs: { 1: sample(1, { domainTag: legacy.hosts[host].tag }) }, domainTagging: legacy } };
  let fail = true;
  context.chrome = { storage: { local: {
    get: async () => plain(store),
    set: async data => { if (fail) throw Error('quota'); Object.assign(store, plain(data)); },
  } } };
  const state = await api.loadAppState();
  const [first, ...rest] = state.settings.tagRules;
  assert.equal(first.matchMode, 'host');
  assert.equal(first.name, 'Hapi生产客户端');
  assert.equal(first.urlPattern, host);
  assert.equal(first.tone, 'medium');
  assert.equal(first.protectFromCleanup, true);
  assert.equal(state.tabs[1].autoTag.ruleId, first.id);
  assert.equal(state.tabs[1].domainTag, undefined);
  assert.deepEqual(plain(rest), plain(old.tagRules));
  assert.deepEqual(plain(state.settings.smartGroupRules), plain(old.smartGroupRules));
  await assert.rejects(api.saveAppState(state), /quota/);
  assert.deepEqual(store[api.STORAGE_KEY].domainTagging, legacy);
  fail = false;
  await api.saveAppState(state);
  assert.equal(store[api.STORAGE_KEY].domainTagging, undefined);
  assert.deepEqual(store.tabspace_tags_before_domain_merge.domainTagging.hosts[host],
    { tag: { label: 'Hapi生产客户端', tone: 'medium' } });
  assert.ok(!JSON.stringify(store.tabspace_tags_before_domain_merge).includes('private'));
  const reopened = await api.loadAppState();
  assert.deepEqual(plain(reopened.settings.tagRules), plain(state.settings.tagRules));
  reopened.settings.tagRules.shift();
  await api.saveAppState(reopened);
  assert.deepEqual(plain((await api.loadAppState()).settings.tagRules), plain(old.tagRules));
  delete context.chrome;
});

test('host, content and URL rules share priority; only the winner protects from cleanup', () => {
  const settings = api.mergeDomainRules(api.createDefaultSettings(), legacy);
  const whole = settings.tagRules[0];
  const precise = { id: 'specific', name: '客服', urlPattern: 'aiChat', enabled: true, tone: 'soft' };
  const tab = sample(1, { lastAccessed: now - 30 * day });
  for (const address of [url, 'http://' + host.toUpperCase() + '.:8003/home?a=1#x'])
    assert.equal(api.evaluateTagRules(address, '', [whole]).ruleId, whole.id);
  for (const address of ['https://sub.' + host, 'https://' + host + '.test/', 'https://other.test/?next=' + url, 'file://' + host + '/'])
    assert.equal(api.evaluateTagRules(address, '', [whole]), null);
  function protectedCount(...rules) {
    settings.tagRules = rules;
    tab.autoTag = api.evaluateTagRules(tab.url, tab.title, rules);
    return api.planWorkspaceCleanup('ws', [tab], settings, now).protectedCount;
  }
  assert.equal(protectedCount(whole, precise), 1);
  assert.equal(api.getEffectiveTag(tab).label, whole.name);
  assert.equal(protectedCount(precise, whole), 0);
  assert.equal(api.getEffectiveTag(tab).label, precise.name);
  assert.equal(protectedCount({ ...whole, enabled: false }, precise), 0);
  assert.equal(protectedCount({ ...precise, protectFromCleanup: true }, whole), 1);
  const content = { ...precise, domTextPattern: '客服' };
  assert.equal(api.evaluateTagRules(url, '', [content, whole], new Set([content.id])).ruleId, content.id);
  assert.equal(api.evaluateTagRules(url, '', [whole, content], new Set([content.id])).ruleId, whole.id);
  tab.manualTag = { label: '单页', tone: 'deep' };
  assert.equal(protectedCount(precise), 1);
  assert.equal(api.getEffectiveTag(tab).label, '单页');
});

const background = await readFile(new URL('../src/background/index.ts', import.meta.url), 'utf8');
const bundled = await build({
  stdin: { contents: background + `\nglobalThis.harness = { get state() { return state; },
    initial: createInitialState, message: handleMessage, refresh: tabFromChrome,
    setState(next) { state = next; initPromise = Promise.resolve(); trackedWindowIds.add(1); } };`,
    resolveDir: fileURLToPath(new URL('../src/background/', import.meta.url)), loader: 'ts' },
  bundle: true, write: false, format: 'iife', platform: 'node',
});

test('background keeps saved labels and backup support without subscribing to visit tracking', async () => {
  let visitListeners = 0;
  const saved = {};
  const inert = new Proxy({}, { get: (_, key) => String(key).startsWith('on') ? { addListener() {} } : async () => undefined });
  const chrome = {
    runtime: inert, windows: inert, alarms: inert, notifications: inert, sidePanel: inert, tabGroups: inert,
    webNavigation: { onCommitted: { addListener() { visitListeners++; } } },
    tabs: inert,
    storage: { local: { get: async () => plain(saved), set: async data => Object.assign(saved, plain(data)) }, session: { set: async () => {} } },
  };
  const ctx = vm.createContext({ chrome, console, URL, setTimeout: () => 1, clearTimeout() {} });
  vm.runInContext(bundled.outputFiles[0].text, ctx);
  assert.equal(visitListeners, 0);
  const h = ctx.harness;
  const state = h.initial(); state.tabs[1] = sample(); h.setState(state);
  await h.message({ type: 'IMPORT_STATE', payload: { domainTagging: legacy } });
  assert.equal(h.refresh({ id: 5, windowId: 1, index: 1, url }).autoTag.label, 'Hapi生产客户端');
  const exported = await h.message({ type: 'EXPORT_STATE' });
  assert.equal(exported.data.domainTagging, undefined);
  assert.equal(exported.data.settings.tagRules[0].urlPattern, host);
  assert.equal(saved[api.STORAGE_KEY].settings.tagRules[0].name, 'Hapi生产客户端');
  const originalId = h.state.settings.tagRules[0].id;
  await h.message({ type: 'IMPORT_STATE', payload: { domainTagging: { hosts: {
    [host]: { tag: { label: '导入的标签', tone: 'soft' } },
  } } } });
  assert.equal(h.state.settings.tagRules.filter(r => r.matchMode === 'host').length, 1);
  assert.equal(h.state.tabs[1].autoTag.label, '导入的标签');
  assert.equal(h.state.tabs[1].autoTag.ruleId, originalId);
  await h.message({ type: 'UPDATE_SETTINGS', settings: { ...h.state.settings, tagRules: h.state.settings.tagRules.slice(1) } });
  assert.equal(h.state.tabs[1].autoTag, null);
});
