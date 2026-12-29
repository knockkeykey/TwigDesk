// npm run build && node tests/recentVisits.browser.mjs "<Chrome for Testing executable>"
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const executable = process.argv[2] || process.env.CHROME_BIN;
assert.ok(executable, 'Provide a Chrome for Testing executable, or set CHROME_BIN');
const profile = await mkdtemp(join(tmpdir(), 'tabspace-visits-'));
const fixture = await dailyPages();
let browser;
try {
  browser = await launchExtension(executable, profile, ['--window-size=1240,910', '--disable-audio-output', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding']);
  const panel = await browser.page('sidepanel.html');
  const send = async (type, data = {}) => {
    const result = await panel.run(msg => chrome.runtime.sendMessage(msg), { type, ...data });
    assert.ok(result.ok, result.error || type);
    return result;
  };
  const width = value => panel.cdp('Emulation.setDeviceMetricsOverride',
    { width: value, height: 620, deviceScaleFactor: 2, mobile: false });
  const visible = selector => until(() => panel.run(sel => !!document.querySelector(sel), selector), selector);
  const marker = (id, rank) => `[data-visit-id="${id}"][data-rank="${rank}"]`;
  const expectRanks = async (first, second, view = panel) => {
    for (const selector of [marker(first, 1), marker(second, 2)]) {
      await until(() => view.run(sel => !!document.querySelector(sel), selector), selector);
    }
    assert.equal(await view.run(() => document.querySelectorAll('.tab-visit-ripple').length), 0);
  };
  const checkTrail = async (dark = false) => {
    await visible('.visit-link[data-rank="2"]');
    const lines = await panel.run(() => [1, 2].map(rank => {
      const line = document.querySelector(`.visit-link[data-rank="${rank}"]`);
      const point = document.querySelector(`.visit-point[data-rank="${rank}"]`);
      const row = document.getElementById('tab-row-' + point.dataset.visitId);
      const center = el => el.getBoundingClientRect().top + el.offsetHeight / 2;
      const style = getComputedStyle(line);
      const dot = getComputedStyle(point.querySelector('.visit-dot'));
      return { stroke: style.stroke, dash: style.strokeDasharray, width: style.strokeWidth,
        fill: dot.backgroundColor, border: dot.borderTopColor, style: dot.borderTopStyle,
        size: dot.width, aligned: Math.abs(center(point) - center(row)) < 1 };
    }));
    assert.deepEqual(lines.map(l => l.dash), ['4px, 4.5px', '0px, 4px']);
    assert.deepEqual(lines.map(l => l.width), ['1.2px', '1.2px']);
    assert.deepEqual(lines.map(l => l.size), ['6px', '6px']);
    const current = await panel.run(() => {
      const dot = getComputedStyle(document.querySelector('.visit-point[data-rank="0"] .visit-dot'));
      return { size: dot.width, style: dot.borderTopStyle, fill: dot.backgroundColor };
    });
    assert.deepEqual(current, { size: '8px', style: 'none', fill: lines[0].stroke }, 'current tab is a solid dot');
    assert.deepEqual(lines.map(l => l.stroke), dark
      ? ['rgb(121, 181, 255)', 'rgb(72, 107, 153)'] : ['rgb(37, 100, 204)', 'rgb(151, 185, 236)']);
    assert.ok(lines.every(line => line.aligned && line.style === 'solid' &&
      line.border === line.stroke && line.fill !== line.border), 'past visits are hollow rings matching their lines');
  };
  const capture = async (name, view = panel) => {
    if (!process.env.TRAIL_PREVIEW) return;
    await view.run(async () => {
      const animations = document.getAnimations().filter(a => a.animationName === 'draw-visit-path');
      await Promise.allSettled(animations.map(a => a.finished));
    });
    const { data } = await view.cdp('Page.captureScreenshot');
    await writeFile(join(process.env.TRAIL_PREVIEW, name + '.png'), Buffer.from(data, 'base64'));
  };
  await width(360);
  await panel.cdp('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'no-preference' },
  ] });
  const { workspace } = await send('CREATE_WORKSPACE', { name: '最近访问', color: 'pink' });
  const ids = [];
  for (const name of ['reference', 'design', 'notes']) {
    const { tabId } = name === 'notes'
      ? await send('CREATE_SIBLING_TAB', { sourceTabId: ids[0] })
      : await send('CREATE_WORKSPACE_TAB', { workspaceId: workspace.id });
    await panel.run((id, url) => chrome.tabs.update(id, { url }), tabId, fixture.url(name));
    await until(() => panel.run(async id => (await chrome.tabs.get(id)).status === 'complete', tabId), name);
    ids.push(tabId);
  }
  const [a, b, c] = ids;
  const activate = async id => {
    await panel.run(id => chrome.tabs.update(id, { active: true }), id);
    await visible(`#tab-row-${id}.is-active`);
  };
  for (const id of [a, b, c]) await activate(id);
  await expectRanks(b, a);
  await activate(b);
  await expectRanks(c, a);
  await panel.cdp('Page.bringToFront');
  await expectRanks(b, c);
  await checkTrail();
  assert.equal(await panel.run(() => document.querySelectorAll('.visit-reveal').length), 2);
  await capture('light');

  // Exercise real chrome.tabs audible events without sending sound to the system.
  const target = (await browser.targets()).find(t => t.url === fixture.url('design'));
  const audioPage = await browser.attach(target.targetId);
  await activate(b);
  await audioPage.run(async () => {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const volume = context.createGain();
    volume.gain.value = 0.01;
    oscillator.frequency.value = 2;
    oscillator.connect(volume).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 30);
    await context.resume();
  });
  await visible(`#tab-row-${b}.is-audible .tab-audio-wave-bg`);
  await panel.cdp('Page.bringToFront');
  await expectRanks(b, c);
  const playing = () => panel.run(id => document.querySelector('#tab-row-' + id + ' .tab-audio-wave-bg')
    ?.getAnimations({ subtree: true }).some(a => a.animationName?.startsWith('tabAudioWaveFlow')), b);
  assert.ok(await playing());
  await checkTrail();
  await capture('audio');
  await panel.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await capture('audio-dark');
  await panel.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await activate(c);
  await panel.cdp('Page.bringToFront');
  await expectRanks(c, b);
  assert.ok(await playing());
  await checkTrail();
  await capture('audio-older');
  await activate(b);
  await panel.cdp('Page.bringToFront');
  await expectRanks(b, c);
  await panel.run(id => chrome.tabs.update(id, { muted: true }), b);
  await visible(`#tab-row-${b}:not(.is-audible)`);
  await checkTrail();
  const layout = async enabled => {
    const snapshots = [];
    for (const size of [260, 300, 301, 360]) {
      await width(size);
      const padding = size <= 300 ? 6 : 12;
      if (enabled) {
        await until(() => panel.run(() => {
          const content = document.querySelector('.sp-content');
          const right = content.getBoundingClientRect().left + content.clientWidth;
          const markers = [...document.querySelectorAll('.visit-point, .visit-arrow')];
          const lines = [...document.querySelectorAll('.visit-link')];
          const controls = [...content.querySelectorAll('.tab-hover-actions, .ws-header-right, .ungrouped-actions')];
          return markers.length === 3 && lines.length === 2 &&
            markers.every(el => {
              const rect = el.getBoundingClientRect();
              return rect.right <= right && controls.every(control => {
                const box = control.getBoundingClientRect();
                return box.bottom <= rect.top || box.top >= rect.bottom || box.right <= rect.left;
              });
            }) && lines.every(el => {
              const rect = el.getBoundingClientRect();
              return rect.left >= right - Math.max(7, parseFloat(getComputedStyle(content).paddingRight)) &&
                rect.right + parseFloat(getComputedStyle(el).strokeWidth) / 2 <= right;
            });
        }), 'trail clears actions and scrollbar at ' + size);
      }
      const snapshot = await panel.run(() => {
        const content = document.querySelector('.sp-content');
        const style = getComputedStyle(content);
        const boxes = [...content.querySelectorAll('.ws-card, .ungrouped-card, .tab-row, .tab-title, .tab-hover-actions button')]
          .map(el => {
            const { left, width } = el.getBoundingClientRect();
            return [left, width];
          });
        return { padding: [parseFloat(style.paddingLeft), parseFloat(style.paddingRight)], boxes };
      });
      assert.deepEqual(snapshot.padding, [padding, padding]);
      assert.ok(snapshot.boxes.length);
      snapshots.push(snapshot);
      if (size === 260 || size === 360) await capture(`layout-${size}-${enabled ? 'on' : 'off'}`);
    }
    return snapshots;
  };
  const toggle = `#ws-card-${workspace.id} .ws-collapse-btn`;
  await clickElement(panel, toggle);
  const merged = '.visit-point[data-rank="1"][aria-label*="上上次访问"]';
  await visible(merged);
  await width(260);
  await until(() => panel.run(sel => {
    const node = document.querySelector(sel)?.getBoundingClientRect();
    const header = document.querySelector('.ws-card .ws-header').getBoundingClientRect();
    return node && Math.abs(node.y + node.height / 2 - header.y - header.height / 2) < 1 &&
      Math.abs(node.x + node.width / 2 - header.right) < 2;
  }, merged), 'collapsed history merges at the workspace header');
  await capture('folded');
  await clickElement(panel, merged);
  await expectRanks(b, c);
  await until(() => panel.run(() => document.querySelector('.ws-card .collapsible-panel')?.dataset.state === 'open'), 'expand from node');
  await checkTrail();
  await panel.cdp('Emulation.setEmulatedMedia', { features: [
    { name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' },
  ] });
  await width(360);
  await capture('dark');
  await checkTrail(true);
  assert.equal(await panel.run(() => getComputedStyle(document.querySelector('.visit-reveal')).animationName), 'none');
  await panel.run(id => chrome.tabs.remove(id), b);
  await expectRanks(c, a);
  await clickElement(panel, '.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'reference' });
  await visible('.sp-search-clear');
  await visible(marker(a, 2));
  await until(() => panel.run(() => !document.querySelector('[data-visit-id][data-rank="1"], .visit-link')), 'filtered ranks do not shift');
  await clickElement(panel, '.sp-search-clear');
  await expectRanks(c, a);
  const other = await panel.run(() => chrome.windows.create({ url: 'about:blank', focused: false }));
  // Each window now owns its own panel. Open a real second dock and verify
  // that neither its active page nor its visit history leaks into the first.
  const secondOpen = await panel.cdp('Runtime.evaluate', {
    expression: `chrome.sidePanel.open({windowId:${other.id}})`, userGesture: true, awaitPromise: true,
  });
  assert.equal(secondOpen.exceptionDetails, undefined);
  const otherTarget = await until(async () => (await browser.targets()).find(t =>
    t.targetId !== panel.targetId && t.url.endsWith('/sidepanel.html')), 'second window panel');
  const otherPanel = await browser.attach(otherTarget.targetId);
  const otherIds = [];
  for (const name of ['one', 'two', 'three']) {
    const { id } = await panel.run((windowId, url) => chrome.tabs.create({ windowId, url, active: true }),
      other.id, fixture.url(name));
    await until(() => otherPanel.run(id => !!document.querySelector('#tab-row-' + id + '.is-active'), id), 'active tab in second window');
    assert.equal(await panel.run(id => !!document.getElementById('tab-row-' + id), id), false);
    otherIds.push(id);
  }
  await expectRanks(otherIds[1], otherIds[0], otherPanel);
  await clickElement(otherPanel, '.ungrouped-title');
  await until(() => otherPanel.run(() => !!document.querySelector('.visit-point[data-rank="0"][aria-label*="上上次访问"]')), 'merged visits in second window');
  await expectRanks(c, a);
  await panel.run(id => chrome.windows.remove(id), other.id);
  const options = await browser.page('options.html#appearance');
  const setting = '[role="switch"][aria-label="右侧访问轨迹"]';
  const rail = '[role="switch"][aria-label="左侧来源轨道"]';
  const checkSwitch = async (selector, enabled) => {
    await until(() => options.run((sel, on) => {
      const control = document.querySelector(sel);
      const row = control?.closest('.opt-slider-row');
      return control?.getAttribute('aria-checked') === String(on) &&
        row.querySelector('input').disabled === !on && (on || row.querySelector('.opt-reset-btn').disabled);
    }, selector, enabled), selector + ' enabled=' + enabled);
  };
  await checkSwitch(setting, true);
  await checkSwitch(rail, true);
  await capture('appearance', options);
  await expectRanks((await panel.run(() => chrome.tabs.getCurrent())).id, c);
  // Keep resize frames running in the fixture while the options tab is active.
  await panel.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  const before = await layout(true);
  await clickElement(options, setting);
  await until(() => panel.run(() => !document.querySelector('.visit-trail')), 'trail disabled');
  await checkSwitch(setting, false);
  await checkSwitch(rail, true);
  const after = await layout(false);
  await panel.cdp('Emulation.setFocusEmulationEnabled', { enabled: false });
  assert.deepEqual(before, after, 'trail preserves card, tab, title and control positions and widths');
  await until(() => panel.run(async () => (await chrome.storage.local.get('tabspace_state_v1'))
    .tabspace_state_v1?.settings.recentVisitRipples === false), 'setting persisted');
  await clickElement(options, setting);
  await expectRanks((await panel.run(() => chrome.tabs.getCurrent())).id, c);
  const link = `.tab-origin-links g[data-source-tab="${a}"][data-target-tab="${c}"]`;
  await visible(link);
  // Chrome can hide the options target after the panel's focus override is removed.
  await options.cdp('Emulation.setFocusEmulationEnabled', { enabled: true });
  await clickElement(options, 'input[aria-label="左侧来源轨道深浅"]');
  await until(() => panel.run(() => getComputedStyle(document.querySelector('.origin-track')).opacity === '0.5'), 'rail opacity');
  await clickElement(options, rail);
  await checkSwitch(rail, false);
  await until(() => panel.run(() => !document.querySelector('.tab-origin-links') &&
    !!document.querySelector('.visit-trail')), 'only visit trail visible');
  const sourceMouse = type => panel.run((id, type) => {
    document.getElementById('tab-row-' + id).dispatchEvent(new MouseEvent(type, { bubbles: true }));
  }, a, type);
  await sourceMouse('mouseover');
  await capture('rail-off', options);
  await clickElement(options, setting);
  await until(() => panel.run(() => !document.querySelector('.tab-origin-links, .visit-trail')), 'both hidden');
  assert.equal(await panel.run(() => document.querySelectorAll('.is-origin-related').length), 0);
  await sourceMouse('mouseout');
  const previousLoad = await options.run(() => performance.timeOrigin);
  await options.cdp('Page.reload');
  await until(() => options.run(start => performance.timeOrigin !== start &&
    document.readyState === 'complete', previousLoad).catch(() => false), 'options reload');
  await checkSwitch(rail, false);
  await checkSwitch(setting, false);
  await clickElement(options, rail);
  await visible(link);
  assert.equal(await panel.run(() => !!document.querySelector('.visit-trail')), false);
  assert.equal(await panel.run(() => getComputedStyle(document.querySelector('.origin-track')).opacity), '0.5');
  await sourceMouse('mouseover');
  await visible(link + '.is-highlighted');
  await clickElement(options, setting);
  await visible('.visit-trail');
  await visible(link);
  console.log('Passed independent visit and origin switches, reload and retained opacity');
  await options.cdp('Emulation.setFocusEmulationEnabled', { enabled: false });
  // Also exercise native side-panel geometry while real browser tabs change.
  const windowId = await options.run(async () => (await chrome.windows.getCurrent()).id);
  const opened = await options.cdp('Runtime.evaluate', {
    expression: `chrome.sidePanel.open({windowId:${windowId}})`, userGesture: true, awaitPromise: true,
  });
  assert.equal(opened.exceptionDetails, undefined);
  const targetPanel = await until(async () => (await browser.targets()).find(t =>
    t.targetId !== panel.targetId && t.url.endsWith('/sidepanel.html')), 'native side panel');
  const docked = await browser.attach(targetPanel.targetId);
  const onPanel = selector => until(() => docked.run(sel => !!document.querySelector(sel), selector), selector);
  const { workspace: second } = await send('CREATE_WORKSPACE', { name: '视频创作', color: 'purple' });
  const { tabId: d } = await send('CREATE_WORKSPACE_TAB', { workspaceId: second.id });
  await panel.run((id, url) => chrome.tabs.update(id, { url }), d, fixture.url('soundtrack'));
  const checkReturn = async outer => {
    await until(() => docked.run(rank => {
      const link = r => document.querySelector(`.visit-link[data-rank="${r}"]`)?.getBoundingClientRect();
      const long = link(rank), short = link(3 - rank);
      const middle = document.querySelector(`.visit-point[data-rank="${rank === 1 ? 2 : 0}"] .visit-dot`)?.getBoundingClientRect();
      return long && short && middle && long.height > short.height &&
        long.right > short.right && long.right - 0.7 > middle.right + 1 &&
        long.right + 0.7 <= document.querySelector('.sp-content').clientWidth;
    }, outer), 'long link clears the middle node and scrollbar, outer rank ' + outer);
  };
  // Current above older above previous: the dark line must bypass the older dot.
  for (const id of [c, d, a]) await activate(id);
  await onPanel('.visit-point' + marker(a, 0));
  await onPanel('.visit-point' + marker(c, 2));
  await checkReturn(1);
  await capture('return', docked);
  await docked.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  const resizeDocked = width => docked.cdp('Emulation.setDeviceMetricsOverride',
    { width, height: 620, deviceScaleFactor: 2, mobile: false });
  await resizeDocked(360);
  await checkReturn(1);
  await capture('return-light', docked);
  await resizeDocked(260);
  await checkReturn(1);
  // Reverse which endpoint is in the middle so the dotted line moves outside.
  for (const id of [a, d, c]) await activate(id);
  await onPanel('.visit-point' + marker(c, 0));
  await onPanel('.visit-point' + marker(d, 1));
  await onPanel('.visit-point' + marker(a, 2));
  await checkReturn(2);
  await docked.cdp('Emulation.clearDeviceMetricsOverride');
  await docked.cdp('Emulation.setEmulatedMedia', { features: [] });
  await checkReturn(2);
  await capture('docked', docked);
  // Clearing emulated metrics can leave the previous SVG geometry for one resize frame.
  // Aim only once the actual pointer target stays aligned with its row.
  let previous;
  const pointer = await until(async () => {
    const point = await docked.run((sel, id) => {
      const button = document.querySelector(sel);
      const row = document.getElementById('tab-row-' + id);
      if (!button || !row) return null;
      const box = button.getBoundingClientRect();
      const anchor = row.getBoundingClientRect();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      if (Math.abs(y - anchor.y - anchor.height / 2) > 1 ||
          !button.contains(document.elementFromPoint(x, y))) return null;
      return { x, y };
    }, '.visit-point' + marker(d, 1), d);
    const stable = point && previous?.x === point.x && previous.y === point.y;
    previous = point;
    return stable && point;
  }, 'stable previous-visit hit area after resizing');
  await docked.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pointer });
  await onPanel('.visit-tip');
  assert.match(await docked.run(() => document.querySelector('.visit-tip').textContent), /^上次访问/);
  await clickElement(docked, marker(d, 1));
  await onPanel(`#tab-row-${d}.is-active`);
  await onPanel(marker(c, 1));

  await send('MOVE_TAB', { tabId: c, targetWorkspaceId: workspace.id, targetParentTabId: a });
  await send('TOGGLE_TAB_COLLAPSE', { tabId: a });
  await onPanel(merged);
  await clickElement(docked, merged);
  await onPanel(`#tab-row-${c}`);
  await onPanel(marker(a, 2));
  assert.ok((await send('GET_STATE')).state.tabs[d].active, 'expansion does not activate a hidden tab');

  // Let the expansion's own locate/scroll finish before resizing the viewport.
  await until(() => docked.run(() => !document.querySelector('.locate-pulse')), 'end of expansion pulse');
  // Place the fold at the previous row even when toolbar or tree density changes.
  await resizeDocked(360);
  const fold = await docked.run(id => {
    const row = document.getElementById('tab-row-' + id);
    return Math.floor(row.getBoundingClientRect().top + row.closest('.sp-content').scrollTop);
  }, c);
  await docked.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: fold, deviceScaleFactor: 2, mobile: false });
  await docked.run(() => { document.querySelector('.sp-content').scrollTop = 0; });
  await onPanel('.visit-arrow' + marker(d, 0));
  await onPanel('.visit-arrow' + marker(c, 1));
  await capture('offscreen', docked);
  await clickElement(docked, '.visit-arrow' + marker(c, 1));
  await onPanel('.visit-point' + marker(c, 1));
  assert.ok((await send('GET_STATE')).state.tabs[d].active, 'edge arrow scrolls without switching tabs');
  await docked.cdp('Emulation.clearDeviceMetricsOverride');
  await activate(c);
  await activate(a);
  await send('TOGGLE_TAB_COLLAPSE', { tabId: a });
  const parent = '.visit-point' + marker(a, 0) + '[aria-label*="上次访问"]';
  await onPanel(parent);
  await clickElement(docked, parent);
  await onPanel(`#tab-row-${c}`);
  await onPanel(marker(c, 1));
  assert.ok((await send('GET_STATE')).state.tabs[a].active, 'merged current parent reveals its previous child');
  console.log('Passed docked panel, cross-workspace links, hover and click, folded tree, offscreen arrows');
  console.log('Passed two-tone dashed trail, live audio, mute, folding, narrow layout, reduced motion, close promotion, search, windows and settings');
} finally {
  await browser?.close();
  await fixture.close();
  await rm(profile, { recursive: true, force: true });
}
