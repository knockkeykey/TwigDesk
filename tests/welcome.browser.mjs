// Test the installed extension and native Appearance control in a disposable profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, reloadExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-welcome-'));
const launch = () => launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, [
  '--no-proxy-server', '--lang=zh-CN', '--window-size=1440,960', '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding', 'chrome://newtab/',
]);
let browser = await launch();
const matches = async suffix => (await browser.targets()).filter(t => t.url.endsWith(suffix));
async function attach(suffix) {
  const target = await until(async () => (await matches(suffix))[0], suffix);
  return browser.attach(target.targetId);
}
const wait = (page, selector) => until(() => page.run(s => !!document.querySelector(s), selector), selector);
const title = page => page.run(() => document.querySelector('#guide-heading')?.textContent);
const ready = page => wait(page, 'body[data-ready] #open:not(:disabled)');
const noWelcome = () => until(async () => !(await matches('/welcome.html')).length, 'welcome closed');
async function shot(page, name) {
  const dir = process.env.TABSPACE_SNAPSHOT_DIR;
  if (!dir) return;
  const { data } = await page.cdp('Page.captureScreenshot');
  await writeFile(join(dir, name + '.png'), Buffer.from(data, 'base64'));
}
async function changeSide(settings, left) {
  // Select the actual browser control, never write private preferences.
  await until(() => settings.run(left => {
    function find(root) {
      for (const el of root.querySelectorAll('*')) {
        if (el.tagName === 'SELECT' && /显示在左侧|show on left/i.test(el.innerText) && el.offsetWidth) return el;
        if (el.shadowRoot) {
          const child = find(el.shadowRoot);
          if (child) return child;
        }
      }
    }
    const select = find(document);
    if (!select) return false;
    const label = left ? /左侧|left/i : /右侧|right/i;
    const option = [...select.options].find(o => label.test(o.text));
    if (!option) return false;
    select.focus();
    select.selectedIndex = option.index;
    for (const type of ['input', 'change']) select.dispatchEvent(new Event(type, { bubbles: true }));
    return true;
  }, left), 'native position selector');
}

