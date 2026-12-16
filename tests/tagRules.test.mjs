import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: {
    contents: "export * from './tagEngine'; export * from './storage';",
    resolveDir: fileURLToPath(new URL('../src/shared/', import.meta.url)),
    loader: 'ts',
  },
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const api = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
const defaults = api.createDefaultSettings();
const label = (url, rules = defaults.tagRules) => api.evaluateTagRules(url, '', rules)?.label ?? null;

test('exactly five default rules are enabled, with no other smart group references', () => {
  assert.deepEqual(defaults.tagRules.map(rule => rule.name),
    ['ones-缺陷', 'ones-需求', 'ONES', '设计稿', '代码']);
  assert.ok(defaults.tagRules.every(rule => rule.enabled));
  assert.equal(defaults.smartGroupEnabled, false);
  assert.deepEqual(defaults.smartGroupRules.flatMap(group => group.tagRuleIds), defaults.tagRules.map(rule => rule.id));
  for (const rule of defaults.tagRules) assert.doesNotThrow(() => new RegExp(rule.urlPattern, 'i'), rule.id);
});

test('unfinished rules do not match every page or hide lower-priority tags', () => {
  const draft = { id: 'draft', name: '新标签', tone: 'medium', enabled: true, urlPattern: '' };
  const rules = [draft, { ...draft, id: 'partial', name: '草稿', urlPattern: '  ',
    titlePattern: ' ', domSelector: '.badge', domTextPattern: ' ' }, ...defaults.tagRules];
  assert.equal(label('https://example.com/', rules), null);
  assert.equal(label('https://www.bilibili.com/video/1', rules), null);
  assert.equal(label('https://github.com/a', rules), '代码');
});

test('title-only, page-text-only and explicit match-all rules remain valid', () => {
  const rule = { id: 'custom', name: '新标签', tone: 'medium', enabled: true, urlPattern: '' };
  const url = 'https://example.com/';
  assert.equal(api.evaluateTagRules(url, '项目', [{ ...rule, titlePattern: '项目' }])?.ruleId, rule.id);
  const domRules = [{ ...rule, domTextPattern: '项目' }];
  assert.equal(label(url, domRules), null);
  assert.equal(api.evaluateTagRules(url, '', domRules, new Set([rule.id]))?.ruleId, rule.id);
  assert.equal(label(url, [{ ...rule, urlPattern: '.*' }]), '新标签');
});

test('ONES issue types take priority over the site fallback', () => {
  const url = 'https://ones.cn/project/issue/123';
  assert.equal(label(url), 'ONES');
  const candidates = api.getCandidateDomRules(url, '', defaults.tagRules);
  assert.deepEqual(candidates.map(rule => rule.id), ['rule-ones-bug', 'rule-ones-req']);
  for (const rule of candidates) {
    assert.equal(api.evaluateTagRules(url, '', defaults.tagRules, new Set([rule.id])).ruleId, rule.id);
  }
  assert.deepEqual(api.getCandidateDomRules(url + '?isHideDialog=1', '', defaults.tagRules), []);
});

test('specific pages use their site label and unrelated sites stay untagged', () => {
  for (const url of ['https://github.com/vuejs/core/pull/123', 'https://gitlab.company.test/team/repo/-/pipelines/3',
    'https://gitlab.com/team/repo/-/merge_requests/2', 'HTTPS://GITHUB.COM:443/team/repo']) {
    assert.equal(label(url), '代码', url);
  }
  assert.equal(label('https://www.figma.com/board/abc/demo'), '设计稿');
  assert.equal(label('https://www.figma.com/design/abc/demo'), '设计稿');
  assert.equal(label('https://member.bilibili.com/platform/home'), null);
  for (const url of ['https://example.com/?url=https://github.com/', 'https://github.com.evil.test/',
    'https://notgithub.com/', 'https://github.com@evil.test/', 'file:///github.com/', 'chrome://settings/',
    'https://react.dev/', 'https://dribbble.com/', 'https://chatgpt.com/', 'https://www.youtube.com/']) {
    assert.equal(label(url), null, url);
  }
});

