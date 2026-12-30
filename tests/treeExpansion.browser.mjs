// Build first. Uses a disposable profile so the user's tabs and settings stay untouched.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-tree-expansion-'));
const executable = process.argv[2] || process.env.CHROME_BIN;
let browser;

try {
  browser = await launchExtension(executable, profile, ['--window-size=1280,920', '--disable-backgrounding-occluded-windows', '--disable-background-timer-throttling', '--disable-renderer-backgrounding']);
  const panel = await browser.page('sidepanel.html', { keepVisible: true });
  await panel.cdp('Emulation.setDeviceMetricsOverride', {
    width: 360,
    height: 540,
    deviceScaleFactor: 1,
    mobile: false,
  });

  const send = async (type, data = {}) => {
    const result = await panel.run(msg => chrome.runtime.sendMessage(msg), { type, ...data });
    assert.ok(result.ok, result.error || type);
    return result;
  };

  const waitSettled = async () => {
    await panel.cdp('Page.bringToFront');
    await until(
      () =>
        panel.run(
          () => !document.querySelector('.tree-children:is([data-state=opening], [data-state=closing])')
        ),
      'tree children animations settle'
    );
  };

  // Build one workspace with a tall Tree A (14 children, exceeding BATCH_ROW_THRESHOLD),
  // a standalone tab, and Tree B (5 children) below it, with maxExpandedTrees = 1.
  const state0 = (await send('GET_STATE')).state;
  await send('UPDATE_SETTINGS', {
    settings: { ...state0.settings, limitExpandedTrees: true, maxExpandedTrees: 1 },
  });

  const wsRes = await send('CREATE_WORKSPACE', { name: '树展开测试', withNewTab: false });
  const wsId = wsRes.workspace.id;
  const rootA = (await send('CREATE_VIRTUAL_TAB', { workspaceId: wsId, title: '树 A', placement: { mode: 'root' } })).tabId;
  let deepChildInA;
  for (let i = 0; i < 14; i++) {
    const created = await send('CREATE_CHILD_TAB', { parentTabId: rootA });
    if (i === 5) deepChildInA = created.tabId;
  }
  await send('CREATE_WORKSPACE_TAB', { workspaceId: wsId });
  const rootB = (await send('CREATE_VIRTUAL_TAB', { workspaceId: wsId, title: '树 B', placement: { mode: 'root' } })).tabId;
  for (let i = 0; i < 5; i++) {
    await send('CREATE_CHILD_TAB', { parentTabId: rootB });
  }

  // Collapse other workspaces so our test workspace owns the viewport cleanly.
  await send('SET_ALL_WORKSPACES_COLLAPSED', { collapsed: true });
  await send('UPDATE_WORKSPACE', { workspaceId: wsId, patch: { collapsed: false } });
  await panel.cdp('Page.bringToFront');
  await until(
    () =>
      panel.run(
        id =>
          !document.querySelector('.collapsible-panel:is([data-state=opening], [data-state=closing])') &&
          Boolean(document.getElementById('tab-row-' + id)),
        rootA
      ),
    'workspace opened'
  );
  await waitSettled();

  // Currently rootB is expanded (newest) and rootA is auto-collapsed (limit = 1).
  const initialState = (await send('GET_STATE')).state;
  assert.equal(initialState.tabs[rootA].collapsed, true, 'rootA should be auto-collapsed');
  assert.equal(initialState.tabs[rootB].collapsed, false, 'rootB should stay expanded');

  // 1. Expand tall Tree A while Tree B auto-collapses: verify smooth height animation,
  //    simultaneous closing of Tree B, and NO batch opacity blink on .tree-list.
  const observeSwitch = async (openId, autoCloseId) => {
    await panel.run((oId, cId) => {
      const openBranch = document.getElementById('tab-row-' + oId).closest('.tree-branch');
      const closeBranch = document.getElementById('tab-row-' + cId).closest('.tree-branch');
      const treeList = openBranch.closest('.tree-list');
      const openHeights = [];
      const closeHeights = [];
      let durations;
      let sawSimultaneous = false;
      let treeListBlinked = false;
      let running = true;
      const sample = () => {
        if (!running) return;
        const openPanel = openBranch.querySelector(':scope > .tree-children');
        const closePanel = closeBranch.querySelector(':scope > .tree-children');
        if (openPanel) openHeights.push(openPanel.getBoundingClientRect().height);
        if (closePanel) closeHeights.push(closePanel.getBoundingClientRect().height);
        if (openPanel?.dataset.state === 'opening' && closePanel?.dataset.state === 'closing') {
          sawSimultaneous = true;
          durations ??= [openPanel, closePanel].map(el => el.getAnimations().map(a => a.effect.getTiming().duration));
        }
        if (treeList.getAnimations().length > 0) treeListBlinked = true;
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
      window.__finishTreeSwitch = () => {
        running = false;
        return { openHeights, closeHeights, sawSimultaneous, treeListBlinked, durations };
      };
    }, openId, autoCloseId);

    await panel.cdp('Page.bringToFront');
    await clickElement(panel, `#tab-row-${openId} .tab-chevron`);
    await until(
      () =>
        panel.run(
          (oId, cId) =>
            document.querySelector(`#tab-row-${oId} .tab-chevron`)?.getAttribute('aria-expanded') === 'true' &&
            document.querySelector(`#tab-row-${cId} .tab-chevron`)?.getAttribute('aria-expanded') === 'false',
          openId,
          autoCloseId
        ),
      'tree switch committed'
    );
    await waitSettled();
    return panel.run(() => window.__finishTreeSwitch());
  };

  const expandA = await observeSwitch(rootA, rootB);
  assert.deepEqual(expandA.durations, [[260, 260], [260, 260]]);
  assert.equal(expandA.treeListBlinked, false, 'tree-list must not fall back to opacity blink');
  assert.equal(expandA.sawSimultaneous, true, 'expanding A and auto-collapsing B should animate together');
  const maxOpenA = Math.max(...expandA.openHeights);
  assert.ok(
    expandA.openHeights.some(h => h > 10 && h < maxOpenA * 0.85),
    'tall tree A should animate smoothly through intermediate heights: ' + JSON.stringify(expandA.openHeights)
  );
  const maxCloseB = Math.max(...expandA.closeHeights);
  assert.ok(
    expandA.closeHeights.some(h => h > 5 && h < maxCloseB * 0.85),
    'auto-collapsed tree B should fold smoothly: ' + JSON.stringify(expandA.closeHeights)
  );
  console.log('PASS tall tree expand + simultaneous auto-collapse animate smoothly without opacity blink');

  const options = await browser.page('options.html#appearance', { keepVisible: true });
  await until(() => options.run(() => !!document.querySelector('.motion-tools select')), 'motion controls ready');
  const speeds = async () => (await send('GET_STATE')).state.settings;
  const chooseAction = opening => options.run(open => {
    const select = document.querySelector('.motion-tools select');
    select.value = open ? 'treeExpand' : 'treeCollapse';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }, opening);
  const adjust = async (opening, key, value) => {
    const label = opening ? '树展开动画速度' : '树收起动画速度';
    const field = opening ? 'treeExpandSpeed' : 'treeCollapseSpeed';
    const slider = `input[aria-label="${label}"]`;
    const sample = `.tree-sample[data-opening="${opening}"] .sample-children`;
    await options.cdp('Page.bringToFront');
    await chooseAction(opening);
    await until(() => options.run(sel => !!document.querySelector(sel)?.offsetWidth, slider), label);
    await options.run(sel => document.querySelector(sel).focus(), slider);
    for (const type of ['keyDown', 'keyUp']) {
      await options.cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: key === 'Home' ? 36 : 35 });
    }
    const checkPreview = async () => {
      const timings = await options.run(sel => document.querySelector(sel).getAnimations().map(a => ({
        duration: a.effect.getTiming().duration,
        heights: a.effect.getKeyframes().map(frame => frame.height).filter(Boolean),
      })), sample);
      assert.equal(timings.length, 2);
      assert.ok(timings.every(t => Math.abs(t.duration - 26000 / value) < 0.01));
      const heights = timings.find(t => t.heights.length).heights.map(parseFloat);
      assert.equal(heights[0] < heights[1], opening);
    };
    await checkPreview();
    await until(async () => (await speeds())[field] === value, 'saved ' + label);
    await clickElement(options, `button[aria-label="重播${opening ? '树展开' : '树收起'}动画"]`);
    await checkPreview();
  };
  await adjust(true, 'End', 300);
  await adjust(false, 'Home', 25);
  await options.cdp('Page.reload');
  await until(() => options.run(() => document.querySelector('input[aria-label="关闭标签页动画速度"]')?.value === '100')
    .catch(() => false), 'persisted close speed');
  for (const opening of [true, false]) {
    await chooseAction(opening);
    await until(() => options.run(value => document.querySelector('#motion input[type=range]')?.value === value,
      opening ? '300' : '25'), 'independent persisted motion speeds');
  }
  await panel.cdp('Page.bringToFront');
  console.log('PASS independent speeds, preview directions, replay and settings reload');

  // 2. Scroll down to rootB below tall rootA and click rootB: verify rootB stays in view
  //    (no jumping off-screen above/below) while rootA folds above it.
  await panel.run(id => {
    const scroller = document.querySelector('.sp-content');
    const row = document.getElementById('tab-row-' + id);
    row.scrollIntoView({ block: 'center', behavior: 'instant' });
    return scroller.scrollTop;
  }, rootB);

  const expandB = await observeSwitch(rootB, rootA);
  assert.ok(expandB.durations[0].every(ms => Math.abs(ms - 260 / 3) < 0.01));
  assert.deepEqual(expandB.durations[1], [1040, 1040]);
  assert.equal(expandB.sawSimultaneous, true, 'expanding B should simultaneously fold A above it');
  const posB = await panel.run(id => {
    const scroller = document.querySelector('.sp-content');
    const row = document.getElementById('tab-row-' + id);
    const sRect = scroller.getBoundingClientRect();
    const rRect = row.getBoundingClientRect();
    return { top: rRect.top - sRect.top, bottom: rRect.bottom - sRect.top, height: sRect.height };
  }, rootB);
  assert.ok(
    posB.top >= 30 && posB.bottom <= posB.height,
    'clicked tree B should stay comfortably visible after tall tree A folds above it: ' + JSON.stringify(posB)
  );
  console.log('PASS scrolled-down tree B stays visible in viewport when tall tree A auto-collapses above');

  // 3. Mid-animation rapid reversal on rootB (close -> open mid-flight).
  const reversed = await panel.run(async id => {
    const btn = document.querySelector(`#tab-row-${id} .tab-chevron`);
    const branch = btn.closest('.tree-branch');
    const panelEl = () => branch.querySelector(':scope > .tree-children');
    const h = () => panelEl()?.getBoundingClientRect().height ?? 0;
    const initial = h();
    btn.click();
    const deadline = performance.now() + 2000;
    const wait = async fn => {
      while (!fn()) {
        if (performance.now() > deadline) throw new Error('reversal timed out');
        await new Promise(requestAnimationFrame);
      }
    };
    await wait(() => panelEl()?.dataset.state === 'closing' && h() < initial - 15 && h() > 15);
    const midClose = h();
    btn.click();
    await wait(() => panelEl()?.dataset.state === 'opening' && h() > midClose + 10);
    return { initial, midClose, afterReverse: h() };
  }, rootB);
  assert.ok(
    reversed.midClose < reversed.initial && reversed.afterReverse > reversed.midClose,
    'rapid toggle should reverse smoothly mid-flight: ' + JSON.stringify(reversed)
  );
  await waitSettled();
  console.log('PASS mid-animation rapid reversal preserves smooth in-flight geometry');

  // 4. LOCATE_ACTIVE_TAB inside auto-collapsed Tree A must expand Tree A and fold Tree B.
  await panel.run(id => chrome.tabs.update(id, { active: true }), deepChildInA);
  const locateRes = await send('LOCATE_ACTIVE_TAB');
  assert.equal(locateRes.tabId, deepChildInA);
  await waitSettled();
  const locatedState = (await send('GET_STATE')).state;
  assert.equal(locatedState.tabs[rootA].collapsed, false, 'LOCATE_ACTIVE_TAB should expand collapsed rootA');
  assert.equal(locatedState.tabs[rootB].collapsed, true, 'limit=1 should auto-collapse rootB after locate');
  assert.equal(
    await panel.run(id => Boolean(document.getElementById('tab-row-' + id)), deepChildInA),
    true,
    'located child tab row must be mounted and visible'
  );
  const readParentChildViewport = ({ parentId, childId }) => {
    const content = document.querySelector('.sp-content');
    const parent = document.getElementById('tab-row-' + parentId);
    const child = document.getElementById('tab-row-' + childId);
    const card = child?.closest('.ws-card, .ungrouped-card');
    const header = card?.querySelector(':scope > .ws-header:not(.widget-header), :scope > .ungrouped-header');
    if (!content || !parent || !child) return null;
    const contentRect = content.getBoundingClientRect();
    const headerRect = header?.getBoundingClientRect();
    const visibleTop = Math.max(contentRect.top, headerRect?.bottom ?? contentRect.top);
    const visibleBottom = contentRect.bottom;
    const parentRect = parent.getBoundingClientRect();
    const childRect = child.getBoundingClientRect();
    return {
      parentVisible: parentRect.top >= visibleTop - 1 && parentRect.bottom <= visibleBottom + 1,
      childVisible: childRect.top >= visibleTop - 1 && childRect.bottom <= visibleBottom + 1,
      parentTop: parentRect.top,
      childBottom: childRect.bottom,
      visibleTop,
      visibleBottom,
    };
  };
  await until(
    () => panel.run(readParentChildViewport, { parentId: rootA, childId: deepChildInA })
      .then(viewport => viewport?.parentVisible && viewport?.childVisible),
    'active child and parent rows visible together'
  );
  const parentChildViewport = await panel.run(readParentChildViewport, { parentId: rootA, childId: deepChildInA });
  assert.ok(parentChildViewport?.parentVisible, 'active child locate must keep its parent row visible when both fit');
  assert.ok(parentChildViewport?.childVisible, 'active child locate must keep the child row fully visible');
  console.log('PASS LOCATE_ACTIVE_TAB expands auto-collapsed root tree and reveals active child');

  // 5. Reduced motion: settles immediately without height animation.
  await panel.cdp('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  });
  await clickElement(panel, `#tab-row-${rootB} .tab-chevron`);
  await until(
    () =>
      panel.run(
        id =>
          document.querySelector(`#tab-row-${id} .tab-chevron`)?.getAttribute('aria-expanded') === 'true',
        rootB
      ),
    'reduced motion expand'
  );
  assert.equal(
    await panel.run(() => Boolean(document.querySelector('.tree-children:is([data-state=opening], [data-state=closing])'))),
    false,
    'reduced motion should not leave height panels animating'
  );
  console.log('PASS reduced motion settles cleanly without spatial height animation');
  await options.cdp('Page.bringToFront');
  for (const direction of ['展开', '收起']) {
    await chooseAction(direction === '展开');
    await clickElement(options, `[aria-label="恢复树${direction}动画速度默认值"]`);
  }
  await until(async () => {
    const settings = await speeds();
    return settings.treeExpandSpeed === 100 && settings.treeCollapseSpeed === 100;
  }, 'tree speeds restored');
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