try {
  // Do not create a welcome tab here. Its presence is the first-install assertion.
  const welcome = await attach('/welcome.html');
  await ready(welcome);
  await until(() => welcome.run(() => document.title === '欢迎使用 TwigDesk'), 'Chinese title');
  assert.equal((await matches('/welcome.html')).length, 1);
  assert.equal((await matches('/options.html#quests')).length, 0);
  assert.deepEqual(await welcome.run(() => [...document.querySelectorAll('.note h2')].map(e => e.textContent.trim())),
    ['工作区', '分隔线', '虚拟标签页']);
  const tabs = () => welcome.run(async () => (await chrome.tabs.query({})).map(t => t.id));
  const before = await tabs();
  if (await welcome.run(() => matchMedia('(prefers-reduced-motion:reduce)').matches)) {
    await welcome.cdp('Emulation.setEmulatedMedia', {features:[{name:'prefers-reduced-motion', value:'no-preference'}]});
  } else await wait(welcome, '.stage.playing');
  await clickElement(welcome, '#again');
  await wait(welcome, '#section.edit');
  await shot(welcome, 'welcome-naming');
  await wait(welcome, '#virtual.receiving');
  assert.ok(await welcome.run(() => {
    const cursor = document.querySelector('.pointer g');
    return cursor.style.opacity === '1' && !cursor.getAttribute('transform').includes('NaN')
      && document.querySelector('.moving').style.opacity === '1';
  }));
  await shot(welcome, 'welcome-drag');
  await wait(welcome, '.stage:not(.playing)');
  await shot(welcome, 'welcome');
  assert.equal(await welcome.run(() => document.querySelector('#section').textContent.trim()), '页面设计');
  await clickElement(welcome, '#virtual');
  await wait(welcome, '#links[aria-hidden=true]');
  await clickElement(welcome, '#again');
  await wait(welcome, '.playing');
  await welcome.cdp('Emulation.setEmulatedMedia', { features: [{ name:'prefers-reduced-motion', value:'reduce' }] });
  await wait(welcome, '.stage:not(.playing) #links[aria-hidden=false]');
  await welcome.cdp('Emulation.setDeviceMetricsOverride', { width:1280, height:640, deviceScaleFactor:1, mobile:false });
  assert.ok(await welcome.run(() => document.querySelector('#placement').getBoundingClientRect().bottom <= innerHeight),
    'position link visible on short laptop screens');
  await welcome.cdp('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:1, mobile:false });
  for (const lang of ['zh-TW', 'es', 'fr', 'ja', 'de', 'pt-BR', 'ko', 'ru', 'en']) {
    await welcome.run(value => chrome.storage.local.set({ twigdesk_language: value }), lang);
    await wait(welcome, 'html[lang="' + lang + '"]');
    assert.ok(await welcome.run(() => document.documentElement.scrollWidth <= innerWidth
      && [...document.querySelectorAll('[data-text]')].every(el => el.textContent.trim())
      && !document.querySelector('.playing')), 'narrow localized welcome: ' + lang);
  }
  await shot(welcome, 'welcome-narrow');
  await welcome.cdp('Emulation.clearDeviceMetricsOverride');
  await welcome.run(() => chrome.storage.local.set({ twigdesk_language: 'zh-CN' }));
  await wait(welcome, 'html[lang=zh-CN]');
  assert.deepEqual(await tabs(), before);
  console.log('Verified first install, cursor, divider, drag, replay, manual control, reduced motion, localized narrow layouts and unchanged tabs');

  await welcome.run(() => {
    window.realOpen = chrome.sidePanel.open;
    chrome.sidePanel.open = async () => { throw Error('test panel unavailable'); };
  });
  await clickElement(welcome, '#open');
  await wait(welcome, '#message:not(:empty)');
  await welcome.run(() => { chrome.sidePanel.open = window.realOpen; });
  await clickElement(welcome, '#open');
  await noWelcome();
  const panel = await attach('/sidepanel.html');
  await wait(panel, '.position-guide .guide-diagram');
  const initial = await panel.run(async () => (await chrome.sidePanel.getLayout()).side);
  const left = initial === 'right';
  const dest = left ? '左侧' : '右侧';
  const original = left ? '右侧' : '左侧';
  assert.equal(await title(panel), '想把侧边栏换到' + dest + '吗？');
  await shot(panel, 'position-guide');
  await clickElement(panel, '.guide-open');
  const native = await attach('settings/appearance');
  await changeSide(native, left);
  await until(async () => await title(panel) === '侧边栏已移到' + dest, 'detected change');
  await shot(panel, 'position-changed');
  await clickElement(panel, '.guide-done');
  assert.equal(await title(panel), undefined);
  console.log('Verified retry after open failure, real docked panel and native change to ' + dest);

  const direct = await browser.page('welcome.html');
  await ready(direct);
  await until(() => direct.run(side => document.querySelector('#where').textContent.includes(side), dest), 'updated welcome position');
  await clickElement(direct, '#placement');
  await noWelcome();
  const reopened = await attach('/sidepanel.html');
  await until(async () => await title(reopened) === '想把侧边栏换到' + original + '吗？', 'opposite direction');
  assert.equal((await matches('settings/appearance')).length, 1);
  await changeSide(native, !left);
  await until(async () => await title(reopened) === '侧边栏已移到' + original, 'detected reverse');
  await clickElement(reopened, '.guide-done');
  // With a settings tab already visible, the guide correctly suppresses the fallback.
  await browser.cdp('Target.closeTarget', { targetId: native.targetId });
  await until(async () => !(await matches('settings/appearance')).length, 'settings closed');
  const fallback = await browser.page('welcome.html');
  await ready(fallback);
  await fallback.run(() => {
    chrome.sidePanel.getLayout = undefined;
    chrome.tabs.query = async () => { throw Error('test settings unavailable'); };
    window.dispatchEvent(new Event('focus'));
  });
  await until(() => fallback.run(() => document.querySelector('#where').textContent === '侧边栏放在哪一边'), 'unknown side');
  await clickElement(fallback, '#placement');
  await noWelcome();
  const hint = await attach('/sidepanel.html');
  await wait(hint, '.position-guide [role=alert] code');
  assert.equal(await hint.run(() => document.querySelector('.position-guide code').textContent), 'chrome://settings/appearance');
  await clickElement(hint, '.guide-done');
  assert.equal(await title(hint), undefined);
  console.log('Verified unknown layout, manual settings fallback and keep current side');
  const skip = await browser.page('welcome.html');
  await ready(skip);
  await clickElement(skip, '#skip');
  await noWelcome();
  assert.equal(await title(hint), undefined);
  await reloadExtension(browser);
  assert.equal((await matches('/welcome.html')).length, 0);
  await browser.close();
  browser = await launch();
  const background = await browser.attach(browser.worker.targetId);
  assert.equal(await background.run(async () => (await chrome.storage.local.get('twigdesk_welcome_opened')).twigdesk_welcome_opened), true);
  assert.equal((await matches('/welcome.html')).length, 0);
  console.log('Verified direct placement, settings reuse, reverse change, skip, reload and restart');
} finally {
  await browser.close();
  await rm(profile, { recursive: true, force: true });
}