test('unversioned installations keep the five enabled rules without adding presets', () => {
  const saved = api.createDefaultSettings();
  delete saved.tagRuleCatalogVersion;
  saved.tagRules[0].urlPattern = api.LEGACY_ONES_ISSUE_URL_PATTERN;
  saved.tagRules[0].domSelector = '';
  assert.deepEqual(api.migrateSettings(saved), defaults);
});

for (const version of [1, 2]) {
  test('v' + version + ' removes only disabled retired presets and their group references once', () => {
    const saved = api.createDefaultSettings();
    saved.tagRuleCatalogVersion = version;
    const enabled = { id: 'rule-github-pr', name: '我的 PR', tone: 'deep', enabled: true, urlPattern: '/pull/' };
    const custom = { ...enabled, id: 'rule_custom', enabled: false };
    const ones = saved.tagRules[0];
    const code = saved.tagRules.find(rule => rule.id === 'rule-gitlab');
    code.enabled = false;
    saved.tagRules = [enabled, { ...custom, id: 'rule-news' }, ones, custom, code,
      { ...custom, id: 'rule-ones-subtask' }, { ...custom, id: 'rule-tech-docs' }];
    saved.smartGroupRules = [{ id: 'g', name: '我的分组', enabled: true,
      tagRuleIds: ['rule-news', enabled.id, 'rule-ones-subtask', code.id] }];
    const snapshot = structuredClone(saved);
    const next = api.migrateSettings(saved);
    assert.deepEqual(saved, snapshot);
    assert.deepEqual(next.tagRules, [enabled, ones, custom, code]);
    assert.deepEqual(next.smartGroupRules[0].tagRuleIds, [enabled.id, code.id]);
    assert.equal(next.tagRuleCatalogVersion, 4);
    next.tagRules[0].enabled = false;
    assert.deepEqual(api.migrateSettings(next), next);
  });
}

test('v4 retires unmodified default bilibili rule and its empty smart group once, preserving customized ones', () => {
  const defaultBilibili = {
    id: 'rule-bilibili', name: '哔哩哔哩', tone: 'subtle', enabled: true,
    urlPattern: 'bilibili\\.com', domSelector: '', domTextPattern: '',
  };
  const saved = api.createDefaultSettings();
  saved.tagRuleCatalogVersion = 3;
  saved.tagRules = [...saved.tagRules, defaultBilibili];
  saved.smartGroupRules = [...saved.smartGroupRules, { id: 'sg-bilibili', name: '哔哩哔哩', enabled: true, tagRuleIds: ['rule-bilibili'] }];
  const migrated = api.migrateSettings(saved);
  assert.equal(migrated.tagRuleCatalogVersion, 4);
  assert.equal(migrated.tagRules.some(r => r.id === 'rule-bilibili'), false);
  assert.equal(migrated.smartGroupRules.some(g => g.id === 'sg-bilibili'), false);

  const customSaved = api.createDefaultSettings();
  customSaved.tagRuleCatalogVersion = 3;
  customSaved.tagRules = [...customSaved.tagRules, { ...defaultBilibili, name: 'B站视频' }];
  const customMigrated = api.migrateSettings(customSaved);
  assert.equal(customMigrated.tagRules.some(r => r.id === 'rule-bilibili' && r.name === 'B站视频'), true);
});

test('subsequent loads preserve enabling, edits, deletion, and order without duplicate presets', async () => {
  const settings = api.createDefaultSettings();
  settings.tagRules.find(rule => rule.id === 'rule-ones-general').enabled = false;
  settings.tagRules.find(rule => rule.id === 'rule-gitlab').name = '我的代码';
  settings.tagRules = settings.tagRules.filter(rule => rule.id !== 'rule-figma');
  settings.tagRules.reverse();
  let saved = { settings };
  globalThis.chrome = { storage: { local: {
    get: async () => ({ [api.STORAGE_KEY]: structuredClone(saved) }),
    set: async (data) => { saved = structuredClone(data[api.STORAGE_KEY]); },
  } } };
  try {
    for (let i = 0; i < 2; i++) {
      const state = await api.loadAppState();
      assert.deepEqual(state.settings.tagRules, settings.tagRules);
      await api.saveAppState(state);
    }
    assert.deepEqual(api.createDefaultSettings(), defaults);
  } finally { delete globalThis.chrome; }
});
