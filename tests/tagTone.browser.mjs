import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-tone-'));
const server = createServer((req, res) => res.end('<title>TwigDesk sample</title>'));
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser, page;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, [
    '--host-resolver-rules=MAP *.example.test 127.0.0.1',
  ]);
  page = await browser.page('options.html#auto-tags');
  const size = (width, height) =>
    page.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const screenshot = async (name) => {
    if (!process.env.TAG_SCREENSHOTS) return;
    await mkdir(process.env.TAG_SCREENSHOTS, { recursive: true });
    await new Promise((resolve) => setTimeout(resolve, 320));
    const { data } = await page.cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(process.env.TAG_SCREENSHOTS, name + '.png'), Buffer.from(data, 'base64'));
  };
  const click = (selector) => clickElement(page, '.tg-settings ' + selector);
  const exists = (sel) => page.run((s) => !!document.querySelector(s), sel);
  const checkArt = (scene) => until(() => page.run((name) => {
    const img = document.querySelector(`.tg-art[data-scene="${name}"]`);
    return img?.naturalWidth > 0 && img.src.startsWith(chrome.runtime.getURL('')) &&
      getComputedStyle(img).filter === 'none' && img.getBoundingClientRect().width > 0;
  }, scene), 'local color illustration for ' + scene);
  const state = () => page.run(async () => (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).state);
  const set = (selector, value) =>
    page.run(
      (selector, value) => {
        const el = document.querySelector('.tg-settings ' + selector);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      },
      selector,
      value,
    );
  await size(1180, 860);
  await until(() => exists('.tg-row'), 'tag list');
  await checkArt('sort');
  await screenshot('settings');
  await click('.rule-row-card [role=switch][aria-checked=true]');
  await click('.is-disabled .tg-heading');
  await click('.tone-option-card:last-child');
  assert.equal(
    await page.run(() => document.querySelector('.tone-option-card.selected .tag-pill').dataset.tone),
    'subtle',
  );
  await click('.tg-close');
  assert.equal(await page.run(() => document.querySelector('.is-disabled .tag-pill').dataset.tone), 'deep');
  await click('.is-disabled .tg-heading');
  await click('.tone-option-card:last-child');
  await click('.tg-footer .tg-primary');
  await until(
    () => page.run(() => document.querySelector('.is-disabled .tag-pill').dataset.tone === 'subtle'),
    'disabled rule tone',
  );
  await click('.tg-toast button');
  await click('.is-disabled [role=switch]');
  await click('.tg-tools .tg-primary');
  await checkArt('look');
  await screenshot('create');
  await set(
    '[aria-label="示例网址"]',
    'https://github.com/vuejs/core/issues/123\nhttps://github.com/facebook/react/issues/456',
  );
  await click('.tg-inputs .tg-between button:last-child');
  await set('[aria-label="排除网址"]', 'https://github.com/vuejs/core/issues');
  await click('.tg-generate');
  await until(() => exists('.tg-suggestions'), 'local options');
  await screenshot('local');
  assert.ok(await exists('.tg-rank input:checked'));
  await click('.tg-footer .tg-primary');
  await until(async () => (await state()).settings.tagRules.length === 6, 'saved');
  const rules = (await state()).settings.tagRules;
  const newRule = rules.find((r) => r.id.startsWith('rule_'));
  assert.ok(rules.indexOf(newRule) < rules.findIndex((r) => r.id === 'rule-gitlab'));
  const re = new RegExp(newRule.urlPattern, 'i');
  assert.ok(
    re.test('https://github.com/vuejs/core/issues/789') && !re.test('https://github.com/vuejs/core/issues'),
  );
  await click('.tg-toast button');
  await until(async () => (await state()).settings.tagRules.length === 5, 'undo');
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const path of ['/items/1', '/items/2', '/items/list'])
    await browser.cdp('Target.createTarget', { url: origin + path, background: true });
  const pages = async () => Object.values((await state()).tabs).filter((t) => t.url.startsWith(origin));
  await until(async () => (await pages()).length === 3, 'local pages');
  const manualId = (await pages()).find((t) => t.url.endsWith('/2')).tabId;
  await page.run(
    (tabId) => chrome.runtime.sendMessage({ type: 'SET_TAB_TAG', tabId, tag: { label: '手动', tone: 'soft' } }),
    manualId,
  );
  await click('.tg-tools .tg-primary');
  await click('.tg-inputs .tg-between button:first-child');
  await set('.tg-picker input', 'items/1');
  await click('.tg-picker input[type=checkbox]');
  await click('.tg-picker .tg-secondary');
  await click('.tg-generate');
  await until(() => exists('.tg-preview'), 'new preview');
  await click('.tg-preview summary');
  assert.match(
    await page.run(() => document.querySelector('.tg-preview').innerText),
    /匹配 2 个网页 · 1 个预计生效/,
  );
  await set('.tg-form label input', '本地项目');
  await click('.tg-footer .tg-primary');
  await until(
    async () => (await pages()).find((t) => t.url.endsWith('/1')).autoTag?.label === '本地项目',
    'live auto tag',
  );
  assert.equal((await pages()).find((t) => t.url.endsWith('/2')).manualTag.label, '手动');
  assert.equal((await pages()).find((t) => t.url.endsWith('/list')).autoTag, null);
  await click('.tg-row:last-child .tg-more');
  await click('.tg-menu button:nth-child(5)');
  await until(async () => (await state()).settings.tagRules[0].name === '本地项目', 'move to top');
  await set('.tg-search input', '本地项目');
  await until(() => page.run(() => document.querySelectorAll('.tg-row').length === 1), 'search');
  await click('.tg-row .tg-more');
  await click('.tg-menu .tg-danger');
  await until(async () => (await state()).settings.tagRules.length === 5, 'delete');
  await click('.tg-toast button');
  await set('.tg-search input', '');
  await click('.tg-maintain button:last-child');
  await click('.tag-modal .tg-danger');
  await until(async () => (await state()).settings.tagRules.length === 5, 'reset');
  const backup = await page.run(
    async () => (await chrome.storage.local.get('tabspace_tags_before_reset')).tabspace_tags_before_reset,
  );
  assert.equal(backup.tagRules[0].name, '本地项目');
  assert.ok(!('deepseekApiKey' in backup));
  await click('.tg-row:first-child .tg-more');
  await click('.tg-menu .tg-danger');
  await click('.tg-maintain button:first-child');
  await until(async () => (await state()).settings.tagRules[0].id === 'rule-ones-bug', 'add missing preset');
  await click('.tg-tabs button:last-child');
  await click('.tg-tools .tg-primary');
  await set('[aria-label="域名或网址"]', 'https://docs.example.test/hello');
  await set('.domain-tag-form input', '说明书');
  await click('.domain-tag-form button[type=submit]');
  await until(() => exists('#domain-tags .tg-row'), 'saved host');
  await screenshot('domain');
  await click('.tg-tabs button:first-child');
  await page.run(async () => {
    const { state } = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    await chrome.runtime.sendMessage({
      type: 'UPDATE_SETTINGS',
      settings: { ...state.settings, deepseekApiKey: 'mock-only', theme: 'dark' },
    });
  });
  await page.cdp('Page.reload');
  await until(() => exists('#auto-tags .tg-row'), 'reload');
  await page.run(() => {
    window.fetch = async (url, opts) => {
      window.requestBody = opts.body;
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                rules: [
                  {
                    parts: ['*', '*', 'issues', '{n}'],
                    children: false,
                    name: 'Issue',
                    description: '匹配所有仓库的 Issue 详情页',
                  },
                ],
              }),
            },
          },
        ],
      });
    };
  });
  await click('.tg-tools .tg-primary');
  await set('[aria-label="示例网址"]', 'https://github.com/vuejs/core/issues/12?token=private123');
  await click('.tg-generate');
  await until(() => exists('.tg-suggestions'), 'AI options');
  await checkArt('done');
  assert.ok(await page.run(() => window.requestBody && !window.requestBody.includes('private123')));
  await screenshot('ai-dark');
  await size(390, 700);
  await screenshot('narrow');
  assert.equal(
    await page.run(
      () => document.querySelector('dialog').scrollWidth <= document.querySelector('dialog').clientWidth,
    ),
    true,
  );
  await click('.tg-close');
  await size(1180, 860);
  await screenshot('dark');
  await click('.tg-row:last-child .tg-more');
  await click('.tg-menu button:nth-child(2)');
  await set('[aria-label="示例网址"]', 'https://github.com/vuejs/core/issues/12');
  await click('.tg-generate');
  await until(() => exists('.tg-suggestions'), 'AI refinement');
  await click('.tg-suggestions .tg-link');
  await set('[aria-label="补充要求"]', '只匹配详情页');
  await click('.tg-inputs .tg-secondary');
  await until(async () => !(await exists('.tg-inputs')), 'refinement complete');
  assert.ok(await page.run(() => window.requestBody.includes('只匹配详情页')));
  const prior = (await state()).settings;
  await click('.tg-footer .tg-primary');
  await until(() => exists('.tg-tones'), 'adopt into editor');
  assert.deepEqual((await state()).settings.tagRules, prior.tagRules);
  await click('.tg-footer .tg-primary');
  await until(
    async () => (await state()).settings.tagRules.at(-1).matchMode === 'template',
    'save AI optimization',
  );
  const after = (await state()).settings;
  assert.deepEqual(after.smartGroupRules, prior.smartGroupRules);
  assert.equal(after.tagRules.at(-1).name, prior.tagRules.at(-1).name);
  assert.equal(after.tagRules.at(-1).id, prior.tagRules.at(-1).id);
  await click('.tg-tools .tg-secondary');
  await set('.tg-form label input', 'Manual');
  await set('.tg-form > label:nth-of-type(2) input', 'example.test/foo');
  await click('.tg-footer .tg-primary');
  await until(async () => (await state()).settings.tagRules.at(-1).name === 'Manual', 'manual rule');
  console.log(
    'Verified tone editing and isolation, local generation, conflict order, undo, domain creation, mocked AI, dark and narrow layouts',
  );
} catch (e) {
  console.error(await page?.run(() => document.querySelector('.tg-settings')?.innerText));
  throw e;
} finally {
  server.close();
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
