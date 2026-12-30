// After npm run build: CHROME_BIN=... node tests/stickyHeadings.browser.mjs
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { launchExtension, settledRect, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-sticky-'));
const vite = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
let browser;
try {
  await vite.listen();
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile);
  const url = vite.resolvedUrls.local[0] + 'tests/fixtures/panelOrder.html';
  const { targetId } = await browser.cdp('Target.createTarget', { url });
  const page = await browser.attach(targetId);
  const { run, cdp } = page;
  const resize = width => cdp('Emulation.setDeviceMetricsOverride', { width, height: 560, deviceScaleFactor: 1, mobile: false });
  await resize(351);
  await until(() => run(() => !!document.querySelector('#tab-row-3')).catch(() => false), 'panel');
  await run(() => {
    document.querySelector('#root').style.width = '100%';
    const state = panelReview.getState();
    state.workspaces[0].name = 'AI 工具研究与开发';
    for (let i = 4; i <= 93; i++) {
      const tab = state.tabs[i <= 33 ? 1 : i <= 63 ? 2 : 3];
      state.tabs[i] = { ...tab, active: false, tabId: i, order: i, title: '标签 ' + i };
    }
    panelReview.resetState(state);
  });
  await until(() => run(() => document.querySelectorAll('.tab-row').length === 93), 'long lists');
  const settle = () => run(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
  const scroll = async (selector, offset) => {
    await run((sel, dy) => {
      document.querySelector('.sp-content').scrollTop = document.querySelector(sel).offsetTop + dy;
    }, selector, offset);
    await settle();
  };
  const measure = selector => run(sel => {
    const panel = document.querySelector('.sp-content');
    const card = document.querySelector(sel);
    const head = card.firstElementChild;
    const rect = head.getBoundingClientRect();
    const title = head.querySelector('.ws-title');
    const style = getComputedStyle(head);
    return {
      topRadius: style.borderTopLeftRadius,
      bottomRadii: [style.borderBottomLeftRadius, style.borderBottomRightRadius],
      top: rect.top - panel.getBoundingClientRect().top,
      offset: panel.scrollTop - card.offsetTop,
      shadow: getComputedStyle(head, '::before').boxShadow,
      count: head.querySelector('.ws-count').clientWidth,
      name: title?.clientWidth,
      overflow: panel.scrollWidth > panel.clientWidth,
      hit: [...head.querySelectorAll('button')].every(btn => {
        const r = btn.getBoundingClientRect();
        return btn.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }),
    };
  }, selector);
  const capture = async name => {
    const dir = process.env.STICKY_SCREENSHOTS;
    if (!dir) return;
    await mkdir(dir, { recursive: true });
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(dir, name + '.png'), Buffer.from(data, 'base64'));
  };
  const point = selector => run(sel => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, selector);
  const mouse = (type, pos, clickCount = 1) => cdp('Input.dispatchMouseEvent', {
    type, ...pos, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount,
  });
  const click = async (selector, count = 1) => {
    const pos = await point(selector);
    for (let n = 1; n <= count; n++) {
      await mouse('mousePressed', pos, n);
      await mouse('mouseReleased', pos, n);
    }
  };
  const a = '#ws-card-a', b = '#ws-card-b', u = '#ungrouped-card';
  await scroll(a, 450);
  for (const width of [351, 220, 260, 420]) {
    await resize(width);
    await settledRect(page, a + ' .ws-header');
    const m = await measure(a);
    await capture('pinned-' + width);
    assert.ok(Math.abs(m.top) < 1 && m.hit && !m.overflow && m.name >= 60 && m.count > 0 && m.shadow !== 'none', JSON.stringify(m));
  }
  await resize(351);
  await scroll(b, -24);
  assert.ok((await measure(a)).top < 0 && (await measure(b)).top > 0, 'push off');
  await scroll(b, 120);
  assert.equal((await measure(b)).top, 0);
  for (const sel of [u, a]) {
    await scroll(sel, 460);
    assert.equal((await measure(sel)).top, 0);
    await click(sel + ' .ws-title', 2);
    await until(() => run(() => document.activeElement.matches('.ws-title-input')), 'rename');
    await delay(360);
    assert.equal((await measure(sel)).offset, 460, 'double click did not scroll');
    await run(() => document.activeElement.blur());
    await settle();
    await click(sel + ' .ws-title');
    await until(async () => Math.abs((await measure(sel)).offset) <= 1, 'return to start', 2000);
    await scroll(sel, 460);
    await click(sel + ' .ws-collapse-btn');
    await until(() => run(s => !document.querySelector(s + ' .tab-row'), sel), 'fold');
    const folded = await measure(sel);
    assert.notEqual(folded.topRadius, '0px');
    assert.deepEqual(folded.bottomRadii, [folded.topRadius, folded.topRadius], sel + ' rounded when folded');
    if (sel === a) assert.ok(Math.abs(folded.top) <= 1, JSON.stringify(folded));
    else assert.ok(folded.top >= 0 && folded.hit, 'last card stays accessible at scroll limit');
    await click(sel + ' .ws-collapse-btn');
    await until(() => run(s => !!document.querySelector(s + ' > .collapsible-panel[data-state=open] .tab-row'), sel), 'expand');
    // Let the last scroll update settle before moving to another card.
    await settle();
    assert.deepEqual((await measure(sel)).bottomRadii, ['0px', '0px'], sel + ' flush with expanded body');
  }
  console.log('PASS sticky headings, widths, boundaries, rename, click, fold');
  await scroll(a, 420);
  await click(a + ' [aria-label="更多操作"]');
  await until(() => run(() => !!document.querySelector('.ws-more-menu[data-presence="open"]')), 'menu');
  assert.ok(await run(() => {
    const item = document.querySelector('.ws-more-menu .popover-item');
    const rect = item.getBoundingClientRect();
    return item.contains(document.elementFromPoint(rect.x + 12, rect.y + 10));
  }), 'menu item is clickable');
  // Align the next sticky heading with the toggle, as happens with short cards.
  await run(() => {
    const toggle = document.querySelector('.ws-more-menu [role="switch"]').getBoundingClientRect();
    const next = document.querySelector('#ws-card-b .ws-header').getBoundingClientRect();
    document.querySelector('.sp-content').scrollTop += next.top + next.height / 2 - toggle.top - toggle.height / 2;
  });
  await settle();
  assert.ok(await run(() => {
    const toggle = document.querySelector('.ws-more-menu [role="switch"]');
    const rect = toggle.getBoundingClientRect();
    const next = document.querySelector('#ws-card-b .ws-header').getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    return y > next.top && y < next.bottom && toggle.contains(document.elementFromPoint(rect.right - 16, y));
  }), 'next heading cannot cover the todo toggle');
  await click(a + ' [aria-label="更多操作"]');
  await run(() => {
    document.documentElement.dataset.theme = 'dark';
    const input = document.querySelector('.sp-search-input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '标签');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await until(() => run(() => !document.querySelector('#ws-card-a .ws-header').draggable), 'search');
  await scroll(a, 260);
  assert.equal((await measure(a)).top, 0);
  await until(() => run(() => !document.querySelector('.ws-more-menu')), 'menu closed');
  await capture('search-dark');
  await run(() => document.querySelector('.sp-search-input').dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await until(() => run(() => document.querySelector('#ws-card-a .ws-header').draggable), 'leave search', 2000);

  await run(() => {
    const state = panelReview.getState();
    state.workspaces[0].activeTab = 'todos';
    state.workspaces[0].todos = Array.from({ length: 32 }, (_, i) => ({
      id: String(i), title: '任务 ' + i, completed: false, createdAt: Date.now(),
    }));
    state.workspaces[1].collapsed = true;
    state.widgets = [{ id: 'links', type: 'quickLinks', name: '常用入口', color: 'indigo',
      config: { visibleRows: 2, showLabels: true }, links: [], createdAt: 1, updatedAt: 1 }];
    state.panelOrder.splice(1, 0, { kind: 'widget', id: 'links' });
    panelReview.resetState(state);
  });
  await until(() => run(() => !!document.querySelector('.todo-item') && !!document.querySelector('#widget-card-links')), 'todos and widget');
  await until(() => run(() => !document.querySelector('#ws-card-b > .collapsible-panel')), 'workspace B folded');
  await scroll(a, 360);
  assert.equal((await measure(a)).top, 0);
  await scroll('#widget-card-links', 12);
  assert.ok((await measure(a)).top < -32);
  assert.ok(await run(() => document.querySelector('.widget-header').getBoundingClientRect().top <
    document.querySelector('.sp-content').getBoundingClientRect().top), 'widget scrolls normally');
  await scroll(b, 18);
  assert.ok((await measure(b)).top < -10, 'collapsed card leaves the viewport');

  const lift = async () => {
    await scroll(a, 460);
    const start = await point(a + ' .ws-title');
    await mouse('mousePressed', start);
    await mouse('mouseMoved', { x: start.x, y: start.y + 12 });
    await until(() => run(() => !!document.querySelector('.panel-drag-preview')), 'drag from pinned name');
    await delay(250);
    return start;
  };
  const start = await lift();
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await mouse('mouseReleased', start);
  await delay(350);
  assert.equal((await measure(a)).offset, 460, 'cancel restores previous scroll');
  await lift();
  const end = { x: 120, y: 320 };
  await mouse('mouseMoved', end);
  await delay(280);
  await mouse('mouseReleased', end);
  await until(() => run(() => document.querySelector('.sp-content > section').id === 'widget-card-links'), 'reorder from pinned heading', 2000);
  console.log('PASS menu, search, todos, widgets, drag cancellation and reorder');
} finally {
  await browser?.close();
  await vite.close();
  await rm(profile, { recursive: true, force: true });
}
