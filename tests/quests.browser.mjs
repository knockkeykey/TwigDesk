// Isolated extension, real docked panel, local web page and offline DeepSeek responses.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, reloadExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-quests-'));
const launch = () => launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, ['--no-proxy-server', '--window-size=1440,950', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']);
let browser = await launch();
const questUrl = new URL('options.html#quests', browser.worker.url).href;
const questTabs = async () => (await browser.targets()).filter(t => t.type === 'page' && t.url === questUrl);
const fixture = await dailyPages();
try {
  const welcome = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/welcome.html')), 'welcome');
  assert.equal((await questTabs()).length, 0);
  const page = await browser.attach(welcome.targetId);
  await page.cdp('Page.navigate', { url: questUrl });
  await until(() => page.run(url => location.href === url && !!document.querySelector('.quests'), questUrl).catch(() => false), 'manual quests');
  const wait = (target, selector) => until(() => target.run(s => !!document.querySelector(s), selector), selector);
  const click = selector => clickElement(page, selector);
  const start = id => click(`[data-quest="${id}"] .quest-action`);
  const progress = n => wait(page, `.quests [aria-valuenow="${n}"]`);
  const earned = id => wait(page, `[data-quest="${id}"][data-done=true]`);
  const send = (type, values = {}) => page.run(msg => chrome.runtime.sendMessage(msg), { type, ...values });
  const insert = async (target, selector, text) => {
    await clickElement(target, selector);
    await target.cdp('Input.insertText', { text });
    await target.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', windowsVirtualKeyCode: 13 });
    await target.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', windowsVirtualKeyCode: 13 });
  };
  await progress(0);
  await wait(page, '#opt-tab-quests[aria-selected=true]');
  assert.equal((await questTabs()).length, 1);
  assert.ok(await page.run(async () => (await chrome.tabs.getCurrent()).active));
  console.log('Verified manually opened quests start at zero');
  await click('#opt-tab-general');
  await wait(page, '#opt-tab-general[aria-selected=true]');
  await page.run(() => document.querySelector('#opt-tab-general').focus());
  await page.cdp('Input.dispatchKeyEvent', {type:'keyDown', key:'ArrowDown', windowsVirtualKeyCode:40});
  await wait(page, '#opt-tab-appearance[aria-selected=true]:focus');
  await click('#opt-tab-backup');
  await page.run(() => document.querySelector('#opt-tab-backup').focus());
  await page.cdp('Input.dispatchKeyEvent', {type:'keyDown', key:'ArrowDown', windowsVirtualKeyCode:40});
  await wait(page, '#opt-tab-quests[aria-selected=true]:focus');
  await progress(0);
  // Capture the exact clipboard payload without touching the user's clipboard.
  const appearanceUrl = 'chrome://settings/appearance';
  const checkChromeHint = async selector => {
    const text = await page.run(sel => document.querySelector(sel).textContent, selector);
    assert.match(text, /侧边栏位置.*「Chrome 面板」设为「向左」/);
    assert.match(text, /Google 搜索和 Gemini 保持原样/);
  };
  await page.run(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { window.copiedLink = text; },
    } });
  });
  await click('[data-quest=panel] .opt-appearance-actions button:first-child');
  assert.equal(await page.run(() => window.copiedLink), appearanceUrl);
  await page.run(() => { window.copiedLink = ''; location.hash = 'appearance'; });
  await click('.opt-copy-settings');
  assert.equal(await page.run(() => window.copiedLink), appearanceUrl);
  assert.equal(await page.run(() => document.querySelector('.opt-copy-settings').textContent), '已复制');
  assert.equal(await page.run(() => document.querySelector('.opt-settings-address-inline').textContent), appearanceUrl);
  assert.equal(await page.run(() => document.querySelector('.opt-ego-guide').open), false, 'collapsed by default in Chrome');
  await checkChromeHint('.opt-side-panel-position .opt-row-desc');
  await click('.opt-ego-guide > summary');
  await wait(page, '.opt-ego-guide[open] .opt-ego-switch [data-target=left]');
  await click('.opt-ego-manual > summary');
  for (const [side, label, value] of [['left', '左侧', false], ['right', '右侧', true]]) {
    const row = `.opt-ego-command[data-side="${side}"]`;
    const expected = `chrome.settingsPrivate.setPref('side_panel.is_right_aligned', ${value})`;
    assert.equal(await page.run(sel => document.querySelector(sel + ' code').textContent, row), expected);
    await click(row + ' button');
    assert.equal(await page.run(() => window.copiedLink), expected);
    assert.deepEqual(await page.run(() => [...document.querySelectorAll('.opt-ego-command button')]
      .map(b => b.textContent).filter(s => s.startsWith('已复制'))), [`已复制${label}命令`]);
  }
  assert.equal((await browser.targets()).some(t => t.url === appearanceUrl), false);
  await page.run(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
  await click('.opt-ego-manual > summary');
  await click('.opt-ego-switch [data-target=left]');
  await wait(page, '.opt-ego-manual[open]');
  assert.equal((await browser.targets()).some(t => t.url === appearanceUrl), false, 'stay on tutorial when copy fails');
  await wait(page, '.opt-ego-command[data-side=left] [role=alert]');
  await click('.opt-copy-settings');
  await wait(page, '.opt-row-lead [role=alert]');
  await click('.opt-ego-guide > summary');
  assert.equal(await page.run(() => document.querySelector('.opt-copy-settings').textContent), '复制链接');
  await page.run(() => { navigator.clipboard.writeText = async text => { window.copiedLink = text; }; });
  await click('.opt-ego-guide > summary');
  await click('.opt-ego-switch [data-target=left]');
  assert.equal(await page.run(() => window.copiedLink), "chrome.settingsPrivate.setPref('side_panel.is_right_aligned', false)");
  await page.run(() => { delete navigator.clipboard; delete window.copiedLink; });
  const appearance = await until(async () => (await browser.targets()).find(t => t.url === appearanceUrl), 'appearance settings');
  await page.cdp('Page.bringToFront');
  await click('.opt-open-browser-settings');
  await until(() => page.run(async () => (await chrome.tabs.query({active:true, currentWindow:true}))[0].url === 'chrome://settings/appearance'), 'reactivate settings');
  assert.equal((await browser.targets()).filter(t => t.url === appearanceUrl).length, 1, 'existing settings tab reused');
  await browser.cdp('Target.closeTarget', { targetId: appearance.targetId });
  await page.cdp('Page.bringToFront');
  console.log('Verified appearance link, EGO Lite left and right commands, copy-only actions, clipboard denial and settings destination');
  await page.run(() => { location.hash = 'toolbar'; });
  await click('[data-flip-key="search"] .toolbar-badge');
  await click('#opt-tab-quests');
  await wait(page, '[data-quest=search] a[href="#toolbar"]');
  await start('search');
  await click('[data-flip-key="search"] .toolbar-tool');
  await wait(page, '.toolbar-search');
  await page.run(() => Promise.all(document.querySelector('[data-flip-key="undo"]').getAnimations()
    .map(animation => animation.finished.catch(() => {}))));
  await click('[data-flip-key="undo"] .toolbar-badge');
  await click('#opt-tab-quests');
  await wait(page, '[data-quest=undo] a[href="#toolbar"]');
  await start('undo');
  await click('[data-flip-key="undo"] .toolbar-tool');
  await click('#opt-tab-quests');
  await wait(page, '[data-quest=undo] button.quest-action');
  await progress(0);
  const tabId = await page.run(async url => (await chrome.tabs.create({ active: false, url })).id, fixture.url('quest'));
  assert.equal((await send('ADD_TODO', {workspaceId: 'missing', title: 'rejected'})).ok, false);
  await send('CREATE_SNAPSHOT', { scheduled: true });
  await send('SET_TAB_TAG', {tabId, tag: null});
  await start('workspace');
  const target = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html')), 'docked panel');
  const panel = await browser.attach(target.targetId);
  const press = selector => clickElement(panel, selector);
  const guided = async (id, selector, step) => {
    await wait(panel, selector + '.driver-active-element');
    await wait(page, `[data-quest="${id}"] .quest-steps li:nth-child(${step})[aria-current=step]`);
    assert.equal(await panel.run(() => document.querySelectorAll('.driver-active-element').length), 1);
    await until(() => panel.run(step => {
      const popover = document.querySelector('.quest-popover');
      return popover?.textContent.includes(step + ' / ') && !!document.querySelector('.driver-overlay path') &&
        !!popover.querySelector('.driver-popover-instruction-indicator');
    }, step), 'Driver.js spotlight and step ' + step);
  };
  const noGuide = () => until(() => panel.run(() => !document.querySelector('.driver-active-element, .sp-quest-guide, .driver-overlay, .quest-popover')), 'guide removed');
  const captureGuide = async name => {
    if (!process.env.GUIDE_SCREEN) return;
    await panel.run(() => Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity)
      .map(a => a.finished.catch(() => {}))));
    for (const [kind, target] of Object.entries({page, panel})) {
      const clip = await target.run(kind => {
        const rect = document.querySelector('[data-quest=workspace]')?.getBoundingClientRect();
        return kind === 'panel' ? { x: 0, y: 0, width: innerWidth, height: 328, scale: 2 } :
          { x: rect.x - 30, y: scrollY + rect.y - 1, width: rect.width + 60, height: rect.height + 10, scale: 2 };
      }, kind);
      const {data} = await target.cdp('Page.captureScreenshot', { clip, captureBeyondViewport: true });
      await writeFile(process.env.GUIDE_SCREEN + '-' + name + '-' + kind + '.png', Buffer.from(data, 'base64'));
    }
  };
  const motion = async value => {
    for (const target of [page, panel]) {
      const features = [{ name: 'prefers-reduced-motion', value }];
      if (process.env.GUIDE_SCREEN) features.push({ name: 'prefers-color-scheme', value: 'light' });
      await target.cdp('Emulation.setEmulatedMedia', { features });
    }
  };
  await motion('reduce');
  await wait(panel, '.sp-quests');
  await guided('workspace', '.sp-add-wrap > button', 2);
  // Chrome can still be resizing the page while its docked panel is already interactive.
  await until(() => page.run(async () => {
    const width = innerWidth;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return width === innerWidth && outerWidth - innerWidth > 200;
  }), 'task page settled after docking');
  await start('todo');
  await guided('todo', '.sp-add-wrap > button', 2);
  assert.ok(await panel.run(() => document.body.classList.contains('driver-simple') &&
    !document.querySelector('.quest-popover').getAnimations({subtree:true}).length));
  assert.equal(await page.run(() => getComputedStyle(document.querySelector('.quest-steps [aria-current] span'), '::after').animationName), 'none');
  await motion('no-preference');
  await start('playing');
  await until(() => panel.run(() => document.querySelector('.sp-quest-guide')?.textContent.includes('先播放') &&
    !document.querySelector('.driver-active-element')), 'no audio prerequisite');
  await start('add');
  await guided('add', '.sp-add-wrap > button', 2);
  await click('[data-quest=add] .quest-stop');
  await noGuide();
  await start('panel');
  await progress(0);
  await wait(page, '[data-quest=panel] .quest-tip');
  await checkChromeHint('[data-quest=panel] .quest-tip');
  await start('panel');
  await earned('panel');
  console.log('Verified cold-start workspace guide, task switching, missing prerequisites and cancel');
  await progress(1);
  await start('tree');
  await guided('tree', '#tab-row-' + tabId, 2);
  await clickElement(panel, '#tab-row-' + tabId, {button: 'right'});
  await guided('tree', '[aria-keyshortcuts="C"]', 3);
  await press('[aria-keyshortcuts="C"]');
  await earned('tree');
  await progress(2);
  await wait(page, '.quest-hero[data-level="2"]');
  await wait(page, '.quest-reward:not(:empty)');
  await press('.sp-quests');
  await until(() => page.run(async () => (await chrome.tabs.getCurrent()).active), 'return to same task page');
  // Headless Chrome can leave the newly active tab hidden after a sidebar tab switch.
  await page.cdp('Page.bringToFront');
  await page.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await start('workspace');
  await guided('workspace', '.sp-add-wrap > button', 2);
  if (process.env.GUIDE_SCREEN) {
    await page.run(() => Promise.all(document.querySelector('.quest-stop').getAnimations().map(a => a.finished.catch(() => {}))));
  }
  const checkMotion = async () => {
    const path = document.querySelector('.driver-overlay path');
    const positions = new Set();
    const observer = new MutationObserver(() => positions.add(path.getAttribute('d')));
    observer.observe(path, {attributeFilter: ['d']});
    await new Promise(resolve => setTimeout(resolve, 750));
    observer.disconnect();
    return positions.size;
  };
  assert.ok(await panel.run(() => document.querySelector('.driver-popover-instruction-indicator')
    .getAnimations().some(a => a.animationName === 'driver-instruction-pulse')));
  assert.equal(await page.run(() => getComputedStyle(document.querySelector('.quest-steps [aria-current] span'), '::after').animationName), 'quest-ripple');
  await captureGuide('add');
  const forward = panel.run(checkMotion);
  await press('.sp-add-wrap > button');
  await guided('workspace', '[data-create=workspace]', 3);
  await until(() => panel.run(() => document.querySelector('.sp-add-menu')?.dataset.presence === 'open' &&
    !document.querySelector('.sp-add-menu').getAnimations().length), 'menu settled');
  assert.ok(await forward > 3, 'spotlight interpolated from toolbar to menu');
  assert.ok(await panel.run(() => {
    const pop = document.querySelector('.quest-popover').getBoundingClientRect();
    const button = document.querySelector('[data-create=workspace]').getBoundingClientRect();
    return pop.left >= 0 && pop.right <= innerWidth && pop.top >= button.bottom && pop.bottom <= innerHeight;
  }), 'popover fits without covering target');
  await captureGuide('menu');
  const backward = panel.run(checkMotion);
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 });
  await guided('workspace', '.sp-add-wrap > button', 2);
  assert.ok(await backward > 3, 'spotlight interpolated back after Escape');
  await press('.sp-add-wrap > button');
  await wait(panel, '[data-create=workspace].driver-active-element');
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', windowsVirtualKeyCode: 27 });
  await guided('workspace', '.sp-add-wrap > button', 2);
  await press('.quest-popover .driver-popover-close-btn');
  await noGuide();
  await wait(page, '[data-quest=workspace][data-done=false]:not(:has([aria-current]))');
  await start('workspace');
  await guided('workspace', '.sp-add-wrap > button', 2);
  await press('.sp-add-wrap > button');
  await guided('workspace', '[data-create=workspace]', 3);
  await press('[data-create=workspace]');
  await earned('add');
  await earned('workspace');
  await noGuide();
  await wait(page, '[data-quest=workspace] .quest-steps li:nth-child(3)[data-past=true]');
  console.log('Verified Driver.js interpolation, pulse, reduced motion, rapid Escape, cancel, restart and completed steps');
  await page.cdp('Page.bringToFront');
  await start('widget');
  await guided('widget', '.sp-add-wrap > button', 2);
  await press('.sp-add-wrap > button');
  await guided('widget', '[data-create=quickLinks]', 3);
  await press('.sp-add-menu button:last-of-type');
  await earned('widget');
  await noGuide();
  await start('tag');
  await guided('tag', '#tab-row-' + tabId, 2);
  await clickElement(panel, '#tab-row-' + tabId, {button: 'right'});
  await guided('tag', '[aria-keyshortcuts="T"]', 3);
  await press('[aria-keyshortcuts="T"]');
  await guided('tag', '.tag-input', 4);
  await insert(panel, '.tag-input', '稍后读');
  await earned('tag');
  await wait(page, '.quest-hero[data-level="3"]');
  await start('todo');
  await guided('todo', '.ws-header-right button', 2);
  await press('.driver-active-element');
  await guided('todo', '.ws-todos-toggle', 3);
  await press('.ws-todos-toggle');
  await guided('todo', '.todo-add-input', 4);
  await insert(panel, '.todo-add-input', '检查分支');
  await earned('todo');
  await send('UNDO');
  await progress(7);
  await wait(page, '[data-quest=undo][data-done=false]');
  console.log('Verified real sidebar setup, tree, workspace, widget, tag, todo, undo and no automatic snapshot credit');
  await press('.sp-quests');
  await until(() => page.run(async () => (await chrome.tabs.getCurrent()).active), 'back to quest tab for snapshot');
  await page.cdp('Page.bringToFront');
  const highlighted = selector => until(() => page.run(sel => {
    const target = document.querySelector(sel);
    return target && target.matches('.driver-active-element') && !!document.querySelector('.quest-popover');
  }, selector), 'highlighted ' + selector);
  await start('snapshot');
  await highlighted('#snapshots .btn-secondary');
  await click('#snapshots .btn-secondary');
  await wait(page, '.quest-return svg[fill="#ffce44"]');
  await click('.quest-return a');
  await progress(8);
  await wait(page, '.quest-hero[data-level="4"]');
  assert.equal(await page.run(() => document.querySelector('.quest-summary h2').textContent), '主线通关！');

  const tool = id => press(`[data-toolbar-key="${id}"]`);
  await start('search');
  await guided('search', '.sp-search-bar', 2);
  await press('.sp-search-input');
  await panel.cdp('Input.insertText', {text: ' '});
  await wait(page, '[data-quest=search][data-done=false]');
  await panel.cdp('Input.insertText', {text: 'quest'});
  await earned('search');
  await noGuide();
  await press('.sp-search-clear');
  await start('redo');
  await guided('redo', '[data-toolbar-key=redo]', 2);
  await tool('redo');
  await earned('redo');
  await start('undo');
  await guided('undo', '[data-toolbar-key=undo]', 2);
  await tool('undo');
  await earned('undo');
  await start('collapse');
  await guided('collapse', '[data-toolbar-key=collapse]', 2);
  await tool('collapse');
  await earned('collapse');
  await start('locate');
  await guided('locate', '[data-toolbar-key=locate]', 2);
  await tool('locate');
  await earned('locate');
  await page.run(id => chrome.tabs.update(id, { muted: true }), tabId);
  await start('playing');
  await guided('playing', '.sp-playing-button', 2);
  await press('.sp-playing-button[aria-pressed=true]');
  await earned('playing');
  await wait(panel, '.sp-actions:not(:has(.sp-playing-button))');
  await start('recent');
  await guided('recent', '[data-toolbar-key=recent]', 2);
  await start('settings');
  await guided('settings', '.sp-footer [data-toolbar-key=settings]', 2);
  await tool('settings');
  await earned('settings');
  await until(() => page.run(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.url === chrome.runtime.getURL('options.html')), 'opened settings tab');
  await tool('recent');
  await earned('recent');
  await until(() => page.run(async () => (await chrome.tabs.getCurrent()).active), 'returned to quest tab');
  await page.cdp('Page.bringToFront');
  await progress(16);
  console.log('Verified all nine toolbar tasks, blank search and non-toolbar undo exclusion');

  const worker = await browser.attach(browser.worker.targetId);
  await worker.run(() => {
    globalThis.fetch = async () => new Response('{}', { status: globalThis.allowConnection ? 200 : 401 });
  });
  await start('deepseek');
  await highlighted('.ai-key-input');
  await insert(page, '[aria-label="AI API Key"]', 'sk-offline-test');
  await highlighted('#ai-organize .btn-secondary');
  await click('#ai-organize .btn-secondary');
  await wait(page, '.deepseek-test-status.is-err');
  assert.equal(await page.run(async () => (await chrome.storage.local.get('twigdesk_quest_deepseek')).twigdesk_quest_deepseek), undefined);
  await worker.run(() => { globalThis.allowConnection = true; });
  await click('#ai-organize .btn-secondary');
  await wait(page, '.quest-return svg[fill="#ffce44"]');
  await click('.quest-return a');
  await progress(17);
  await until(() => panel.run(() => !document.querySelector('.sp-quests') &&
    !!document.querySelector('.sp-feedback') && !!document.querySelector('.sp-settings')),
    'quest shortcut auto-hides after all quests complete', 6000);
  await page.cdp('Page.reload');
  await until(() => page.run(() => document.readyState === 'complete' && document.querySelectorAll('.quest-done').length === 17).catch(() => false), 'saved stars');
  assert.equal(await page.run(() => document.querySelector('.quest-summary h2').textContent), '全星通关！');
  const flags = await page.run(async () => Object.entries(await chrome.storage.local.get()).filter(([k]) => k.startsWith('twigdesk_quest_')));
  assert.equal(flags.length, 17);
  assert.ok(flags.every(([,value]) => value === true));
  if (process.env.QUEST_SCREEN) {
    const { data } = await page.cdp('Page.captureScreenshot', {captureBeyondViewport:true});
    await writeFile(process.env.QUEST_SCREEN, Buffer.from(data, 'base64'));
  }
  for (const width of [320, 375, 700, 1100]) {
    await page.cdp('Emulation.setDeviceMetricsOverride', {width, height:800, deviceScaleFactor:1, mobile:false});
    assert.ok(await page.run(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), `overflow at ${width}px`);
  }
  console.log('Verified manual snapshot, main completion, DeepSeek failure/success (offline), flags, reload and responsive layouts');

  await browser.cdp('Target.closeTarget', {targetId: page.targetId});
  await until(async () => (await questTabs()).length === 0, 'dismiss quest tab');
  const checkNoReopen = async () => {
    const settings = await browser.page('options.html');
    await wait(settings, '#opt-tab-general[aria-selected=true]');
    await wait(settings, '#general');
    assert.equal((await questTabs()).length, 0);
  };
  await reloadExtension(browser);
  await checkNoReopen();
  await browser.close();
  browser = await launch();
  await checkNoReopen();
  console.log('Verified no automatic quest tab on extension reload or browser restart');
} finally {
  await fixture.close();
  await browser.close();
  await rm(profile, {recursive:true, force:true});
}
