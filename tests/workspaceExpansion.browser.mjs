// Build first. The disposable profile keeps the user's tabs and settings untouched.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-expansion-'));
const executable = process.argv[2] || process.env.CHROME_BIN;
const field = '[aria-label="同时展开的工作区上限"]';
const toggle = '[aria-label="限制同时展开的工作区数量"]';
const resetWorkspace = '[aria-label="恢复同时展开的工作区上限默认值"]';
const treeField = '[aria-label="同时展开的树上限"]';
const treeToggle = '[aria-label="限制同时展开的树数量"]';
const resetTree = '[aria-label="恢复同时展开的树上限默认值"]';
let browser;
try {
  browser = await launchExtension(executable, profile, ['--window-size=1280,920', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling', '--disable-renderer-backgrounding']);
  let options = await browser.page('options.html', { keepVisible: true });
  let panel = await browser.page('sidepanel.html', { keepVisible: true });
  const send = async (type, data = {}) => {
    const result = await panel.run(msg => chrome.runtime.sendMessage(msg), { type, ...data });
    assert.ok(result.ok, result.error || type);
    return result;
  };
  const expectOpen = async (names, ungrouped = false) => {
    // Background pages pause animation frames. Wait for the cards to settle
    // before using pointer coordinates for the next toggle.
    await panel.cdp('Page.bringToFront');
    await until(() => panel.run((expected, loose) => {
      if (document.querySelector('.collapsible-panel:is([data-state=opening], [data-state=closing])')) return false;
      if (document.querySelector('#ungrouped-card .ws-collapse-btn')?.ariaExpanded !== String(loose)) return false;
      const cards = [...document.querySelectorAll('.ws-card .ws-collapse-btn[aria-expanded=true]')];
      return cards.map(btn => btn.closest('.ws-card').querySelector('.ws-title').textContent).sort().join('') === expected;
    }, names, ungrouped), 'expanded cards ' + names + ', ungrouped=' + ungrouped);
  };
  const click = async (page, selector) => {
    await page.cdp('Page.bringToFront');
    await clickElement(page, selector);
  };
  const setLimit = async n => {
    await click(options, field);
    await options.run(sel => document.querySelector(sel).select(), field);
    await options.cdp('Input.insertText', { text: String(n) });
    for (const type of ['keyDown', 'keyUp']) await options.cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await until(async () => (await send('GET_STATE')).state.settings.maxExpandedWorkspaces === n, 'limit saved');
  };
  await until(() => options.run(sel => document.querySelector(sel)?.value === '3', field), 'default limit');
  assert.equal(await options.run(sel => document.querySelector(sel)?.disabled, resetWorkspace), true, 'workspace reset disabled at default');
  assert.equal(await options.run(sel => document.querySelector(sel)?.disabled, resetTree), true, 'tree reset disabled at default');
  const visibleSettings = () => options.run(() => ({
    category: document.querySelector('.opt-nav-item[aria-selected=true] .opt-nav-label')?.textContent,
    sections: [...document.querySelectorAll('#opt-panel-settings .opt-cat-panel:not([hidden]) > section')].map(section => section.id),
  }));
  const general = { category: '常规', sections: ['general', 'dedup', 'todo-reminders', 'privacy'] };
  assert.deepEqual(await visibleSettings(), general);
  await click(options, '.opt-nav-item:nth-child(2)');
  assert.deepEqual(await visibleSettings(), { category: '外观与侧边栏', sections: ['appearance', 'motion', 'toolbar', 'tree-colors'] });
  await click(options, '.opt-nav-item:first-child');
  assert.deepEqual(await visibleSettings(), general);
  await panel.cdp('Page.bringToFront');
  const ids = {};
  let originalTab;
  for (const name of 'ABCD') {
    const result = await send('CREATE_WORKSPACE', { name, withNewTab: name === 'A' });
    ids[name] = result.workspace.id;
    if (name === 'A') originalTab = result.tabId;
  }
  const expand = name => click(panel, '#ws-card-' + ids[name] + ' .ws-collapse-btn[aria-expanded=false]');
  await expectOpen('BCD');
  assert.equal(await panel.run(async id => (await chrome.tabs.get(id)).id, originalTab), originalTab);
  assert.equal((await send('GET_STATE')).state.tabs[originalTab].workspaceId, ids.A);
  await panel.run(id => chrome.tabs.update(id, { active: true }), originalTab);
  assert.equal((await send('LOCATE_ACTIVE_TAB')).workspaceId, ids.A);
  await expectOpen('ACD');
  await send('SET_ALL_WORKSPACES_COLLAPSED', { collapsed: true });
  await expectOpen('');
  await send('SET_ALL_WORKSPACES_COLLAPSED', { collapsed: false });
  await expectOpen('BCD');
  await expand('A');
  await expectOpen('ACD');
  await send('UNDO');
  await expectOpen('BCD');
  await send('REDO');
  await expectOpen('ACD');
  await setLimit(2);
  await until(() => options.run(sel => document.querySelector(sel)?.disabled === false, resetWorkspace), 'workspace reset enabled after change');
  await expectOpen('AD');
  await click(options, toggle);
  await until(async () => !(await send('GET_STATE')).state.settings.limitExpandedWorkspaces, 'unlimited mode');
  assert.equal(await options.run(sel => document.querySelector(sel)?.disabled, resetWorkspace), true, 'workspace reset disabled when switch is off');
  await expand('B');
  await expectOpen('ABD');
  await expand('C');
  await expectOpen('ABCD');
  await click(options, toggle);
  await until(() => options.run(sel => document.querySelector(sel)?.disabled === false, resetWorkspace), 'workspace reset re-enabled when switch is on');
  await expectOpen('BC');
  await expand('A');
  await expectOpen('AC');
  await browser.close();
  browser = await launchExtension(executable, profile);
  options = await browser.page('options.html', { keepVisible: true });
  await until(() => options.run(sel => document.querySelector(sel)?.value === '2', field), 'saved limit');
  // Read the restored order before mounting the panel triggers locate-on-open.
  const restored = await options.run(async () => (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).state);
  assert.deepEqual(restored.expandedWorkspaceIds, [ids.C, ids.A]);
  assert.deepEqual(restored.workspaces.filter(w => !w.collapsed).map(w => w.name).sort(), ['A', 'C']);
  panel = await browser.page('sidepanel.html', { keepVisible: true });
  // Both extension pages are ungrouped. Revealing the active one evicts C,
  // then expanding D evicts A, the next oldest card.
  await expectOpen('A', true);
  await expand('D');
  await expectOpen('D', true);
  await setLimit(1);
  await expectOpen('D');
  await expand('C');
  await expectOpen('C');
  const toggleLoose = () => click(panel, '#ungrouped-card .ws-collapse-btn');
  await toggleLoose();
  await expectOpen('', true);
  await send('UNDO');
  await expectOpen('C');
  await send('REDO');
  await expectOpen('', true);
  await expand('A');
  await expectOpen('A');
  await setLimit(2);
  await toggleLoose();
  await expectOpen('A', true);
  await expand('B');
  await expectOpen('B', true);
  await expand('C');
  await expectOpen('BC');
  await setLimit(1);
  await expectOpen('C');
  const { tabId } = await send('CREATE_WORKSPACE_TAB', { workspaceId: null });
  await expectOpen('', true);
  await expand('A');
  await expectOpen('A');
  await panel.run(id => chrome.tabs.update(id, {active: true}), tabId);
  assert.equal((await send('LOCATE_ACTIVE_TAB')).workspaceId, null);
  await expectOpen('', true);
  await toggleLoose();
  await expectOpen('');
  await send('UNDO');
  await expectOpen('', true);
  await expand('C');
  await expectOpen('C');
  console.log('PASS ungrouped shares limits 1 and 2, undo, redo, new tab and locate');
  console.log('PASS workspace limit, oldest first, tab preservation, undo, settings and Chrome restart');

  const resize = height => panel.cdp('Emulation.setDeviceMetricsOverride', { width: 351, height, deviceScaleFactor: 1, mobile: false });
  await resize(400);
  for (const name of 'EFGHIJKLMN') {
    ids[name] = (await send('CREATE_WORKSPACE', { name })).workspace.id;
  }
  for (const [name, count] of [['F', 15], ['G', 4]]) {
    for (let i = 0; i < count; i++) {
      await send('CREATE_VIRTUAL_TAB', { workspaceId: ids[name], title: String(i), placement: { mode: 'root' } });
    }
  }
  await send('SET_ALL_WORKSPACES_COLLAPSED', { collapsed: true });
  await expectOpen('');
  const position = name => panel.run(id => {
    const panel = document.querySelector('.sp-content');
    const card = document.getElementById('ws-card-' + id);
    const top = card.offsetTop - panel.scrollTop;
    return { top, bottom: top + card.offsetHeight, height: panel.clientHeight };
  }, ids[name]);
  // Sample after layout, including frames where only the previous card shrinks.
  const trackToggle = async (name, closing = false) => {
    await panel.run(id => {
      const card = document.getElementById('ws-card-' + id);
      const list = card.parentElement;
      card.addEventListener('click', () => {
        const tops = [];
        const frames = [];
        const sample = () => {
          tops.push(card.offsetTop - list.scrollTop);
          const body = card.querySelector(':scope > .collapsible-panel');
          const motion = body?.getAnimations()[0];
          if (!motion) return;
          frames.push({
            time: motion.currentTime / motion.effect.getTiming().duration,
            top: tops.at(-1),
            visible: Math.min(body.offsetHeight, list.getBoundingClientRect().bottom - body.getBoundingClientRect().top),
            progress: motion.effect.getComputedTiming().progress,
          });
        };
        const observer = new ResizeObserver(sample);
        observer.observe(card);
        if (card.previousElementSibling) observer.observe(card.previousElementSibling);
        sample();
        window.finishMeasurement = () => {
          observer.disconnect();
          sample();
          return { tops, frames };
        };
      }, { once: true });
    }, ids[name]);
    // Keep the heading where expansion left it. The pointer helper would scroll it to the center.
    if (closing) await panel.run(id => document.querySelector('#ws-card-' + id + ' .ws-collapse-btn').click(), ids[name]);
    else await expand(name);
    await expectOpen(closing ? '' : name);
    const { tops, frames: samples } = await panel.run(() => window.finishMeasurement());
    const peak = Math.max(...samples.map(f => f.visible));
    const frames = samples.map(({ time, visible, progress }) => ({
      time,
      height: closing ? 1 - visible / peak : visible / peak,
      progress,
    }));
    assert.ok(frames.every(f => Math.abs(f.height - f.progress) < 0.04),
      'visible height should follow easing throughout ' + (closing ? 'collapse' : 'expansion') + JSON.stringify(frames));
    if (closing) {
      const distance = tops.at(-1) - tops[0];
      assert.ok(distance > 40, 'expected scroll limit to move during collapse: ' + tops);
      assert.ok(samples.every(f => Math.abs(f.top - tops[0] - distance * f.progress) < 3),
        'heading should follow collapse to scroll limit: ' + tops);
    } else {
      assert.ok(tops.every((y, i) => !i || y <= tops[i - 1] + 1), 'heading bounced: ' + tops);
    }
    // Measure the actual layout, not just a declared transition duration.
    assert.ok(frames.some(f => f.time > 0.1 && f.time < 0.4 && f.height < f.time * 0.9),
      'missing smooth ease-in launch: ' + JSON.stringify(frames));
    assert.ok(frames.some(f => f.height > 0.25 && f.height < 0.85), 'missing middle of toggle');
    assert.ok(frames.some(f => f.time > 0.6 && f.time < 0.92 && f.height > f.time * 1.05),
      'missing smooth ease-out stop: ' + JSON.stringify(frames));
    return { ...await position(name), tops };
  };
  // The click helper centers the *folded heading*, leaving too little room for the tree.
  const tall = await trackToggle('F');
  assert.ok(tall.top >= 0 && tall.top <= 16 && tall.bottom > tall.height, JSON.stringify(tall));
  // Leave less than a screenful below F once it folds.
  await resize(680);
  await trackToggle('F', true);
  await resize(400);
  await expand('F');
  await expectOpen('F');
  // Opening G simultaneously removes a screenful of rows above it.
  const short = await trackToggle('G');
  assert.equal(await panel.run(id => !!document.querySelector('#ws-card-' + id + ' > .collapsible-panel'), ids.F), false);
  assert.ok(short.top >= 0 && short.top <= short.height / 4 && short.bottom <= short.height, JSON.stringify(short));
  const visible = await trackToggle('H');
  assert.ok(visible.bottom <= visible.height && visible.tops.every(y => Math.abs(y - visible.top) <= 1),
    'fully visible workspace should stay under the pointer: ' + visible.tops);

  await send('SET_ALL_WORKSPACES_COLLAPSED', { collapsed: true });
  await expectOpen('');
  // Rendering a freshly mounted tree under load used to skip the first frame.
  await panel.cdp('Emulation.setCPUThrottlingRate', { rate: 3 });
  try {
    for (let i = 0; i < 3; i++) {
      await trackToggle('F');
      await click(panel, '#ws-card-' + ids.F + ' .ws-collapse-btn');
      await expectOpen('');
    }
  } finally {
    await panel.cdp('Emulation.setCPUThrottlingRate', { rate: 1 });
  }

  await expand('F');
  const reversed = await panel.run(async id => {
    const card = document.getElementById('ws-card-' + id);
    const button = card.querySelector('.ws-collapse-btn');
    const panelEl = () => card.querySelector(':scope > .collapsible-panel');
    const height = () => panelEl()?.getBoundingClientRect().height ?? 0;
    const deadline = performance.now() + 2000;
    const waitFor = async condition => {
      while (!condition()) {
        if (performance.now() > deadline) throw new Error('workspace did not reverse');
        await new Promise(requestAnimationFrame);
      }
    };
    await waitFor(() => panelEl()?.dataset.state === 'opening' && height() >= 60);
    const openHeight = height();
    button.click();
    await waitFor(() => panelEl()?.dataset.state === 'closing' && height() < openHeight - 10 && height() > 20);
    const closeHeight = height();
    button.click();
    await waitFor(() => panelEl()?.dataset.state === 'opening' && height() > closeHeight + 10);
    return openHeight > 60 && closeHeight < openHeight && closeHeight > 20;
  }, ids.F);
  assert.ok(reversed, 'rapid toggles reverse smoothly from the in-flight height');
  await expectOpen('F');
  await send('SET_ALL_WORKSPACES_COLLAPSED', { collapsed: true });
  await expectOpen('');
  console.log('PASS visible height and scroll easing both ways, repeated expansion under CPU load and mid-animation reversal');

  const manualTop = await panel.run(id => {
    const card = document.getElementById('ws-card-' + id);
    const panel = document.querySelector('.sp-content');
    panel.scrollTop = card.offsetTop - 180;
    card.querySelector('.ws-collapse-btn').click();
    panel.dispatchEvent(new WheelEvent('wheel', { deltaY: 40, bubbles: true }));
    panel.scrollTop += 40;
    return card.offsetTop - panel.scrollTop;
  }, ids.F);
  await expectOpen('F');
  assert.equal((await position('F')).top, manualTop, 'wheel input takes priority');

  await panel.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await expand('G');
  await expectOpen('G');
  await until(async () => {
    const { top, height, bottom } = await position('G');
    return top >= 0 && top <= height / 4 && bottom <= height;
  }, 'workspace positioned without animation');
  console.log('PASS expanded workspace positioning, automatic collapse above, wheel interruption and reduced motion');

  await click(options, '.opt-jump-links a[href="#dedup"]');
  await until(() => options.run(() => location.hash === '#dedup' &&
    document.querySelector('#dedup').getBoundingClientRect().bottom <= innerHeight), 'jump to duplicate tabs');
  const auto = '#dedup [role=switch]';
  const matchOpen = value => `#dedup input[name="dedup-open"][value="${value}"]`;
  const matchCleanup = value => `#organize-rules input[name="dedup-cleanup"][value="${value}"]`;
  const checkRules = async (enabled, open, cleanup) => {
    await until(async () => {
      const settings = (await send('GET_STATE')).state.settings;
      return settings.dedupEnabled === enabled && settings.dedupNormalizeUrl === open &&
        settings.cleanupNormalizeUrl === cleanup;
    }, 'independent duplicate settings saved');
    assert.deepEqual(await options.run(() => [
      document.querySelectorAll('#dedup [role=switch]').length,
      document.querySelector('#dedup [role=switch]').ariaChecked,
      document.querySelector('#dedup [name=dedup-open]:checked')?.value ?? null,
      document.querySelector('#organize-rules [name=dedup-cleanup]:checked')?.value,
    ]), [1, String(enabled), enabled ? (open ? 'normalized' : 'exact') : null, cleanup ? 'normalized' : 'exact']);
  };
  await checkRules(false, true, true);
  await options.run(() => document.querySelector('#dedup summary').click());
  await until(() => options.run(() => document.querySelector('#dedup details')?.open === true), 'open duplicate example');
  const openExample = () => options.run(() => document.querySelector('#dedup [aria-live]').innerText);
  assert.match(await openExample(), /两个标签页都会保留/);
  await click(options, '#opt-tab-organize');
  await options.run(() => document.querySelector('#organize-rules .dedup-example summary').click());
  await until(() => options.run(() => document.querySelector('#organize-rules .dedup-example')?.open === true), 'open cleanup example');
  const cleanupExample = () => options.run(() => document.querySelector('#organize-rules .dedup-example [aria-live]').innerText);
  await click(options, matchCleanup('exact'));
  await checkRules(false, true, false);
  assert.match(await cleanupExample(), /不会列为重复页/);
  await click(options, '#opt-tab-general');
  await click(options, auto);
  await checkRules(true, true, false);
  assert.match(await openExample(), /切回原页/);
  await click(options, matchOpen('exact'));
  await click(options, '#opt-tab-organize');
  await click(options, matchCleanup('normalized'));
  await click(options, '#opt-tab-general');
  await click(options, auto);
  await checkRules(false, false, true);
  await options.cdp('Page.reload');
  await until(() => options.run(() => !!document.querySelector('#dedup details:not([open])')).catch(() => false),
    'duplicate example collapsed after reload');
  await click(options, auto);
  await checkRules(true, false, true);
  await click(options, matchOpen('normalized'));
  await click(options, auto);
  await checkRules(false, true, true);
  console.log('PASS duplicate tab settings, live example and independent rules after reload');

  await click(options, '.opt-jump-links a[href="#general"]');
  await click(options, resetWorkspace);
  await until(async () => (await send('GET_STATE')).state.settings.maxExpandedWorkspaces === 3, 'workspace limit restored to default');
  await until(() => options.run((inputSel, btnSel) =>
    document.querySelector(inputSel)?.value === '3' && document.querySelector(btnSel)?.disabled === true,
    field, resetWorkspace), 'workspace input and reset button reflect default');

  await click(options, treeField);
  await options.run(sel => document.querySelector(sel).select(), treeField);
  await options.cdp('Input.insertText', { text: '1' });
  for (const type of ['keyDown', 'keyUp']) await options.cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await until(async () => (await send('GET_STATE')).state.settings.maxExpandedTrees === 1, 'tree limit saved');
  await until(() => options.run(sel => document.querySelector(sel)?.disabled === false, resetTree), 'tree reset enabled after change');
  await click(options, treeToggle);
  await until(async () => !(await send('GET_STATE')).state.settings.limitExpandedTrees, 'tree limit disabled');
  assert.equal(await options.run(sel => document.querySelector(sel)?.disabled, resetTree), true, 'tree reset disabled when switch is off');
  await click(options, treeToggle);
  await until(() => options.run(sel => document.querySelector(sel)?.disabled === false, resetTree), 'tree reset re-enabled');
  await click(options, resetTree);
  await until(async () => (await send('GET_STATE')).state.settings.maxExpandedTrees === 3, 'tree limit restored to default');
  await until(() => options.run((inputSel, btnSel) =>
    document.querySelector(inputSel)?.value === '3' && document.querySelector(btnSel)?.disabled === true,
    treeField, resetTree), 'tree input and reset button reflect default');
  console.log('PASS restore default buttons for workspace and tree expansion limits');
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
