// After npm run build: CHROME_BIN=... node tests/panelColumns.browser.mjs
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-columns-'));
const vite = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
let browser;
try {
  await vite.listen();
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile);
  const url = vite.resolvedUrls.local[0] + 'tests/fixtures/panelOrder.html';
  const { targetId } = await browser.cdp('Target.createTarget', { url });
  const { run, cdp } = await browser.attach(targetId);
  const resize = (width, height = 720) =>
    cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
  const settle = () =>
    run(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  const capture = async name => {
    const dir = process.env.COLUMNS_SCREENSHOTS;
    if (!dir) return;
    await mkdir(dir, { recursive: true });
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(dir, name + '.png'), Buffer.from(data, 'base64'));
  };

  await resize(420);
  await until(() => run(() => !!document.querySelector('#ws-card-a')).catch(() => false), 'panel loaded');

  // Seed 11 collapsed workspaces + ungrouped (12 cards total, matching screenshot density)
  await run(() => {
    const root = document.querySelector('#root');
    root.style.width = '100%';
    root.style.height = '100vh';
    const state = panelReview.getState();
    const baseWs = state.workspaces[0];
    const baseTab = state.tabs[1];
    const names = [
      ['ws1', '选题', 'purple', 4],
      ['ws2', 'video', 'green', 18],
      ['ws3', '房间等级扩级', 'blue', 1],
      ['ws4', '4fun-挚友', 'purple', 17],
      ['ws5', 'hapi-AI客服二期', 'red', 38],
      ['ws6', '哔哩哔哩', 'pink', 13],
      ['ws7', 'IOS-AI客服', 'purple', 1],
      ['ws8', '设计参考', 'pink', 21],
      ['ws9', '代码仓库', 'purple', 8],
      ['ws10', '换日志上报', 'orange', 12],
      ['ws11', '资产发放', 'teal', 12],
    ];
    state.workspaces = names.map(([id, name, color]) => ({
      ...baseWs,
      id,
      name,
      color,
      windowId: 1,
      collapsed: true,
      activeTab: 'tree',
      todos: [],
      dividers: [],
      rootOrder: [],
    }));
    state.panelOrder = [
      ...state.workspaces.map(({ id }) => ({ kind: 'workspace', id })),
      { kind: 'ungrouped', id: 'ungrouped' },
    ];
    state.expandedWorkspaceIds = [];
    const tabs = {};
    let tabId = 1;
    for (const [wsId, name, , count] of names) {
      for (let i = 0; i < count; i++) {
        tabs[tabId] = {
          ...baseTab,
          tabId,
          workspaceId: wsId,
          windowId: 1,
          parentTabId: null,
          title: `${name} 页面 ${i + 1}`,
          order: tabId,
          active: tabId === 1,
        };
        tabId++;
      }
    }
    for (let i = 0; i < 6; i++) {
      tabs[tabId] = {
        ...baseTab,
        tabId,
        workspaceId: null,
        windowId: 1,
        parentTabId: null,
        title: `未分组页面 ${i + 1}`,
        order: tabId,
        active: false,
      };
      tabId++;
    }
    state.tabs = tabs;
    panelReview.resetState(state);
  });

  // The outgoing cards disappear before the staggered entry transforms finish.
  // Counting rounded x positions during that overlap creates phantom columns.
  await until(() => run(() => {
    const cards = [...document.querySelectorAll('.ws-card, .ungrouped-card')];
    return cards.length === 12 && cards.every(card => card.getAnimations().every(animation =>
      animation.effect?.getTiming().iterations === Infinity || (!animation.pending && animation.playState !== 'running')));
  }), '12 cards with entry animations complete');

  // 1. Verify column counts across widths
  for (const [width, expectedCols] of [[420, 1], [640, 2], [920, 3], [1180, 4]]) {
    await resize(width);
    await until(
      () => run(cols => Number(document.querySelector('.sp-content')?.dataset.columns) === cols, expectedCols),
      `${expectedCols} cols at ${width}px`,
      2000,
    );
    await settle();
    const metrics = await run(() => {
      const content = document.querySelector('.sp-content');
      const cols = document.querySelectorAll('.sp-column').length;
      const cards = [...content.querySelectorAll('.ws-card, .ungrouped-card')];
      const overflow = content.scrollWidth > content.clientWidth;
      const distinctX = new Set(cards.map(el => Math.round(el.getBoundingClientRect().left))).size;
      return {
        dataCols: Number(content.dataset.columns),
        domCols: cols,
        distinctX,
        overflow,
      };
    });
    assert.equal(metrics.dataCols, expectedCols);
    assert.equal(metrics.distinctX, expectedCols);
    assert.equal(metrics.domCols, expectedCols === 1 ? 0 : expectedCols);
    assert.equal(metrics.overflow, false, `no horizontal overflow at ${width}px`);
    if (width === 640 || width === 920) await capture(`collapsed-${width}`);
  }
  console.log('PASS: adaptive 1/2/3/4 columns across widths with zero overflow');

  // 2. Expand a tall workspace in 3-column mode: sibling columns stay compact and sticky header pins
  await resize(920, 620);
  await until(() => run(() => Number(document.querySelector('.sp-content')?.dataset.columns) === 3), '3 cols');
  await run(() => {
    document.querySelector('#ws-card-ws5 .ws-collapse-btn').click();
  });
  await until(
    () => run(() => !!document.querySelector('#ws-card-ws5 > .collapsible-panel[data-state="open"] .tab-row')),
    'ws5 expanded',
  );
  await settle();
  await capture('expanded-920');

  const packCheck = await run(() => {
    const ws1 = document.querySelector('#ws-card-ws1').getBoundingClientRect();
    const ws4 = document.querySelector('#ws-card-ws4').getBoundingClientRect();
    const ws7 = document.querySelector('#ws-card-ws7').getBoundingClientRect();
    const ws5 = document.querySelector('#ws-card-ws5').getBoundingClientRect();
    return {
      col0Gap1: Math.round(ws4.top - ws1.bottom),
      col0Gap2: Math.round(ws7.top - ws4.bottom),
      ws5Height: Math.round(ws5.height),
    };
  });
  assert.ok(packCheck.ws5Height > 400, `ws5 should be tall, got ${packCheck.ws5Height}`);
  assert.ok(packCheck.col0Gap1 <= 10 && packCheck.col0Gap2 <= 10, `col 0 stays tightly packed: ${JSON.stringify(packCheck)}`);

  // Scroll into ws5 and verify its sticky header pins cleanly at top: 0 within its column
  await run(() => {
    const content = document.querySelector('.sp-content');
    const card = document.querySelector('#ws-card-ws5');
    content.scrollTop = card.offsetTop + 320;
  });
  await settle();
  const stickyMetrics = await run(() => {
    const panel = document.querySelector('.sp-content').getBoundingClientRect();
    const card = document.querySelector('#ws-card-ws5');
    const head = card.querySelector('.ws-header').getBoundingClientRect();
    return {
      topDelta: Math.abs(head.top - panel.top),
      widthDelta: Math.abs(head.width - card.getBoundingClientRect().width),
    };
  });
  assert.ok(stickyMetrics.topDelta < 1, `sticky header pinned at top: ${JSON.stringify(stickyMetrics)}`);
  assert.ok(stickyMetrics.widthDelta <= 2, `sticky header matches column width: ${JSON.stringify(stickyMetrics)}`);
  console.log('PASS: expanded card packs neighboring columns cleanly and sticky heading works');

  // Collapse ws5 back and scroll to top
  await run(() => {
    document.querySelector('.sp-content').scrollTop = 0;
    document.querySelector('#ws-card-ws5 .ws-collapse-btn').click();
  });
  await until(() => run(() => !document.querySelector('#ws-card-ws5 .tab-row')), 'ws5 folded');
  await settle();

  // 3. 2D drag-and-drop reordering across columns (ws1 in Col 0 -> ws2 in Col 1)
  const centerOf = selector =>
    run(sel => {
      const r = document.querySelector(sel).getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, selector);
  const mouse = (type, pos) =>
    cdp('Input.dispatchMouseEvent', {
      type,
      ...pos,
      button: 'left',
      buttons: type === 'mouseReleased' ? 0 : 1,
      clickCount: 1,
    });

  const from = await centerOf('#ws-card-ws1 .ws-title');
  const to = await centerOf('#ws-card-ws2 .ws-title');
  await mouse('mousePressed', from);
  await mouse('mouseMoved', { x: from.x + 12, y: from.y });
  await until(() => run(() => !!document.querySelector('.panel-drag-preview')), 'drag preview visible');
  await mouse('mouseMoved', to);
  await delay(260);
  await mouse('mouseReleased', to);
  await until(
    () =>
      run(() => {
        const order = panelReview.getState().panelOrder.slice(0, 3).map(r => r.id);
        return order[0] === 'ws2' && order[1] === 'ws1' && order[2] === 'ws3';
      }),
    'ws1 moved to column 1 (index 1)',
    2000,
  );
  console.log('PASS: 2D cross-column drag-and-drop reorder works');

  // 4. Search narrowing to 1 result falls back to 1 full-width column, clearing restores 3 columns
  await run(() => {
    const input = document.querySelector('.sp-search-input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '代码仓库');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await until(
    () =>
      run(() => {
        const content = document.querySelector('.sp-content');
        return content.querySelectorAll('.ws-card, .ungrouped-card').length === 1 && Number(content.dataset.columns) === 1;
      }),
    'single search result uses 1 full-width column',
    2000,
  );
  await run(() => {
    const input = document.querySelector('.sp-search-input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await until(
    () => run(() => Number(document.querySelector('.sp-content')?.dataset.columns) === 3),
    'clearing search restores 3 columns',
    2000,
  );
  console.log('PASS: search narrows to 1 column and restores multi-column on clear');
} finally {
  await browser?.close();
  await vite.close();
  await rm(profile, { recursive: true, force: true });
}
