// Real extension, disposable profile, local fixtures and intercepted provider requests.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchExtension, clickElement, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-master-'));
const fixture = await dailyPages();
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, [
    '--window-size=1240,960', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--no-proxy-server', '--host-resolver-rules=MAP api.deepseek.com ~NOTFOUND',
  ]);
  const worker = await browser.attach(browser.worker.targetId);
  await worker.run(() => {
    globalThis.requests = 0;
    globalThis.fetch = async (url, init) => {
      globalThis.requests++;
      if (globalThis.hold) await new Promise((_, reject) => init.signal.addEventListener('abort', () => {
        globalThis.cancelled = true;
        reject(new DOMException('aborted', 'AbortError'));
      }));
      return Response.json({ data: [] });
    };
  });
  const options = await browser.page('options.html#settings/ai');
  const send = (type, rest = {}) => options.run(m => chrome.runtime.sendMessage(m), { type, ...rest });
  const state = async () => (await send('GET_STATE')).state;
  const requests = () => worker.run(() => globalThis.requests);
  const toggle = '#ai-master [role=switch]';
  const present = (page, selector) => until(() => page.run(sel => !!document.querySelector(sel), selector), selector);
  const click = (page, selector) => clickElement(page, selector);
  const screenshot = async name => {
    if (!process.env.TABSPACE_SNAPSHOT_DIR) return;
    await delay(220);
    const shot = await options.cdp('Page.captureScreenshot');
    await writeFile(join(process.env.TABSPACE_SNAPSHOT_DIR, name + '.png'), Buffer.from(shot.data, 'base64'));
  };
  const switchTo = async (enabled, page = options) => {
    await page.cdp('Page.bringToFront');
    await until(() => page.run(s => document.querySelector(s)?.ariaChecked, toggle).then(value => value === String(!enabled)), 'switch synchronized');
    await click(page, toggle);
    await until(async () => (await state()).settings.aiEnabled === enabled, 'persist AI switch ' + enabled);
  };
  await options.cdp('Page.bringToFront');
  await present(options, toggle);
  assert.equal((await state()).settings.aiEnabled, true);
  const second = await browser.page('options.html#ai-master');
  await present(second, toggle);
  await switchTo(false);
  await click(options, '.ai-comparison summary');
  await present(options, '.ai-comparison[open]');
  assert.equal(await options.run(() => document.querySelectorAll('.ai-comparison tbody tr').length), 7);
  for (const width of [1200, 390]) {
    await options.cdp('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    await options.run(() => document.querySelector('#ai-master').scrollIntoView({ block: 'start' }));
    await screenshot('master-' + width);
    assert.ok(await options.run(() => {
      const card = document.querySelector('#ai-master');
      if (innerWidth < 500 && [...card.querySelectorAll('th[scope=row], td')].some(el => el.clientWidth < card.clientWidth * .8)) return false;
      return card.scrollWidth <= card.clientWidth && card.getBoundingClientRect().right <= innerWidth &&
        [...card.querySelectorAll('td')].every(el => el.scrollWidth <= el.clientWidth);
    }), 'comparison fits ' + width);
  }
  await options.cdp('Emulation.clearDeviceMetricsOverride');
  await click(options, '.ai-comparison summary');
  await click(options, '#deepseek-key');
  await options.cdp('Input.insertText', { text: 'offline-fixture' });
  await until(async () => (await state()).settings.deepseekApiKey === 'offline-fixture', 'retain key while disabled');
  assert.ok(await options.run(() => document.querySelector('.ai-key-controls .btn-secondary').disabled &&
    document.querySelector('#ai-master').innerText.includes('AI 总开关已关闭')));
  await until(() => second.run(s => document.querySelector(s)?.ariaChecked === 'false' &&
    document.querySelector('#deepseek-key')?.value === 'offline-fixture', toggle), 'master and key synchronized to second window');
  await options.cdp('Page.reload');
  await present(options, toggle);
  await until(() => options.run(s => document.querySelector(s)?.ariaChecked === 'false', toggle), 'disabled after reload');
  console.log('PASS global switch, seven comparisons, desktop and narrow layouts, saved credentials');

  const ws = (await send('CREATE_WORKSPACE', { name: 'Local' })).workspace.id;
  const add = async name => {
    const { tabId } = await send('CREATE_WORKSPACE_TAB', { workspaceId: ws });
    await options.run((id, url) => chrome.tabs.update(id, { url }), tabId, fixture.url(name));
    await until(async () => (await state()).tabs[tabId]?.title === 'Daily ' + name, name);
    return tabId;
  };
  const a = await add('one'), b = await add('one');
  await add('two');
  const panel = await browser.page('sidepanel.html');
  const press = s => click(panel, s);
  const root = '#ws-card-' + ws;
  const menu = root + ' .ws-organize-menu[data-presence="open"]';
  const open = async selector => {
    await panel.cdp('Page.bringToFront');
    await press(root + ' .ws-organize');
    await present(panel, menu);
    assert.ok(!await panel.run(() => !!document.querySelector('.ws-organize-badge')));
    await press(menu + ' ' + selector);
  };
  await open('.ws-organize-row:nth-child(2) .ws-organize-action');
  await present(panel, '.ws-cleanup-dialog .local-plan-hint');
  assert.ok(await panel.run(() => document.querySelector('.local-plan-hint').innerText.includes('总开关已关闭') &&
    !document.querySelector('.local-plan-hint button, .ai-key-dialog') && !!document.querySelector('.cleanup-row.is-checked')));
  await press('.ws-cleanup-dialog .ws-dialog-btn-ghost');
  await open('.combined-entry button');
  await present(panel, '.combined-summary');
  assert.ok(await panel.run(() => !!document.querySelector('.combined-dialog .local-plan-hint') &&
    !document.querySelector('.ai-target, .ai-consent, .ai-key-dialog')));
  await press('.combined-dialog .ws-dialog-btn-ghost');
  await open('.ws-organize-row .ws-organize-action');
  await until(async () => (await state()).workspaces.find(w => w.id === ws).dividers.length, 'local grouping');
  assert.ok((await state()).tabs[a] && (await state()).tabs[b]);
  const folder = await send('CREATE_VIRTUAL_TAB', { workspaceId: ws, title: '', placement: { mode: 'wrap', tabIds: [a,b] } });
  assert.ok(folder.ok);
  await delay(300);
  await clickElement(panel, '#tab-row-' + folder.tabId, { button: 'right' });
  await until(() => panel.run(() => {
    const el = [...document.querySelectorAll('[role=menuitem]')].find(btn => btn.innerText === 'AI 自动命名');
    if (el) { el.click(); return true; }
  }), 'manual AI naming');
  await until(() => panel.run(() => document.querySelector('.combined-toast')?.innerText.includes('总开关已关闭') &&
    !document.querySelector('.ai-key-dialog')), 'disabled notice for AI-only action');
  await press('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'Daily' });
  await press('.ai-recall-trigger');
  await until(() => panel.run(() => document.querySelector('.ai-recall-notice')?.innerText.includes('总开关已关闭')), 'search notice');
  assert.equal((await state()).tabs[folder.tabId].title, '');
  console.log('PASS local organization, cleanup, combined preview, automatic and explicit virtual naming, keyword search');

  await options.cdp('Page.bringToFront');
  await options.run(() => { globalThis.modelCalls = 0; globalThis.fetch = async () => { globalThis.modelCalls++; return Response.error(); }; });
  await click(options, '#opt-tab-tags');
  await click(options, '.tg-tools .tg-primary');
  await present(options, '[aria-label="示例网址"]');
  assert.ok(!await options.run(() => !!document.querySelector('.ai-key-dialog')));
  await click(options, '[aria-label="示例网址"]');
  await options.cdp('Input.insertText', { text: 'https://example.test/items/123' });
  await click(options, '.tg-generate');
  await present(options, '.tg-suggestions');
  assert.equal(await options.run(() => globalThis.modelCalls), 0);
  await click(options, '.tg-close');
  await click(options, '#opt-tab-ai');
  for (const [type, payload] of [
    ['TEST_DEEPSEEK_CONNECTION', { apiKey: 'offline-fixture' }], ['TEST_AI_CONNECTION', { provider: 'ollama' }],
    ['AI_SEMANTIC_SEARCH', { query: 'Daily' }], ['AI_NAME_VIRTUAL_TAB', { tabId: folder.tabId }],
    ['PREVIEW_AI_CLEANUP', { workspaceId: ws }], ['PREVIEW_AI_ORGANIZE_WORKSPACE', { workspaceId: ws }],
    ['TABSPACE_AI_TITLES', { action: { kind: 'batch' } }],
  ]) {
    const result = await send(type, payload);
    assert.equal(result.ok, false, type);
    assert.match(result.error, /总开关已关闭/, type);
  }
  assert.equal(await requests(), 0);
  console.log('PASS local URL rules, backend blocks direct requests and batch titles, no model or connection calls');
  await worker.run(() => { globalThis.hold = true; });
  await switchTo(true, second);
  assert.equal((await state()).settings.deepseekApiKey, 'offline-fixture');
  const test = send('TEST_AI_CONNECTION');
  await until(async () => await requests() > 0, 'enabled connection');
  const naming = send('AI_NAME_VIRTUAL_TAB', { tabId: folder.tabId });
  await until(async () => await requests() >= 2, 'manual naming started');
  await switchTo(false);
  await until(() => worker.run(() => globalThis.cancelled), 'abort pending connection');
  assert.match((await naming).error, /总开关已关闭/);
  assert.equal((await state()).tabs[folder.tabId].title, '');
  assert.equal((await test).ok, false);
  const count = await requests();
  await delay(1600);
  assert.equal(await requests(), count, 'no delayed title requests');
  const saved = (await state()).settings;
  assert.equal(saved.deepseekApiKey, 'offline-fixture');
  assert.ok(saved.organizeUseAi && saved.cleanupUseAi && saved.aiAutoNameVirtualTab && saved.aiSemanticSearch);
  await worker.run(() => { globalThis.hold = false; });
  await switchTo(true);
  assert.ok((await send('TEST_AI_CONNECTION')).ok);
  console.log('PASS two settings tabs, cancellation of naming and connection, preserved preferences and credentials, re-enable with mocked provider');
} finally {
  await browser?.close();
  await fixture.close();
  await rm(profile, { recursive: true, force: true });
}
