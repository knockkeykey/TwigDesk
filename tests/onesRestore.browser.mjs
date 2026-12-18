// Real browser restart, isolated extension storage and a local ONES-shaped detail page.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const executable = process.argv[2] || process.env.CHROME_BIN;
const ego = executable.includes('ego lite');
const profile = await mkdtemp(join(tmpdir(), 'twigdesk-ones-'));
const fixture = await dailyPages();
const url = fixture.url('issue') + '/#/team/test/issue/TEST-1';
let browser, panel;
async function start() {
  const args = ['--restore-last-session'];
  if (ego) args.push('--startup-ego-browser-service=twigdesk-ones-' + process.pid);
  browser = await launchExtension(executable, profile, args, { headless: !ego });
  panel = await browser.page('sidepanel.html');
}
async function stop() {
  await browser.close({ shutdownTimeout: ego ? 15000 : 3000, terminateGracefully: ego });
  browser = undefined;
}
const state = () => panel.run(async () => (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).state);
const getTab = async () => Object.values((await state()).tabs).find(t => t.url === url);
const expectTag = async (id, label) => until(() => panel.run(async (id, expected) => {
  const { state } = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  const saved = (await chrome.storage.local.get('tabspace_state_v1')).tabspace_state_v1;
  return [state, saved].every(s => s?.tabs[id]?.autoTag?.label === expected);
}, id, label), 'live and stored tag ' + label);
const issuePage = async () => browser.attach((await until(async () =>
  (await browser.targets()).find(t => t.type === 'page' && t.url === url), 'issue page')).targetId);
const setType = (page, type) => page.run(type => {
  const form = document.createElement('div');
  form.className = 'base-task-detail-form';
  form.innerHTML = '<a href="?issueTypeUUID=test"></a>';
  form.firstChild.textContent = type;
  document.body.replaceChildren(form);
}, type);

try {
  await start();
  const { settings } = await state();
  // Keep the production selector and matching order. Only substitute the local fixture URL.
  for (const rule of settings.tagRules) {
    if (rule.id.startsWith('rule-ones-')) rule.urlPattern = '/daily/issue/';
  }
  const result = await panel.run(settings => chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', settings }), settings);
  assert.ok(result.ok);
  const first = await panel.run(url => chrome.tabs.create({ url, active: true }), url);
  const initial = await issuePage();
  await until(async () => (await getTab())?.status === 'complete', 'initial page');
  await setType(initial, '缺陷');
  await expectTag(first.id, 'ones-缺陷');
  await stop();

  await start();
  // Ego may delegate session recovery to TwigDesk after two quiet 30s intervals.
  const early = await getTab();
  if (!early) console.log('Waiting for session recovery, saved detail pending:',
    (await state()).ungroupedRecoveryTabs?.some(t => t.url === url));
  const restored = early ?? await until(getTab, 'restored detail', ego ? 100000 : 30000);
  console.log('Restored tag before activation:', restored.autoTag?.label);
  const id = restored.tabId;
  await panel.run(id => chrome.tabs.update(id, { active: true }), id);
  const page = await issuePage();
  await until(() => page.run(() => document.readyState === 'complete' && !!document.querySelector('h1')), 'fresh document');
  // No type field for longer than the 800 + 1500 + 2500 + 4000 ms retry window.
  await delay(10500);
  assert.equal((await getTab()).autoTag?.label, 'ones-缺陷', 'missing field must not erase a confirmed tag');
  await expectTag(id, 'ones-缺陷');
  console.log('PASS full restart and same-URL pending detail beyond retry window');
  await setType(page, '需求');
  await expectTag(id, 'ones-需求');
  console.log('PASS late issue type replaces restored tag');

  // Simulate a lost observer while the page is in the background, without reloading it.
  await panel.run(async id => {
    const self = await chrome.tabs.getCurrent();
    await chrome.tabs.update(self.id, { active: true });
    await chrome.tabs.sendMessage(id, { type: 'EVAL_DOM_RULES', rules: [] });
  }, id);
  await setType(page, '缺陷');
  assert.equal((await getTab()).autoTag.label, 'ones-需求');
  await panel.run(id => chrome.tabs.update(id, { active: true }), id);
  await expectTag(id, 'ones-缺陷');
  console.log('PASS activation rechecks page without navigation');

  await page.run(() => {
    document.body.replaceChildren();
    location.hash = '/team/test/issue/TEST-2';
  });
  await until(async () => (await state()).tabs[id]?.url.endsWith('/TEST-2'), 'new issue route');
  await expectTag(id, 'ONES');
  await setType(page, '需求');
  await expectTag(id, 'ones-需求');
  console.log('PASS new issue does not inherit previous tag');
} finally {
  try { if (browser) await stop(); }
  finally {
    await fixture.close();
    await rm(profile, { recursive: true, force: true });
  }
}
