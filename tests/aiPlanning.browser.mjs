// Real MV3 background, isolated Chrome and local fixtures. DeepSeek and store metadata are stubbed.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { clickElement, launchMockStoreExtension, settledRect, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-plan-'));
const server = createServer((req,res) => {
  const name = req.url.split('?')[0].slice(1);
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<title>${name}</title><main>${name === 'Login' ? '<input type="password">' : ''}<h1>Topic</h1><p>Summary of ${name}, token=private123</p>
    <p contenteditable>private draft</p><p aria-hidden="true">private aria</p><form><p>secret form data</p></form><p hidden>hidden private notes</p></main>`);
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const pageUrl = (name, host = 'plan.test') => `http://${host}:${server.address().port}/${name}?secret=private123`;
let browser, panel;
try {
  browser = await launchMockStoreExtension(process.argv[2] || process.env.CHROME_BIN, profile, ['--no-proxy-server',
    '--host-resolver-rules=MAP *.test 127.0.0.1, MAP api.deepseek.com ~NOTFOUND, MAP platform.deepseek.com ~NOTFOUND']);
  const options = await browser.page('options.html#ai-organize');
  const worker = await browser.attach(browser.worker.targetId);
  await worker.run(() => {
    globalThis.seen = [];
    globalThis.analyticsBatches = [];
    globalThis.fetch = async (url, init) => {
      if (url.endsWith('/analytics')) {
        const body = JSON.parse(init.body);
        globalThis.analyticsBatches.push(body);
        return Response.json({ ok: true, accepted: body.batch.length });
      }
      if (url.endsWith('/models')) {
        globalThis.connections = (globalThis.connections || 0) + 1;
        return new Response('{}', { status: init.headers.Authorization === 'Bearer do-not-send' ? 200 : 401 });
      }
      const body = JSON.parse(init.body);
      if (body.model !== 'deepseek-flash' || body.thinking?.type !== 'disabled') throw new Error('Unexpected request');
      const input = JSON.parse(body.messages[1].content);
      seen.push(input);
      const answer = globalThis.answer;
      if (globalThis.waitForCancel) await new Promise((_,reject) => {
        globalThis.activePlan = true;
        init.signal.addEventListener('abort', () => {
          globalThis.cancelledPlan = true;
          reject(init.signal.reason);
        });
      });
      if (globalThis.hold) await new Promise(resolve => { globalThis.releasePlan = resolve; });
      if (globalThis.statusCode === -2) throw new DOMException('private-server-detail', 'AbortError');
      if (globalThis.statusCode === -3) return new Response('private-server-detail');
      if (globalThis.statusCode === -4) return Response.json({ choices: [] });
      if (globalThis.statusCode === -1) throw new TypeError('Failed to fetch private-server-detail');
      if (globalThis.statusCode) return new Response('private-server-detail', { status: globalThis.statusCode });
      return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
    };
  });
  const mock = answer => worker.run(value => { globalThis.answer = value; }, answer);
  const send = (type, rest = {}) => options.run(msg => chrome.runtime.sendMessage(msg), { type, ...rest });
  const ok = async (...args) => {
    const r = await send(...args);
    assert.ok(r.ok, JSON.stringify(r));
    return r;
  };
  const state = async () => (await ok('GET_STATE')).state;
  const settings = async patch => ok('UPDATE_SETTINGS', { settings: { ...(await state()).settings, ...patch } });
  const calls = () => worker.run(() => seen);
  await until(() => options.run(() => !!document.querySelector('[aria-label="数据读取范围"] input[name="ai-reading"]:checked')), 'reading mode');
  assert.equal(await options.run(() => document.querySelector('[aria-label="数据读取范围"] input[name="ai-reading"]:checked')?.value), 'deep');
  // Keep background title generation out of the planning request log.
  await ok('TABSPACE_AI_TITLES', { action: { kind: 'settings', config: { enabled: false } } });
  // The stubbed plan refers to roots by creation order, with the fixed tab after the divider.
  await settings({ deepseekApiKey: 'do-not-send', aiExcludedSites: 'private.test',
    newWorkspaceTabFirst: false, organizeUseAi: false, cleanupUseAi: false, aiOrganizeVirtualFolder: false });
  const ws = (await ok('CREATE_WORKSPACE', { name: 'Current' })).workspace.id;
  async function add(title, workspaceId = null, parentTabId, host) {
    const { tabId } = parentTabId ? await ok('CREATE_CHILD_TAB', { parentTabId }) : await ok('CREATE_WORKSPACE_TAB', { workspaceId });
    await options.run((id,url) => chrome.tabs.update(id, { url }), tabId, pageUrl(title,host));
    await until(async () => {
      const t = (await state()).tabs[tabId];
      return t?.title === title && t.status === 'complete';
    }, title);
    return tabId;
  }
  const a = await add('Requirement', ws);
  const b = await add('Design', ws);
  const original = await add('Child', ws, a);
  const x = await add('Related');
  const child = await add('Reference', null, x);
  const y = await add('Research');
  const z = await add('Unknown');
  const excluded = await add('Forbidden', null, undefined, 'sub.private.test');
  const windowId = (await state()).tabs[x].windowId;
  const loose = { workspaceId: null, windowId };
  panel = await browser.page('sidepanel.html');
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false });
  const click = sel => clickElement(panel, sel);
  const openMenu = async selector => {
    await panel.cdp('Page.bringToFront');
    // A hidden panel can report a constant position while its frames are paused.
    // Returning to it locates the active tab and scrolls the list on the next frame.
    await until(() => panel.run(() => !document.hidden && !!document.querySelector('.tab-row.is-active') &&
      !document.querySelector(':is(.workspace-panel, .tree-children):is([data-state=opening], [data-state=closing])')),
      'visible panel with active row');
    await settledRect(panel, '.tab-row.is-active');
    await panel.run(sel => document.querySelector(sel).scrollIntoView({ block: 'center', behavior: 'instant' }), selector);
    await settledRect(panel, selector);
    await click(selector);
    await present(menu);
  };
  const inspect = async name => {
    if (!process.env.TABSPACE_SNAPSHOT_DIR) return;
    await panel.run(async () => {
      const dialog = document.querySelector('dialog[open]');
      await Promise.all(dialog.getAnimations().map(a => a.finished));
    });
    await writeFile(join(process.env.TABSPACE_SNAPSHOT_DIR, 'plan-' + name + '.png'),
      Buffer.from((await panel.cdp('Page.captureScreenshot')).data,'base64'));
  };
  const present = sel => until(() => panel.run(s => !!document.querySelector(s), sel), sel);
  const menu = '.ws-organize-menu[data-presence="open"]';
  await settings({ deepseekApiKey: '' });
  const missing = await send('PREVIEW_AI_ORGANIZE_WORKSPACE', { workspaceId: ws });
  assert.ok(!missing.ok && missing.needsApiKey);
  const looseMenu = '[aria-label="智能整理未分组标签"]';
  const organizeMore = menu + ' [aria-label="整理更多设置"]';
  const cleanupMore = menu + ' [aria-label="清扫更多设置"]';
  const organizeSwitch = menu + ' [aria-label="是否使用 AI"]';
  const moveSwitch = menu + ' [aria-label="移入已有或新建工作区"]';
  const cleanupSwitch = menu + ' [aria-label="清扫是否使用 AI"]';
  const openOrganizeSettings = async (triggerSel) => {
    if (triggerSel) await openMenu(triggerSel);
    await click(organizeMore);
    await present(organizeSwitch);
  };
  const openCleanupSettings = async (triggerSel) => {
    if (triggerSel) await openMenu(triggerSel);
    await click(cleanupMore);
    await present(cleanupSwitch);
  };
  const guide = '.ai-key-dialog[open]';
  const keyUrl = 'https://platform.deepseek.com/api_keys';
  const closeTab = targetId => browser.cdp('Target.closeTarget', { targetId });
  const tabCount = () => options.run(async () => (await chrome.tabs.query({})).length);
  const countBefore = await tabCount();
  await openOrganizeSettings(looseMenu);
  assert.equal(await panel.run(sel => document.querySelector(sel)?.disabled, moveSwitch), true, 'moveToWorkspaces disabled when AI is off');
  await click(organizeSwitch);
  await present(guide);
  await inspect('key');
  assert.equal(await tabCount(), countBefore);
  assert.equal((await state()).settings.organizeUseAi, false);
  await click(guide + ' .ai-key-actions button:first-child');
  await openCleanupSettings('[aria-label="整理工作区"]');
  await click(cleanupSwitch);
  await present(guide);
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 280, height: 500, deviceScaleFactor: 1, mobile: false });
  await panel.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await inspect('key-narrow');
  assert.ok(await panel.run(() => {
    const d = document.querySelector('.ai-key-dialog');
    return d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight;
  }));
  await click('.ai-key-local');
  await present(cleanupSwitch);
  assert.equal((await state()).settings.cleanupUseAi, false);
  await click(menu + ' .ws-organize-back');
  await present(menu + ' .ws-organize-row:nth-child(2) .popover-item');
  await click(menu + ' .ws-organize-row:nth-child(2) .popover-item');
  await present('.ws-cleanup-dialog[open]');
  assert.equal(await panel.run(() => !!document.querySelector('.local-plan-hint')), false, 'no prompt after opting out');
  await click('.ws-cleanup-dialog [aria-label="关闭"]');
  await panel.cdp('Emulation.setEmulatedMedia', { features: [] });
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 780, deviceScaleFactor: 1, mobile: false });
  await settings({ deepseekApiKey: '  ', organizeUseAi: true });
  await openOrganizeSettings(looseMenu);
  assert.equal(await panel.run(sel => document.querySelector(sel).ariaChecked, organizeSwitch), 'false');
  await click(organizeSwitch);
  await present(guide);
  await click('.ai-key-local');
  await until(async () => !(await state()).settings.organizeUseAi, 'explicit opt-out saved');
  await present(organizeSwitch);
  await click(organizeSwitch);
  await present(guide);
  assert.equal(await panel.run(() => document.querySelector('.deepseek-key-link').href), keyUrl);
  await click('.deepseek-key-link');
  const external = await until(async () => (await browser.targets()).find(t => t.url === keyUrl), 'DeepSeek key tab');
  await closeTab(external.targetId);
  await panel.cdp('Page.bringToFront');
  const configure = async () => {
    await click('.ai-key-configure');
    const tab = await until(async () => (await browser.targets()).find(t => t.url.endsWith('/options.html#ai-organize')
      && t.targetId !== options.targetId), 'new AI settings tab');
    const config = await browser.attach(tab.targetId);
    await until(() => config.run(() => document.activeElement?.id === 'deepseek-key' &&
      !!document.querySelector('.ai-setup-return')), 'pending action and key focus');
    assert.equal(await config.run(() => document.querySelector('#ai-organize .deepseek-key-link').href), keyUrl);
    return config;
  };
  const testConnection = async (config, key = 'do-not-send') => {
    await config.run(value => {
      const field = document.querySelector('#deepseek-key');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }, key);
    assert.ok(!(await state()).settings.deepseekApiKey.trim());
    await config.cdp('Page.bringToFront');
    await clickElement(config, '.ai-key-controls .btn-secondary');
  };
  const returned = async () => {
    await until(async () => await tabCount() === countBefore && await panel.run(async () =>
      (await chrome.tabs.getCurrent()).active), 'returned to source without extra tabs');
  };
  const abandoned = await configure();
  if (process.env.TABSPACE_SNAPSHOT_DIR) {
    await abandoned.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 820, deviceScaleFactor: 1, mobile: false });
    await writeFile(join(process.env.TABSPACE_SNAPSHOT_DIR, 'ai-return.png'),
      Buffer.from((await abandoned.cdp('Page.captureScreenshot')).data, 'base64'));
  }
  await closeTab(abandoned.targetId);
  await returned();
  assert.equal((await calls()).length, 0);
  console.log('PASS missing key guide, local cleanup, blank key, external link and settings focus without model requests');
  await openOrganizeSettings(looseMenu);
  await click(organizeSwitch);
  const config = await configure();
  await testConnection(config, 'invalid');
  await until(() => config.run(() => !!document.querySelector('.deepseek-test-status.is-err')), 'invalid key');
  assert.equal((await state()).settings.organizeUseAi, false);
  await testConnection(config);
  await returned();
  await present(organizeSwitch);
  await until(async () => (await state()).settings.organizeUseAi, 'verified switch');
  assert.equal((await state()).settings.cleanupUseAi, false);
  assert.equal((await calls()).length, 0);
  await click(menu + ' .ws-organize-back');
  await present(menu + ' .ws-organize-row .popover-item');
  await click(menu + ' .ws-organize-row .popover-item');
  await present('.ai-consent');
  console.log('PASS failed test stays put, successful test enables only the requested switch and restores the menu, organize asks for consent');
  const inPlace = { sections: [
    { title: '独立调研', tabIds: [3] },
    { title: '需求分析', tabIds: [1,2], parents: { 2: 1 } },
  ] };
  const across = { sections: [
    { title: 'Current', destination: 'W1', tabIds: [1, 1, 999999] },
    { title: 'Reading', tabIds: [2] }, { title: '其他', tabIds: [3] },
  ] };
  await mock(inPlace);
  await inspect('consent');
  assert.equal((await calls()).length, 0);
  await click('.ai-plan-dialog .smart-dialog-button');
  await present('.ai-nested');
  await inspect('loose-default');
  assert.equal(await panel.run(() => !!document.querySelector('.ai-scope-switch')), false);
  assert.equal(await panel.run(() => document.querySelectorAll('.ai-target').length), 0);
  const first = (await calls())[0];
  assert.deepEqual(first.destinations, []);
  assert.doesNotMatch(JSON.stringify(first), /Current|Design|Requirement/);
  assert.ok(first.tabs.some(t => t.summary?.includes('Summary of Related')), JSON.stringify(first));
  assert.doesNotMatch(JSON.stringify(first), /private123|secret form|private draft|private aria|hidden private|Forbidden|private.test|do-not-send/);
  assert.ok(!JSON.stringify(first).includes(ws));
  assert.deepEqual(first.tabs.map(t => t.tabId), [1,2,3]);
  const nativeGroups = () => options.run(async () => (await chrome.tabs.query({})).map(t => [t.id,t.groupId]));
  const initialGroups = await nativeGroups();
  const workspaceIds = async () => (await state()).workspaces.map(w => w.id);
  const initialIds = await workspaceIds();
  await click('.ai-organize-dialog .smart-dialog-button');
  const local = await until(async () => {
    const current = await state();
    return current.tabs[y]?.parentTabId === x && current;
  }, 'organize in place');
  assert.deepEqual(await workspaceIds(), initialIds);
  assert.deepEqual(await nativeGroups(), initialGroups);
  assert.ok(local.tabs[z].order < local.tabs[x].order);
  assert.equal(local.tabs[child].parentTabId, x);
  const headings = data => Object.values(data.tabs).flatMap(t =>
    t.ungroupedDividers ? [...t.ungroupedDividers.before, ...t.ungroupedDividers.after].map(d => d.label) : []).sort();
  assert.deepEqual(headings(local), ['独立调研', '需求分析']);
  await ok('UNDO');
  assert.equal((await state()).tabs[y].parentTabId, null);
  assert.deepEqual(headings(await state()), []);
  await ok('REDO');
  assert.deepEqual(headings(await state()), headings(local));
  assert.deepEqual(await nativeGroups(), initialGroups);
  await ok('UNDO');
  console.log('PASS default in-place AI, no destinations or native changes, order, dividers, tree, undo and redo');

  await worker.run(() => { globalThis.waitForCancel = true; });
  await openMenu(looseMenu);
  await click(menu + ' .ws-organize-row .popover-item');
  await until(() => worker.run(() => globalThis.activePlan), 'solo request started');
  await click('.ai-organize-dialog .ws-dialog-btn-ghost');
  await until(() => worker.run(() => globalThis.cancelledPlan), 'solo request aborted');
  await worker.run(() => { globalThis.waitForCancel = false; globalThis.statusCode = -2; });
  await openMenu(looseMenu);
  await click(menu + ' .ws-organize-row .popover-item');
  await present('.ai-organize-dialog [role="alert"] [data-scene="failure"]');
  assert.ok(await panel.run(() => document.querySelector('.ai-organize-dialog [role="alert"]').textContent.includes('超时')));
  await inspect('organize-timeout');
  await worker.run(() => { globalThis.statusCode = 0; });
  await click('.ai-organize-dialog .ws-dialog-btn-secondary');
  await present('.ai-section-card');
  await click('.ai-organize-dialog .ws-dialog-btn-ghost');
  const localPreview = await ok('PREVIEW_AI_ORGANIZE_WORKSPACE', loose);
  assert.equal((await send('APPLY_AI_UNGROUPED', { windowId, signature: localPreview.signature,
    sections: localPreview.sections, moveToWorkspaces: true })).ok, false);
  // Enable moveToWorkspaces from the Organize settings sub-panel and verify cross-workspace preview & apply.
  await openOrganizeSettings('[aria-label="智能整理未分组标签"]');
  assert.equal(await panel.run(sel => document.querySelector(sel)?.disabled, moveSwitch), false);
  assert.equal(await panel.run(sel => document.querySelector(sel)?.ariaChecked, moveSwitch), 'false');
  await click(moveSwitch);
  await until(async () => (await state()).settings.organizeMoveToWorkspaces === true, 'moveToWorkspaces enabled in menu');
  await click(menu + ' .ws-organize-back');
  await mock(across);
  await click(menu + ' .ws-organize-row .popover-item');
  await present('.ai-target');
  await inspect('loose');
  assert.equal((await calls()).at(-1).destinations.find(w => w.id === 'W1').name, 'Current');
  assert.equal(await panel.run(() => document.querySelectorAll('.ai-section-card').length), 2);
  assert.equal((await state()).tabs[x].workspaceId, null);
  await click('.ai-organize-dialog .smart-dialog-button');
  await until(async () => (await state()).tabs[x]?.workspaceId === ws, 'join workspace');
  const moved = await state();
  assert.equal(moved.tabs[child].parentTabId, x);
  assert.equal(moved.tabs[child].workspaceId, ws);
  assert.equal(moved.tabs[z].workspaceId, null);
  assert.equal(moved.tabs[excluded].workspaceId, null);
  assert.equal(moved.workspaces.find(w => w.id === moved.tabs[y].workspaceId)?.name, 'Reading');
  await ok('UNDO');
  assert.equal((await state()).tabs[x].workspaceId, null);
  assert.equal((await state()).tabs[child].parentTabId, x);
  console.log('PASS consent, payload, exclusions, existing/new destinations, subtree and undo');
  // Turn off moveToWorkspaces in Organize settings and confirm in-place preview resumes.
  await openOrganizeSettings('[aria-label="智能整理未分组标签"]');
  assert.equal(await panel.run(sel => document.querySelector(sel)?.ariaChecked, moveSwitch), 'true');
  await click(moveSwitch);
  await until(async () => (await state()).settings.organizeMoveToWorkspaces === false, 'moveToWorkspaces turned off');
  await click(menu + ' .ws-organize-back');
  // After undo the options tab can separate Related from Research. Nest the two adjacent roots.
  await mock({ sections: [{ title: '独立调研', tabIds: [2, 3], parents: { 3: 2 } }] });
  await click(menu + ' .ws-organize-row .popover-item');
  await present('.ai-nested');
  assert.equal(await panel.run(() => document.querySelectorAll('.ai-target').length), 0);
  await click('.ai-organize-dialog .ws-dialog-btn-ghost');
  await options.run(id => chrome.tabs.update(id, { active: true }), x);
  const page = await browser.attach((await browser.targets()).find(t => t.url === pageUrl('Related')).targetId);
  await page.cdp('Page.bringToFront');
  await until(async () => worker.run(async () => {
    const stats = (await chrome.storage.local.get('aiPlanningStatsV1')).aiPlanningStatsV1;
    return Object.values(stats || {}).some(day => Object.values(day).some(c => c.visits > 0));
  }), 'foreground visit');
  await new Promise(resolve => setTimeout(resolve, 1100));
  await panel.cdp('Page.bringToFront');
  await until(async () => worker.run(async () => {
    const stats = (await chrome.storage.local.get('aiPlanningStatsV1')).aiPlanningStatsV1;
    return Object.values(stats || {}).some(day => Object.values(day).some(c => c.seconds > 0));
  }), 'foreground seconds');
  await options.cdp('Page.reload');
  await until(() => options.run(() => !!document.querySelector('[aria-label="数据读取范围"] input[value="standard"]')).catch(() => false), 'reload settings');
  await options.run(() => {
    document.querySelector('[aria-label="数据读取范围"] input[value="standard"]').click();
  });
  await until(async () => (await state()).settings.aiReading === 'standard', 'change reading mode');
  assert.deepEqual(await worker.run(() => chrome.storage.session.get('aiPageContextV1')), {});
  console.log('PASS foreground stats, options page switch, automatic cache clearing');
  await mock({ sections: [{ title: 'Task', tabIds: [1,2], parents: { 2: 1 } }] });
  await openMenu('#ws-card-' + ws + ' [aria-label="整理工作区"]');
  await click(menu + ' .popover-item');
  await present('.ai-nested');
  await inspect('workspace');
  assert.equal(await panel.run(() => !!document.querySelector('.ai-scope-switch')), false);
  assert.ok((await calls()).at(-1).tabs.every(t => !t.summary));
  await click('.ai-organize-dialog .smart-dialog-button');
  await until(async () => (await state()).tabs[b].parentTabId === a, 'new parent');
  assert.equal((await state()).tabs[original].parentTabId, a);
  await ok('UNDO');
  assert.equal((await state()).tabs[b].parentTabId, null);
  console.log('PASS standard mode, new parent, existing child, undo');
  await mock({ suggestions: [
    { tabId: 8888, action: 'close', reason: 'parent' }, { tabId: excluded, action: 'close', reason: 'blocked' },
    { tabId: 1, action: 'archive', reason: 'Useful material' }, { tabId: 1, action: 'later', reason: 'Read later' },
    { tabId: 2, action: 'close', reason: '已完成搜索' }, { tabId: 3, action: 'close', reason: '临时中转页' },
  ] });
  await openCleanupSettings('[aria-label="智能整理未分组标签"]');
  await click(cleanupSwitch);
  await until(async () => (await state()).settings.cleanupUseAi, 'cleanup toggle');
  await click(menu + ' .ws-organize-back');
  await settings({ deepseekApiKey: '' });
  await until(() => panel.run(() => !document.querySelector('.ws-organize-badge')), 'local menu after clearing key');
  await click(menu + ' .ws-organize-row:nth-child(2) .popover-item');
  await present('.ws-cleanup-dialog .local-plan-hint button');
  assert.equal(await panel.run(() => !!document.querySelector('.ai-key-dialog')), false);
  const beforeLocal = (await calls()).length;
  await click('.ws-cleanup-dialog .local-plan-hint button');
  const setupTab = await until(async () => (await browser.targets()).find(t =>
    t.url.endsWith('/options.html#ai-organize') && t.targetId !== options.targetId), 'setup from local preview');
  const setupPage = await browser.attach(setupTab.targetId);
  await until(() => setupPage.run(() => document.activeElement?.id === 'deepseek-key' &&
    !!document.querySelector('.ai-setup-return')), 'configuration from hint');
  await testConnection(setupPage);
  await returned();
  assert.equal((await calls()).length, beforeLocal, 'configuration must not replay the action');
  assert.ok((await state()).settings.cleanupUseAi);
  await present('.ws-cleanup-dialog[open]');
  await click('.ws-cleanup-dialog [aria-label="关闭"]');
  await openMenu(looseMenu);
  await click(menu + ' .ws-organize-row:nth-child(2) .popover-item');
  await present('.ai-choice');
  await inspect('cleanup');
  assert.deepEqual((await calls()).at(-1).tabs.map(t => t.title), ['Reference','Research','Unknown']);
  const widgetsBefore = (await state()).widgets;
  const preview = await panel.run(() => {
    const dialog = document.querySelector('.ai-plan-dialog');
    return { text: dialog.textContent, select: !!dialog.querySelector('select'), disabled: dialog.querySelector('.smart-dialog-button').disabled };
  });
  assert.doesNotMatch(preview.text, /Forbidden|Related|Reference|归档|稍后阅读|常用链接/);
  assert.match(preview.text, /已完成搜索/);
  assert.equal(preview.select, false);
  assert.ok(preview.disabled);
  assert.equal(await panel.run(() => document.querySelectorAll('.ai-choice :checked[type=checkbox]').length), 0);
  // Clicking the reason area anywhere inside a row toggles selection, and select-all toggles every row.
  await click('.ai-choice:has(span[title="Research"]) .ai-choice-reason');
  assert.equal(await panel.run(() => document.querySelectorAll('.ai-choice input:checked').length), 1);
  assert.equal(await panel.run(() => document.querySelector('.ai-cleanup-select-all').textContent), '全选');
  await click('.ai-cleanup-select-all');
  // Chrome may also open a blank startup page, which is a local cleanup candidate.
  assert.equal(await panel.run(() => document.querySelectorAll('.ai-choice input:checked').length),
    await panel.run(() => document.querySelectorAll('.ai-choice').length));
  assert.equal(await panel.run(() => document.querySelector('.ai-cleanup-select-all').textContent), '取消全选');
  await inspect('cleanup-selected');
  await click('.ai-cleanup-select-all');
  assert.equal(await panel.run(() => document.querySelectorAll('.ai-choice input:checked').length), 0);
  assert.equal(await panel.run(() => document.querySelector('.ai-cleanup-select-all').textContent), '全选');
  // Pin a page in Chrome after preview. A failed batch must not save or close the other page.
  const originalIndex = await options.run(async id => (await chrome.tabs.get(id)).index, z);
  for (const title of ['Research','Unknown']) await click(`.ai-choice:has(span[title="${title}"]) input`);
  assert.equal(await panel.run(() => document.querySelector('.ai-plan-dialog .smart-dialog-button').textContent), '关闭所选 (2)');
  await options.run(id => chrome.tabs.update(id, { pinned: true }), z);
  await click('.ai-plan-dialog .smart-dialog-button');
  await present('.ai-plan-dialog [role="alert"]');
  const alert = await panel.run(() => document.querySelector('.ai-plan-dialog [role="alert"]').textContent);
  assert.match(alert, /浏览器.*固定.*未关闭/);
  assert.doesNotMatch(alert, /private123|plan\.test|应用失败/);
  assert.equal(await panel.run(() => document.querySelector('.ai-plan-dialog .smart-dialog-button').textContent), '重新预览');
  await present('.ai-plan-dialog [data-scene="failure"]');
  await inspect('cleanup-blocked');
  const unchanged = await state();
  assert.ok(unchanged.tabs[y] && unchanged.tabs[z]);
  assert.deepEqual(unchanged.widgets, widgetsBefore);
  await options.run(async (id, index) => {
    await chrome.tabs.update(id, { pinned: false });
    await chrome.tabs.move(id, { index });
  }, z, originalIndex);
  await click('.ai-plan-dialog .smart-dialog-button');
  await present('.ai-choice');
  assert.equal(await panel.run(() => document.querySelectorAll('.ai-choice input:checked').length), 0);
  console.log('PASS pinned page explains the rejection in the side panel and re-preview requires a new selection');
  for (const title of ['Research','Unknown']) await click(`.ai-choice:has(span[title="${title}"]) input`);
  assert.equal(await panel.run(() => document.querySelector('.ai-plan-dialog .smart-dialog-button').textContent), '关闭所选 (2)');
  await click('.ai-plan-dialog .smart-dialog-button');
  await until(async () => !(await state()).tabs[y], 'close selected pages');
  const cleaned = await state();
  assert.ok(!cleaned.tabs[z] && cleaned.tabs[excluded] && cleaned.tabs[x] && cleaned.tabs[child]);
  assert.deepEqual(cleaned.widgets, widgetsBefore);
  await ok('UNDO');
  const restored = await state();
  for (const title of ['Research', 'Unknown']) assert.ok(Object.values(restored.tabs).some(t => t.url === pageUrl(title)));
  assert.deepEqual(restored.widgets, widgetsBefore);
  const events = await worker.run(async () => [
    ...globalThis.analyticsBatches.flatMap(body => body.batch),
    ...((await chrome.storage.local.get('twigdesk_analytics_queue_v1')).twigdesk_analytics_queue_v1 ?? []),
  ]);
  const tracked = (name, props) => events.some(item => item.event === name &&
    Object.entries(props).every(([key, value]) => item.properties[key] === value));
  assert.ok(tracked('ai_setup', { action: 'shown' }));
  assert.ok(tracked('ai_setup', { action: 'resumed' }));
  assert.ok(tracked('ai_plan_action', { action: 'confirm', feature: 'organize' }));
  assert.ok(tracked('ai_organize_applied', { target: 'ungrouped', move_to_workspaces: false, created_count: 0 }));
  assert.ok(tracked('workspace_cleanup_executed', { use_ai: true }));
  assert.doesNotMatch(JSON.stringify(events), /private123|do-not-send|plan\.test|Requirement|Design/);
  console.log('PASS AI cleanup only closes selected pages, protects others, leaves links intact and supports undo');
  const staleId = Object.values(restored.tabs).find(t => t.url === pageUrl('Research')).tabId;
  const changed = await send('EXECUTE_WORKSPACE_CLEANUP', { ...loose, tabIds: [staleId], aiActions: { [staleId]: 'close' }, expectedUrls: { [staleId]: 'changed' } });
  assert.equal(changed.ok, false);
  await ok('CLEAR_AI_CONTEXT');
  assert.deepEqual(await worker.run(() => chrome.storage.session.get('aiPageContextV1')), {});
  console.log('PASS stale rejection and clear cache');
  await mock({ sections: [{ title: 'Task', tabIds: [1,2], parents: { 2: 1 } }] });
  const before = await ok('PREVIEW_AI_ORGANIZE_WORKSPACE', { workspaceId: ws });
  const manual = (await ok('ADD_DIVIDER', { workspaceId: ws, label: 'Manual' })).divider;
  const rejected = await send('APPLY_AI_ORGANIZE_WORKSPACE', {
    workspaceId: ws, signature: before.signature, sections: before.sections,
  });
  assert.equal(rejected.ok, false);
  assert.equal((await state()).tabs[b].parentTabId, null);
  const excludedRoot = await add('Fixed', ws, undefined, 'private.test');
  await panel.cdp('Page.bringToFront');
  const plan = await ok('PREVIEW_AI_ORGANIZE_WORKSPACE', { workspaceId: ws });
  assert.ok(!(await calls()).at(-1).tabs.some(t => t.title === 'Fixed'));
  await ok('APPLY_AI_ORGANIZE_WORKSPACE', { workspaceId: ws, signature: plan.signature, sections: plan.sections });
  const arranged = await state();
  assert.equal(arranged.tabs[b].parentTabId, a);
  assert.deepEqual(arranged.workspaces.find(w => w.id === ws).rootOrder.slice(-2),
    [{ kind: 'divider', id: manual.id }, { kind: 'tab', tabId: excludedRoot }]);
  await ok('UNDO');
  await mock({ suggestions: [{ tabId: 1, action: 'close', reason: 'Example' }] });
  const clean = await ok('PREVIEW_AI_CLEANUP', { workspaceId: ws });
  assert.ok(clean.suggestions.length > 0);
  assert.ok(clean.suggestions.every(s => [b,original].includes(s.tabId)));
  assert.deepEqual((await calls()).at(-1).tabs.map(t => t.title), ['Design','Child']);
  assert.equal((await state()).tabs[original].parentTabId, a);
  console.log('PASS stale layout, excluded page, manual divider, scoped workspace cleanup');

  await settings({ aiReading: 'deep' });
  await add('Login', ws);
  await panel.cdp('Page.bringToFront');
  await ok('ADD_TODO', { workspaceId: ws, title: 'completed-private' });
  const todoId = (await state()).workspaces.find(w => w.id === ws).todos[0].id;
  await ok('UPDATE_TODO', { workspaceId: ws, todoId, patch: { completed: true } });
  await ok('ADD_TODO', { workspaceId: ws, title: 'active-topic' });
  await ok('PREVIEW_AI_CLEANUP', { workspaceId: ws });
  const visible = (await calls()).at(-1);
  assert.deepEqual(visible.todos, ['active-topic']);
  const login = visible.tabs.find(t => t.title === 'Login');
  assert.ok(login && !login.heading && !login.summary);
  assert.ok(visible.tabs.some(t => t.summary), 'other pages still supply context');
  await ok('UPDATE_WORKSPACE', { workspaceId: ws, patch: { todosEnabled: false }, confirmHideTodos: true });
  await ok('PREVIEW_AI_CLEANUP', { workspaceId: ws });
  assert.deepEqual((await calls()).at(-1).todos, []);
  assert.doesNotMatch(JSON.stringify(await calls()), /Summary of Login|completed-private|private draft|private aria/);
  console.log('PASS no password-page excerpts, editor text, completed or hidden todos');

  const members = () => options.run(async () => (await chrome.tabs.query({})).map(t => [t.id, t.groupId, t.url]));
  const baseline = await members();
  for (const [status, reason] of [[401, /无效/], [402, /余额/], [403, /403.*访问权限/], [429, /频繁/],
    [503, /服务暂时不可用.*503/], [-1, /无法连接 AI.*检查网络/], [-2, /超时/], [-3, /格式/], [-4, /有效内容/]]) {
    await worker.run(code => { globalThis.statusCode = code; }, status);
    const bad = await send('PREVIEW_AI_CLEANUP', { workspaceId: ws });
    assert.equal(bad.ok, false);
    assert.match(bad.error, reason);
    assert.doesNotMatch(bad.error, /do-not-send|private-server-detail/);
  }
  await worker.run(() => { globalThis.statusCode = 0; });
  await mock({ sections: [{ title: '其他', tabIds: [1] }] });
  assert.deepEqual((await ok('PREVIEW_AI_ORGANIZE_WORKSPACE', loose)).sections, []);
  await mock({ invalid: true });
  assert.match((await send('PREVIEW_AI_ORGANIZE_WORKSPACE', loose)).error, /有效分组/);
  assert.match((await send('PREVIEW_AI_CLEANUP', { workspaceId: ws })).error, /有效清扫建议/);
  assert.deepEqual(await members(), baseline);
  console.log('PASS missing key, failed provider responses and malformed preview preserve all native tabs');

  // A remote preview must not block user actions. Its result must be checked again on apply.
  await mock({ sections: [{ title: 'Current', destination: 'W1', tabIds: [1] }] });
  await worker.run(() => { globalThis.hold = true; });
  const pending = send('PREVIEW_AI_ORGANIZE_WORKSPACE', { ...loose, moveToWorkspaces: true });
  await until(() => worker.run(() => !!globalThis.releasePlan), 'in-flight plan');
  try {
    await ok('UPDATE_WORKSPACE', { workspaceId: ws, patch: { name: 'Renamed' } });
  } finally {
    await worker.run(() => { globalThis.hold = false; globalThis.releasePlan(); });
  }
  const late = await pending;
  assert.ok(late.ok && late.sections[0].destination === ws);
  const applied = await send('APPLY_AI_UNGROUPED', { windowId, moveToWorkspaces: true, signature: late.signature, sections: late.sections });
  assert.equal(applied.ok, false);
  assert.match(applied.error, /重新预览/);
  assert.equal((await state()).tabs[x].workspaceId, null);
  assert.deepEqual(await members(), baseline);

  const invalid = await send('EXECUTE_WORKSPACE_CLEANUP', { ...loose, tabIds: [staleId],
    aiActions: { [staleId]: 'close' } });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /缺少页面网址/);
  const readLogs = () => options.run(async () => {
    const get = req => new Promise(resolve => { req.onsuccess = () => resolve(req.result); });
    const db = await get(indexedDB.open('tabspace-diagnostics'));
    const rows = await get(db.transaction('events').objectStore('events').getAll());
    db.close();
    return rows;
  });
  const logs = await until(async () => {
    const rows = await readLogs();
    return rows.some(r => r.failed && r.reason?.includes('缺少页面网址')) && rows;
  }, 'diagnostic reason for stale cleanup');
  for (const action of ['AI 整理预览', 'AI 清扫预览', 'AI 整理未分组', 'AI 清扫执行']) {
    assert.ok(logs.some(r => r.action === action && r.failed && r.trace && logs.some(start =>
      start.action === action && start.run === r.run && start.trace === r.trace && start.phase === '收到')), action);
  }
  const has = (action, phase, reason) => {
    const row = logs.find(r => r.action === action && r.phase === phase && (!reason || reason.test(r.reason)));
    assert.ok(row, [action, phase, reason].join(' '));
    return row;
  };
  assert.ok(logs.every(r => Buffer.byteLength(JSON.stringify(r)) <= 500));
  const consent = has('AI 整理预览', '等待授权');
  assert.ok(!consent.failed && !consent.warning);
  assert.ok(has('AI 整理预览', '校验', /未配置密钥/).failed);
  assert.ok(has('AI 整理预览', '完成', /全部被过滤/).warning);
  assert.ok(has('AI 整理预览', '解析响应', /分组结构无效/).failed);
  const stale = has('AI 整理工作区', '核对预览', /预览已失效/);
  assert.ok(stale.failed);
  assert.match(stale.detail, /页面或布局变化/);
  assert.ok(has('AI 清扫预览', '模型请求', /网络请求失败/).failed);
  assert.ok(has('AI 清扫预览', '模型请求', /请求超时/).failed);
  assert.match(has('AI 整理预览', '模型请求', /请求超时/).detail, /等待响应头超时/);
  assert.ok(has('AI 清扫预览', '解析响应', /AI 响应为空/).failed);
  assert.ok(has('AI 清扫预览', '解析响应', /AI 响应格式无效/).failed);
  assert.ok(has('AI 清扫预览', '解析响应', /清扫建议结构无效/).failed);
  for (const code of ['401 · 密钥无效','402 · 余额不足','403 · 访问被拒绝','429 · 请求限流','503 · AI 服务异常']) {
    const failure = has('AI 清扫预览', '模型请求', new RegExp('HTTP ' + code));
    assert.ok(failure.failed && failure.durationMs >= 0);
    assert.ok(logs.some(r => r.run === failure.run && r.trace === failure.trace && r.phase === '读取页面'));
  }
  const blocked = has('AI 清扫执行', '核对预览', /浏览器.*固定/);
  assert.match(blocked.detail, /所选 2.*关闭0/);
  const appliedCleanup = has('AI 清扫执行', '完成');
  const batch = logs.filter(r => r.run === appliedCleanup.run && r.trace === appliedCleanup.trace);
  assert.match(batch.find(r => r.phase === '收到').detail, /未分组.*所选 2/);
  assert.match(appliedCleanup.detail, /所选 2.*剩余 0.*关闭2/);
  assert.ok(!batch.some(r => r.phase === '保存链接'));
  assert.ok(batch.some(r => r.phase === '关闭标签' && /实际关闭 2\/2/.test(r.detail)));
  console.log('PASS diagnostic stages', stale, blocked, has('AI 清扫预览', '模型请求', /429/));
  assert.doesNotMatch(JSON.stringify(logs), /Useful material|Read later|Reference|Requirement|private123|do-not-send|private-server-detail|plan\.test|Summary of|Renamed|active-topic|completed-private/);
  const backup = (await ok('EXPORT_SNAPSHOT_BACKUP')).data;
  assert.doesNotMatch(JSON.stringify(backup), /do-not-send|aiPlanningStatsV1|aiPageContextV1|aiPlanningConsentV1/);
  assert.deepEqual(await members(), baseline);
  console.log('PASS delayed response, renamed destination, rejection traces, log and backup redaction');

  // Chrome can remove the first page and then reject the rest of a batch.
  const p = await add('PartialA'), q = await add('PartialB');
  await panel.cdp('Page.bringToFront');
  await worker.run(() => {
    const remove = chrome.tabs.remove.bind(chrome.tabs);
    chrome.tabs.remove = async ids => {
      chrome.tabs.remove = remove;
      await remove(ids[0]);
      throw new Error('private-server-detail');
    };
  });
  const partial = await send('EXECUTE_WORKSPACE_CLEANUP', { ...loose, tabIds: [p,q],
    expectedUrls: { [p]:pageUrl('PartialA'), [q]:pageUrl('PartialB') }, aiActions:{[p]:'close',[q]:'close'} });
  assert.ok(!partial.ok && partial.closedCount === 1, JSON.stringify(partial));
  const failure = await until(async () => (await readLogs()).find(r =>
    r.action === 'AI 清扫执行' && r.failed && r.phase === '关闭标签'), 'partial close failure');
  assert.match(failure.detail, /所选 2.*剩余 1.*关闭1/);
  assert.doesNotMatch(JSON.stringify(await readLogs()), /PartialA|PartialB|plan\.test|private-server-detail/);
  await until(() => worker.run(async () => [
    ...globalThis.analyticsBatches.flatMap(body => body.batch),
    ...((await chrome.storage.local.get('twigdesk_analytics_queue_v1')).twigdesk_analytics_queue_v1 ?? []),
  ].some(({ event, properties }) => event === 'operation_failed' && properties.operation === 'cleanup_apply'
    && properties.partial && properties.closed_bucket === '1-3')), 'partial cleanup metric');
  console.log('PASS partial cleanup diagnostic', failure);

  // Mix local URL matches with two distinct login URLs and legacy model wording.
  const review = (await ok('CREATE_WORKSPACE', { name: '清扫测试' })).workspace.id;
  const older = await add('Mail', review);
  const latest = await add('Mail', review);
  await add('Project', review);
  const project = await add('Project', review);
  await ok('CREATE_WORKSPACE_TAB', { workspaceId: review });
  await add('SSO-A', review, undefined, 'account.test');
  await add('SSO-B', review, undefined, 'account.test');
  await mock({ suggestions: [
    { tabId: 1, action: 'close', reason: 'SSO 登录检查中转页，已完成跳转' },
    { tabId: 2, action: 'close', reason: '与标签17重复的 SSO 登录检查中转页' },
  ] });
  await panel.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await openMenu('#ws-card-' + review + ' [aria-label="整理工作区"]');
  await click(menu + ' .ws-organize-row:nth-child(2) .popover-item');
  await present('.ai-choice');
  assert.deepEqual((await calls()).at(-1).tabs.map(t => t.title), ['SSO-A', 'SSO-B']);
  assert.deepEqual(await panel.run(() => [...document.querySelectorAll('.ai-choice-reason')].map(el => el.textContent)),
    ['重复页面 · 保留最近访问', '重复页面 · 保留最近访问', '空白页', '登录中转页 · 已完成跳转', '疑似重复 · 登录中转页']);
  await click('.ai-cleanup-select-all');
  await inspect('cleanup-reasons');
  await click('.ai-plan-dialog .smart-dialog-button');
  await until(async () => !(await state()).tabs[older], 'close older copy');
  const remaining = Object.values((await state()).tabs).filter(t => t.workspaceId === review);
  assert.deepEqual(remaining.map(t => t.tabId), [latest, project]);
  console.log('PASS local keepers survive select-all, AI login reasons have no internal numbers');
} catch (e) {
  if (panel) {
    console.error(await panel.run(() => document.body.innerText.slice(-600)).catch(() => null));
    await writeFile(join(tmpdir(), 'tabspace-plan-failure.png'), Buffer.from((await panel.cdp('Page.captureScreenshot')).data,'base64'));
  }
  throw e;
} finally {
  await browser?.close();
  server.close();
  await rm(profile, { recursive:true, force:true });
}
