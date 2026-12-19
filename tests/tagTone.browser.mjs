import { createServer } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-tone-'));
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  const title = req.url === '/items/list' ? 'TwigDesk sample · 开源项目周刊 · ' + '超长网页标题 LongTitle'.repeat(75) : 'TwigDesk sample';
  res.end('<title>' + title + '</title><main>' + (req.url === '/items/1' ? '缺陷详情' : '列表') + '</main>');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
let browser, page;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, [
    '--host-resolver-rules=MAP *.example.test 127.0.0.1, MAP api.deepseek.com ~NOTFOUND',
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
  const set = (selector, value, scope = '.tg-settings') =>
    page.run(
      (selector, value) => {
        const el = document.querySelector(selector);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      },
      scope + ' ' + selector,
      value,
    );
  await size(1180, 860);
  await until(() => exists('.tg-row'), 'tag list');
  await checkArt('sort');
  // First install can open the welcome tab after the settings target is created.
  await page.cdp('Page.bringToFront');
  await screenshot('settings');

  const groupClick = (selector) => clickElement(page, '#smart-groups ' + selector);
  const groupSet = (selector, value) => set(selector, value, '#smart-groups dialog');
  const groups = async () => (await state()).settings.smartGroupRules;
  const original = await groups();
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await clickElement(page, '#opt-panel-settings .opt-nav-item:nth-child(4)');
  await groupClick('.opt-toolbar .btn-secondary');
  assert.ok(await exists('#smart-groups dialog:modal .tg-form label:first-child input:focus'));
  await groupSet('label input', '临时草稿');
  assert.ok(await exists('#smart-groups .tg-primary:disabled'));
  await groupClick('.sg-tag-chip');
  await groupClick('.tg-secondary');
  assert.deepEqual(await groups(), original);
  assert.equal(await page.run(() => document.querySelectorAll('.sg-card-row').length), original.length);

  await groupClick('.opt-toolbar .btn-secondary');
  await groupSet('label input', '  项目资料  ');
  await groupSet('label:nth-child(2) input', 'docs.test， wiki.test, docs.test, ');
  assert.ok(await exists('#smart-groups .tg-primary:enabled'));
  await groupSet('.sg-picker-search input', 'figma');
  await groupClick('.sg-tag-chip');
  await groupClick('.rule-search-clear');
  assert.ok(await exists('.sg-tag-chip[aria-pressed=true]'));
  await screenshot('group-create');
  await groupClick('.tg-primary');
  await until(async () => (await groups()).length === original.length + 1, 'create group');
  const created = (await groups()).at(-1);
  assert.equal(created.name, '项目资料');
  assert.deepEqual(created.domainKeywords, ['docs.test', 'wiki.test']);
  assert.deepEqual(created.tagRuleIds, ['rule-figma']);

  await groupClick('.sg-card-row:last-child .rule-edit-toggle');
  await groupSet('label input', '不保存');
  await groupClick('.sg-tag-chip[aria-pressed=true]');
  for (const type of ['keyDown', 'keyUp']) {
    await page.cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  }
  await until(async () => !(await exists('#smart-groups dialog')), 'dismiss group editor');
  assert.deepEqual((await groups()).at(-1), created);
  await groupClick('.sg-card-row:last-child .sg-row-title-wrap');
  await groupSet('label input', '关闭时丢弃');
  await groupClick('.tg-close');
  assert.deepEqual((await groups()).at(-1), created);
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await groupClick('.sg-card-row:last-child .rule-edit-toggle');
  await size(390, 600);
  await screenshot('group-edit-narrow');
  assert.ok(await page.run(() => {
    const dialog = document.querySelector('#smart-groups dialog');
    const footer = dialog.querySelector('.tg-footer').getBoundingClientRect();
    return dialog.scrollWidth <= dialog.clientWidth && footer.bottom <= innerHeight;
  }));
  await groupSet('label:nth-child(2) input', '');
  await groupClick('.tg-primary');
  await until(async () => (await groups()).at(-1).domainKeywords.length === 0, 'save group');
  assert.deepEqual((await groups()).at(-1), { ...created, domainKeywords: [] });
  await size(1180, 860);
  await page.cdp('Emulation.setEmulatedMedia', { features: [] });
  await page.cdp('Page.reload');
  await until(() => exists('#smart-groups .sg-card-row:last-child .tag-pill'), 'reload group');
  await clickElement(page, '#opt-panel-settings .opt-nav-item:nth-child(4)');
  assert.equal(
    await page.run(() => document.querySelector('.sg-card-row:last-child .sg-row-name').textContent),
    '项目资料',
  );
  await groupClick('.sg-card-row:last-child .btn-danger-icon');
  await until(async () => (await groups()).length === original.length, 'remove group');
  assert.deepEqual(await groups(), original);
  await clickElement(page, '#opt-panel-settings .opt-nav-item:nth-child(3)');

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
  await click('.tg-tools .tg-secondary');
  const nameField = '.tg-form input[placeholder="例如，设计稿"]';
  await set(nameField, '待配置草稿');
  await click('.tg-footer .tg-link');
  await click('.ai-key-configure');
  await until(() => page.run(() => document.activeElement.id === 'deepseek-key'), 'manual rule to key field');
  await page.run(() => { location.hash = 'auto-tags'; });
  await until(() => exists(nameField), 'return to rule draft');
  assert.equal(await page.run(s => document.querySelector(s).value, nameField), '待配置草稿');
  await click('.tg-footer .tg-link');
  await click('.ai-key-local');
  assert.equal(await page.run(() => document.querySelector('.tg-intro h2').textContent), '根据网址生成规则');
  await click('.tg-close');
  const createLocal = async () => {
    await click('.tg-tools .tg-primary');
    await click('.ai-key-dialog[open] .ai-key-local');
  };
  await click('.tg-tools .tg-primary');
  await click('.ai-key-dialog[open] .ai-key-actions button:first-child');
  assert.ok(!await exists('.tag-modal'));
  await createLocal();
  await checkArt('look');
  await screenshot('create');
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  const weekly = 'https://www.ruanyifeng.com/blog/2026/12/weekly-issue-424.html';
  await set('[aria-label="示例网址"]', weekly);
  await click('.tg-generate');
  await until(() => exists('.tg-suggestions'), 'weekly scopes');
  const scopes = () => page.run(() => document.querySelector('.tg-suggestions').innerText);
  assert.match(await scopes(), /第 425 期/);
  assert.doesNotMatch(await scopes(), /路径段|表达式|本地建议|推荐|完整网址/);
  assert.ok(!await exists('.tg-suggestions .tg-address'));
  await screenshot('weekly');
  await click('.tg-exact summary');
  await click('.tg-exact button');
  assert.ok(await exists('.tg-exact [aria-pressed=true]'));
  assert.equal(await page.run(url => new RegExp(document.querySelector('.tg-form textarea').value).test(url + '?share=1'), weekly), false);
  await click('.tg-suggestions > .tg-scope:nth-child(2) [aria-pressed]');
  assert.equal(await page.run(url => new RegExp(document.querySelector('.tg-form textarea').value).test(url + '?share=1'), weekly), true);
  await click('.tg-form summary');
  assert.ok(await exists('.tg-form details[open] .tg-address'));
  await click('.tg-close');
  for (const [name, input] of [
    ['products', 'https://shop.example.test/shops/42/products/123'],
    ['search', 'https://search.example.test/search?q=private123'],
    ['app', 'https://example.test/admin/#/orders/123'],
  ]) {
    await createLocal();
    await set('[aria-label="示例网址"]', input);
    await click('.tg-generate');
    await until(() => exists('.tg-suggestions'), name);
    assert.doesNotMatch(await scopes(), /private123|路径段|查询参数/);
    assert.match(await scopes(), { products: /店铺 42/, search: /关键词/, app: /订单详情页/ }[name]);
    await screenshot(name);
    await click('.tg-close');
  }
  await createLocal();
  const exampleWidths = () => page.run(async () => {
    const list = document.querySelector('.tg-inputs .tg-samples');
    await Promise.all(list.getAnimations({ subtree: true }).map(animation => animation.finished));
    return [list.clientWidth, list.querySelector('div').offsetWidth, list.scrollHeight > list.clientHeight];
  });
  await set('[aria-label="示例网址"]', Array.from({ length: 12 }, (_, i) => 'https://example.test/' + i).join('\n'));
  await until(() => exists('.tg-samples > div:nth-child(12)'), 'long example list');
  const [listWidth, rowWidth, scrollable] = await exampleWidths();
  assert.equal(scrollable, true);
  await set(
    '[aria-label="示例网址"]',
    'https://github.com/vuejs/core/issues/123\nhttps://github.com/facebook/react/issues/456',
  );
  await until(() => exists('.tg-samples > div:nth-child(2):last-child'), 'short example list');
  assert.deepEqual(await exampleWidths(), [listWidth, rowWidth, false], 'example controls must stay aligned when the scrollbar disappears');
  await click('.tg-inputs .tg-between button:last-child');
  await set('[aria-label="排除网址"]', 'https://github.com/vuejs/core/issues');
  await click('.tg-generate');
  await until(() => exists('.tg-suggestions'), 'local options');
  assert.doesNotMatch(await page.run(() => document.querySelector('.tag-modal').innerText), /DeepSeek/);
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
  const send = msg => page.run(m => chrome.runtime.sendMessage(m), msg);
  const { workspace: reference } = await send({ type: 'CREATE_WORKSPACE', name: '参考资料', color: 'green' });
  await send({ type: 'MOVE_TAB', tabId: manualId, targetWorkspaceId: reference.id, targetParentTabId: null });
  await createLocal();
  const openPicker = () => click('.tg-inputs .tg-between button:first-child');
  const ungrouped = '.tg-picker-list button:first-child';
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await openPicker();
  await until(() => exists('.tg-picker-list button[data-ws-color=green]'), 'picker workspaces');
  assert.ok(!await exists('.tg-picker-list label'));
  await screenshot('picker-workspaces');
  await set('.tg-picker input', '参考');
  await click('.tg-picker-list button');
  assert.deepEqual(await page.run(() => Array.from(document.querySelectorAll('.tg-picker-list small'), el => el.textContent)), [origin + '/items/2']);
  await click('.tg-picker input[type=checkbox]');
  await click('.tg-picker header button');
  assert.ok(await exists('.tg-picker-list button[data-ws-color=green] .tg-picked'));
  await click(ungrouped);
  await set('.tg-picker input', 'items/1');
  await click('.tg-picker input[type=checkbox]');
  await set('.tg-picker input', '');
  assert.match(await page.run(() => document.querySelector('.tg-picker footer').textContent), /共选 2 个网址/);
  await screenshot('picker-pages');
  await size(390, 660);
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await screenshot('picker-narrow-dark');
  assert.ok(await page.run(() => {
    const list = document.querySelector('.tg-picker-list');
    const picker = list.closest('dialog');
    return picker.scrollWidth <= picker.clientWidth && picker.querySelectorAll('.tg-picker > input').length === 1 &&
      list.scrollWidth <= list.clientWidth && list.querySelectorAll('label').length === 2 &&
      [...list.querySelectorAll('label')].every(el => el.offsetHeight < 80);
  }));
  await size(1180, 860);
  await screenshot('picker-dark');
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await click('.tg-collapse');
  assert.equal(await page.run(() => document.querySelector('[aria-label="示例网址"]').value), '');
  await openPicker();
  await click(ungrouped);
  assert.ok(await exists('.tg-picker input:checked'));
  await click('.tg-picker footer .tg-link');
  assert.ok(await exists('.tg-picker .tg-primary:disabled'));
  await set('.tg-picker input', 'items/1');
  await click('.tg-picker input[type=checkbox]');
  await click('.tg-picker .tg-primary');
  assert.equal(await page.run(() => document.querySelector('[aria-label="示例网址"]').value), origin + '/items/1');
  await openPicker();
  await set('.tg-picker input', '不存在的分组');
  assert.ok(await exists('.tg-picker-list p'));
  for (const type of ['keyDown', 'keyUp'])
    await page.cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until(() => exists('.tg-inputs .tg-link:focus'), 'Escape returns focus to picker trigger');
  assert.equal(await page.run(() => document.querySelector('[aria-label="示例网址"]').value), origin + '/items/1');
  await send({ type: 'MOVE_TAB', tabId: manualId, targetWorkspaceId: null, targetParentTabId: null });
  await click('.tg-generate');
  await until(() => exists('.tg-match-count'), 'scope preview');
  assert.ok(!await exists('.tg-preview'), 'suggestions use only the inline preview');
  const checkCenters = async () => {
    const offsets = await page.run(() => {
      const mid = (element) => {
        const rect = element.getBoundingClientRect();
        return rect.top + rect.height / 2;
      };
      return [...document.querySelectorAll('.tg-scope-row')].filter(row => row.offsetHeight).map(row =>
        ['.tg-radio', '.tg-match-count', '.tg-radio svg'].map(selector => {
          const el = row.querySelector(selector);
          return el ? Math.abs(mid(el) - mid(row)) : 0;
        }));
    });
    assert.ok(offsets.length > 1 && offsets.flat().every(n => n <= 0.5), JSON.stringify(offsets));
  };
  const scopeCount = n => '.tg-suggestions > .tg-scope:nth-child(' + n + ') .tg-match-count';
  const listed = () => page.run(() => [...document.querySelectorAll('.tg-match')].map(el => el.innerText));
  await screenshot('counts');
  await checkCenters();
  await click(scopeCount(1));
  await until(() => exists('.tg-matches'), 'inline matching pages');
  const matches = await listed();
  assert.equal(matches.length, 2);
  assert.ok(matches.some(t => t.includes('/items/1') && t.includes('预计生效')));
  assert.ok(matches.some(t => t.includes('/items/2') && t.includes('保留手动标签')));
  await screenshot('matches');
  await click(scopeCount(2));
  assert.equal((await listed()).length, 1);
  assert.ok((await listed())[0].includes('/items/1'));
  assert.ok(await exists('.tg-suggestions > .tg-scope:first-child [aria-pressed=true]'));
  await click(scopeCount(3));
  assert.equal((await listed()).length, 3);
  await size(390, 660);
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await checkCenters();
  await screenshot('matches-narrow');
  assert.ok(await page.run(() => [...document.querySelectorAll('dialog, .tg-matches, .tg-scope-row')]
    .every(el => el.scrollWidth <= el.clientWidth)));
  await click(scopeCount(3));
  assert.equal((await listed()).length, 0);
  await size(1180, 860);
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await click('.tg-form summary');
  const suggestedPattern = await page.run(() => document.querySelector('.tg-form textarea').value);
  await set('.tg-form textarea', suggestedPattern + '(?:)');
  await until(() => exists('.tg-preview'), 'custom pattern preview');
  await click('.tg-preview summary');
  assert.match(
    await page.run(() => document.querySelector('.tg-preview').innerText),
    /匹配 2 个网页 · 1 个预计生效/,
  );
  await click('.tg-suggestions .tg-scope:first-child [aria-pressed]');
  assert.ok(!await exists('.tg-preview'), 'returning to a suggestion removes the custom preview');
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
  assert.ok(await exists('.tg-maintain button:only-child'));
  await until(async () => (await state()).settings.tagRules.length === 6, 'undo custom rule deletion');
  const beforeRestore = (await state()).settings.tagRules;
  await click('[aria-label="ones-缺陷更多操作"]');
  await click('.tg-menu .tg-danger');
  await click('.tg-maintain button');
  assert.ok(await exists('.tg-restore-choice:first-of-type input:checked'));
  await screenshot('restore-missing');
  await click('.tg-restore-choice:last-of-type input');
  assert.ok(await exists('.tg-footer .tg-danger'));
  await click('.tg-restore-choice:first-of-type input');
  await click('.tg-footer .tg-primary');
  await until(async () => (await state()).settings.tagRules[1].id === 'rule-ones-bug', 'add missing preset');
  assert.deepEqual((await state()).settings.tagRules, beforeRestore);
  await click('.tg-maintain button');
  assert.match(await page.run(() => document.querySelector('.tag-modal').innerText), /5 条默认规则已齐全/);
  await screenshot('restore-defaults');
  await click('.tg-footer .tg-secondary:not(.tg-danger)');
  assert.equal((await state()).settings.tagRules[0].name, '本地项目');
  // Simulate a local storage failure only for the backup in this isolated options tab.
  await page.run(() => {
    const set = chrome.storage.local.set;
    chrome.storage.local.set = function (items, ...args) {
      if (!items.tabspace_tags_before_reset) return set.call(this, items, ...args);
      chrome.storage.local.set = set;
      return Promise.reject(new Error('Simulated backup failure'));
    };
  });
  await click('.tg-maintain button');
  await click('.tag-modal .tg-danger');
  await until(() => page.run(() => document.querySelector('.tg-settings').innerText.includes('备份失败，已保留原规则')),
    'backup failure notice');
  assert.deepEqual((await state()).settings.tagRules, beforeRestore);
  await click('.tg-maintain button');
  await click('.tag-modal .tg-danger');
  await until(async () => (await state()).settings.tagRules.length === 5, 'reset');
  const backup = await page.run(
    async () => (await chrome.storage.local.get('tabspace_tags_before_reset')).tabspace_tags_before_reset,
  );
  assert.equal(backup.tagRules[0].name, '本地项目');
  assert.ok(!('deepseekApiKey' in backup));
  assert.ok(!(await exists('.tg-tabs')));
  await click('.tg-tools .tg-secondary');
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await set('.tg-form label input', '说明书');
  await click('.tg-range button:first-child');
  await set('#tg-host-input', 'https://docs.example.test/hello');
  await click('.tg-protection [role=switch]');
  await screenshot('domain-create');
  await size(390, 660);
  await screenshot('domain-narrow');
  assert.ok(await page.run(() => {
    const dlg = document.querySelector('dialog');
    return dlg.scrollWidth <= dlg.clientWidth && dlg.querySelector('footer').getBoundingClientRect().bottom <= innerHeight;
  }));
  await size(1180, 860);
  await click('.tg-footer .tg-primary');
  const newest = async () => (await state()).settings.tagRules.at(-1);
  await until(async () => (await newest()).matchMode === 'host', 'saved host');
  assert.equal((await newest()).urlPattern, 'docs.example.test');
  assert.equal((await newest()).protectFromCleanup, true);
  await set('.tg-search input', 'docs.example');
  assert.ok(await exists('.tg-row:only-child .tg-shield'));
  await set('.tg-search input', '');
  await screenshot('domain');
  await click('.tg-tools .tg-secondary');
  await set('.tg-form label input', '本地整站');
  await click('.tg-range button:first-child');
  await click('.tg-host .tg-link');
  await click(ungrouped);
  await set('.tg-picker input', 'items/1');
  await click('.tg-picker input[type=radio]');
  await click('.tg-protection [role=switch]');
  await click('.tg-footer .tg-primary');
  await until(async () => (await pages()).every(t => (t.manualTag || t.autoTag)?.label ===
    (t.tabId === manualId ? '手动' : '本地整站')), 'exact host and manual priority');
  await click('[title="编辑 本地整站"] + .tg-count');
  const liveRows = () => page.run(() => Array.from(document.querySelectorAll('.tg-live-list article'), el => ({
    url: el.querySelector('code').textContent,
    workspace: el.querySelector('.tg-workspace').textContent,
  })));
  assert.deepEqual((await liveRows()).map(r => r.url).sort(), [origin + '/items/1', origin + '/items/list']);
  const sampleUrl = origin + '/items/3#project/' + 'long-path-'.repeat(14);
  const sampleId = await page.run(async url => (await chrome.tabs.create({ url, active: false })).id, sampleUrl);
  await until(async () => (await liveRows()).length === 3, 'live count after opening a tab');
  const { workspace } = await send({ type: 'CREATE_WORKSPACE', name: '项目资料', color: 'green' });
  await send({ type: 'MOVE_TAB', tabId: sampleId, targetWorkspaceId: workspace.id, targetParentTabId: null });
  const sampleWorkspace = async () => (await liveRows()).find(r => r.url === sampleUrl)?.workspace;
  await until(async () => await sampleWorkspace() === '工作区 · 项目资料', 'workspace after a live move');
  assert.equal((await liveRows()).filter(r => r.workspace === '工作区 · 未分组').length, 2);
  assert.match(await page.run(() => document.querySelector('.tg-live-header h2').textContent), /当前生效的网页（3）/);
  await screenshot('live-pages');
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await screenshot('live-pages-dark');
  const longName = '前端项目与设计资料'.repeat(4);
  await send({ type: 'UPDATE_WORKSPACE', workspaceId: workspace.id, patch: { name: longName } });
  await until(async () => await sampleWorkspace() === '工作区 · ' + longName, 'live rename');
  await size(390, 660);
  await screenshot('live-pages-narrow');
  assert.ok(await page.run(() => {
    const list = document.querySelector('.tg-live-list');
    return list.scrollWidth <= list.clientWidth;
  }));
  await size(1180, 860);
  await page.run(id => chrome.tabs.remove(id), sampleId);
  await until(async () => (await liveRows()).length === 2, 'live count after closing a tab');
  await click('.tg-close');
  await send({ type: 'DELETE_WORKSPACE', workspaceId: workspace.id });
  const protectedIds = async () => page.run(async () => {
    const { plan } = await chrome.runtime.sendMessage({ type: 'PREVIEW_WORKSPACE_CLEANUP',
      workspaceId: null, windowId: (await chrome.windows.getCurrent()).id });
    return plan.protectedTabs.filter(t => t.reasons.includes('tagged')).map(t => t.tabId);
  });
  assert.ok((await pages()).every(t => t.autoTag || t.manualTag));
  assert.equal((await protectedIds()).length, 3);
  await click('.tg-tools .tg-secondary');
  await set('.tg-form label input', '详情');
  await set('.tg-form > label:nth-of-type(2) input', origin + '/items/1');
  assert.ok(await exists('.tg-rank input:checked'));
  await click('.tg-footer .tg-primary');
  await until(async () => (await pages()).some(t => t.autoTag?.label === '详情'), 'specific URL first');
  assert.equal((await protectedIds()).length, 2);
  await click('[aria-label="本地整站更多操作"]');
  await click('.tg-menu button:nth-child(5)');
  await until(async () => !(await pages()).some(t => t.autoTag?.label === '详情'), 'host moved above URL');
  assert.equal((await protectedIds()).length, 3);
  await click('[title="编辑 本地整站"]');
  await click('.tg-protection [role=switch]');
  await click('.tg-footer .tg-primary');
  await until(async () => (await protectedIds()).length === 1, 'only manual remains protected');
  await click('.tg-tools .tg-secondary');
  await set('.tg-form label input', '正文识别');
  await set('.tg-form > label:nth-of-type(2) input', 'unrelated.test');
  await click('.tg-range button:nth-child(3)');
  await set('.tg-form > label:nth-of-type(2) input', 'TwigDesk sample');
  await click('.tg-footer .tg-primary');
  await until(async () => (await pages()).filter(t => t.autoTag?.label === '正文识别').length === 2, 'title only');
  await click('[title="编辑 正文识别"]');
  await click('.tg-range button:nth-child(4)');
  await set('.tg-form > label:nth-of-type(2) input', '缺陷详情');
  await click('.tg-footer .tg-primary');
  const isDetail = async () => (await pages()).filter(t => !t.manualTag).every(t =>
    t.autoTag?.label === (t.url.endsWith('/1') ? '正文识别' : '本地整站'));
  await until(isDetail, 'page body match with host fallback');
  const contentRule = (await state()).settings.tagRules.find(r => r.name === '正文识别');
  assert.equal(contentRule.titlePattern, undefined);
  assert.equal(contentRule.urlPattern, '');
  await click('[title="编辑 正文识别"]');
  await click('.tg-range button:last-child');
  await set('.tg-form > label:nth-of-type(2) input', origin + '/items');
  await set('.tg-form > label:nth-of-type(3) input', 'TwigDesk sample');
  await click('.tg-protection [role=switch]');
  await click('.tg-footer .tg-primary');
  await until(async () => await isDetail() && (await protectedIds()).length === 2, 'combined rule and protection');
  await click('[aria-label="排序 正文识别"]');
  const arrow = async (key, code) => {
    for (const type of ['keyDown', 'keyUp'])
      await page.cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
  };
  await arrow('ArrowDown', 40);
  await until(async () => (await pages()).every(t => t.manualTag || t.autoTag?.label === '本地整站'), 'host first');
  await click('[aria-label="排序 正文识别"]');
  await arrow('ArrowUp', 38);
  await until(isDetail, 'content above host again');
  await screenshot('combined');
  const [from, to] = await page.run(() => {
    const grip = document.querySelector('[aria-label="排序 本地整站"]').getBoundingClientRect();
    const row = document.querySelector('[title="编辑 正文识别"]').closest('.tg-row').getBoundingClientRect();
    return [{ x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, { x: grip.x + 40, y: row.top + 10 }];
  });
  const mouse = (type, point, buttons) => page.cdp('Input.dispatchMouseEvent', {
    type, ...point, buttons, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', clickCount: 1,
  });
  await mouse('mouseMoved', from, 0);
  await mouse('mousePressed', from, 1);
  await mouse('mouseMoved', { x: from.x + 12, y: from.y }, 1);
  await mouse('mouseMoved', to, 1);
  await mouse('mouseMoved', { ...to, y: to.y + 2 }, 1);
  await until(() => exists('.tg-row.drop-before'), 'host drag insertion');
  await mouse('mouseReleased', to, 0);
  await until(async () => (await state()).settings.tagRules[0].name === '本地整站', 'drag host over content');
  await until(async () => (await protectedIds()).length === 1, 'drag updated protection');
  await click('.tg-toast button');
  await until(isDetail, 'undo host drag');
  for (const name of ['正文识别', '本地整站', '详情']) {
    await click('[aria-label="' + name + '更多操作"]');
    await click('.tg-menu .tg-danger');
    await until(async () => !(await state()).settings.tagRules.some(r => r.name === name), 'removed ' + name);
  }
  await page.run(async () => {
    const { state } = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    await chrome.runtime.sendMessage({
      type: 'UPDATE_SETTINGS',
      settings: { ...state.settings, deepseekApiKey: '', theme: 'dark' },
    });
  });
  await page.cdp('Page.reload');
  await until(() => exists('#auto-tags .tg-row'), 'reload');
  assert.equal((await newest()).urlPattern, 'docs.example.test');
  await page.run(() => {
    window.fetch = async (url, opts) => {
      window.requestCount = (window.requestCount || 0) + 1;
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
  const worker = await browser.attach((await browser.targets()).find(t => t.url === browser.worker.url).targetId);
  await worker.run(() => {
    globalThis.fetch = async url => url.endsWith('/models') ? Response.json({}) : Response.error();
  });
  const rulesBefore = (await state()).settings.tagRules;
  await createLocal();
  const example = 'https://github.com/vuejs/core/issues/12?token=private123';
  await set('[aria-label="示例网址"]', example);
  await click('.tg-inputs [aria-expanded]');
  await set('[aria-label="补充要求"]', '仅匹配议题详情');
  await click('.tg-inputs a');
  await until(() => exists('.ai-setup-return'), 'tag rule return notice');
  await set('#deepseek-key', 'mock-only', '#ai-organize');
  await clickElement(page, '.ai-key-controls .btn-secondary');
  await until(() => exists('.tg-suggestions'), 'resume suggestion generation');
  assert.equal(await page.run(() => location.hash), '#auto-tags');
  assert.equal(await page.run(() => window.requestCount), 1);
  assert.ok(await page.run(() => window.requestBody.includes('仅匹配议题详情')));
  assert.deepEqual((await state()).settings.tagRules, rulesBefore);
  console.log('PASS verified key restores rule draft and generates exactly once without saving');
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
  assert.ok(await exists('.tg-preview'), 'manual editor still has a preview');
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
    'Verified live workspace labels, restore choices and backup guard, group dialog creation, cancellation and saving, tone editing and isolation, local generation, conflict order, undo, domain creation, mocked AI, dark and narrow layouts',
  );
} catch (e) {
  console.error(await page?.run(() => document.querySelector('#opt-panel-settings .opt-cat-panel:not([hidden])')?.innerText));
  throw e;
} finally {
  server.close();
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
