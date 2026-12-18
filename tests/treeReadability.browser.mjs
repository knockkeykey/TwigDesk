// Run after npm run build, passing Chrome for Testing. Uses a disposable profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';
import { launchExtension, until, clickElement } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-reading-'));
const vite = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' });
let browser;
try {
  await vite.listen();
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile);
  const options = await browser.page('options.html');
  await until(() => options.run(() => !!document.querySelector('#ai-titles input[type=checkbox]')), 'title settings ready');
  assert.equal(await options.run(() => document.querySelectorAll('#ai-titles .title-source-group [aria-checked=true]').length), 10);
  assert.equal(await options.run(() => document.querySelector('[aria-label="智能精简网页标题"]')), null);
  const url = vite.resolvedUrls.local[0] + 'tests/fixtures/treeLayout.html';
  const { targetId } = await browser.cdp('Target.createTarget', { url });
  const page = await browser.attach(targetId);
  const { run, cdp } = page;
  await until(() => run(() => !!document.querySelector('#tab-row-108')).catch(() => false), 'fixture');
  const move = (x, y) => cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  const capture = async name => {
    if (!process.env.TREE_SCREENSHOTS) return;
    await mkdir(process.env.TREE_SCREENSHOTS, { recursive: true });
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(process.env.TREE_SCREENSHOTS, name + '.png'), Buffer.from(data, 'base64'));
  };
  const originalUrl = 'https://www.github.com/Ciao1019/ArcMD?q=%E6%B5%8B%E8%AF%95&next=a%2Fb#part';
  await run(url => {
    treeReview.updateNode(100, { autoTreeColor: 'green' });
    treeReview.updateNode(101, { discarded: true, positionPinned: true });
    treeReview.updateNode(108, { title: 'Ciao1019/ArcMD: Proof that native apps can be fast · GitHub',
      url, windowId: 1, tagEmoji: 'fire' });
  }, originalUrl);
  const measure = () => run(() => {
    const rows = [...document.querySelectorAll('.tab-row')];
    return rows.map(row => {
      const title = row.querySelector('.tab-title').getBoundingClientRect();
      const tag = row.querySelector('.tab-tag-wrap')?.getBoundingClientRect();
      const emoji = row.querySelector('.tab-emoji')?.getBoundingClientRect();
      const actions = row.querySelector('.tab-hover-actions-inner').getBoundingClientRect();
      const icon = row.querySelector('.tab-favicon, .tab-favicon-fallback').getBoundingClientRect();
      const box = row.getBoundingClientRect();
      const more = row.querySelector('[aria-label="更多操作"]').getBoundingClientRect();
      const close = row.querySelector('.tab-quick-close').getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(row).columnGap);
      return { x: box.left, height: box.height, left: title.left, width: title.width, tag: tag?.width || 0,
        emoji: emoji?.left, emojiSpace: emoji ? emoji.width + gap : 0,
        trailing: emoji ? actions.right + gap === emoji.left && emoji.right <= box.right : true,
        clear: tag?.width ? icon.right + gap === tag.left && tag.right + gap === title.left
          : icon.right + gap === title.left,
        more: more.left, close: close.left, inBounds: box.right <= innerWidth };
    });
  });
  for (const width of [200, 220, 260, 320, 420]) {
    await move(2, 1);
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 520, deviceScaleFactor: 2, mobile: false });
    await run(w => treeReview.setWidth(w - 16), width);
    const before = await measure();
    assert.ok(before.every(row => row.width >= 60 && row.inBounds && row.clear), JSON.stringify(before));
    assert.equal(before[0].tag > 0, width - 16 > 260);
    assert.equal(before[8].tag > 0, width - 16 - (before[8].x - before[0].x) > 260);
    assert.ok(before[8].emoji > 0 && before[8].trailing, 'emoji stays after the actions even when the label is hidden');
    assert.equal(before[0].close > 0, width - 16 > 190);
    assert.ok(before.every(row => row.more + row.emojiSpace === before[0].more &&
      (row.close ? row.close + row.emojiSpace : 0) === before[0].close),
      'only the trailing emoji offsets the action columns');
    await move(before[1].left + 2, 60);
    await until(() => run(() => document.querySelector('#tab-row-101').matches(':hover')), 'hover pinned row');
    const pinned = (await measure())[1];
    assert.equal(pinned.more, before[0].more);
    assert.equal(pinned.close, before[0].close);
    assert.ok(await run(() => {
      const row = document.querySelector('#tab-row-101');
      const buttons = row.querySelector('.tab-hover-actions-inner').getBoundingClientRect();
      return [...row.querySelectorAll('.tab-position-pin, .tab-window-badge')].every(badge =>
        badge.getBoundingClientRect().right <= buttons.left);
    }), 'status badges stay to the left of actions');
    if (width === 420) {
      await delay(180);
      await capture('pinned');
    }
    assert.equal(before[0].height, 35);
    assert.equal(before[8].height, 33);
    assert.ok(before[8].x - before[0].x <= 40);
    assert.deepEqual(before.slice(0, 4).map(row => row.x - before[0].x), [0, 10, 20, 30]);
    const [x, y] = await run(() => {
      const title = document.querySelector('#tab-row-108 .tab-title');
      const rect = title.getBoundingClientRect();
      return [rect.x + 6, rect.y + 6];
    });
    assert.equal(await run(() => document.querySelector('#tab-row-108 .tab-title').textContent), 'Ciao1019/ArcMD: Proof that native apps can be fast · GitHub');
    await move(x, y);
    await delay(220);
    assert.equal(await run(() => !!document.querySelector('[role=tooltip]')), false);
    assert.deepEqual(await measure(), before, 'fixed title and tag geometry');
    await until(() => run(() => !!document.querySelector('[role=tooltip]')), 'details');
    const tooltip = await run(() => {
      const popup = document.querySelector('[role=tooltip]');
      const r = popup.getBoundingClientRect();
      return { text: popup.textContent, path: popup.querySelector('.tab-details-path').textContent.split(' › ').length,
        fits: r.x >= 0 && r.y >= 0 && r.right <= innerWidth && r.bottom <= innerHeight };
    });
    assert.ok(tooltip.fits && tooltip.path === 8 && tooltip.text.includes('标签：代码') &&
      tooltip.text.includes('Ciao1019/ArcMD:') && tooltip.text.includes('github.com/Ciao1019/ArcMD'), JSON.stringify(tooltip));
    // Keep both clipboard paths in memory, including the fallback after permission denial.
    if ([220, 260, 320].includes(width)) {
      assert.ok(tooltip.text.includes('q=测试'));
      const copied = await run(async w => {
        const writes = [];
        const button = document.querySelector('.tab-details-url-bar');
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => {
          if (w !== 220) throw new Error('clipboard unavailable');
          writes.push(text);
        } } });
        document.execCommand = command => {
          if (command !== 'copy') throw new Error('unexpected clipboard action');
          writes.push(document.activeElement.value);
          return w === 260;
        };
        const before = treeReview.messages.length;
        button.click();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return { writes, label: button.ariaLabel, leaked: !!document.querySelector('textarea[readonly]'),
          actions: treeReview.messages.length - before };
      }, width);
      assert.deepEqual(copied, { writes: [originalUrl], label: width === 320 ? '复制链接' : '已复制链接',
        leaked: false, actions: 0 });
    }
    if (width === 420) {
      assert.ok(await run(() => document.querySelector('#tab-row-108 .tab-emoji img')?.naturalWidth > 0));
      await delay(180);
      await capture('deep');
    }
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await until(() => run(() => !document.querySelector('[role=tooltip]')), 'escape');
    await move(2, 1);
    await run(() => document.querySelector('#tab-row-101').focus());
    assert.ok(await run(() => document.querySelector('#tab-row-101').matches(':focus-visible')));
    assert.deepEqual((await measure())[1], pinned, 'keyboard focus and hover reserve the same space');
    await run(() => document.activeElement.blur());
  }
  const activeActions = () => run(() => {
    const row = document.querySelector('#tab-row-108.is-active');
    return {
      focused: row === document.activeElement,
      visibility: getComputedStyle(row.querySelector('.tab-hover-actions')).visibility,
      masked: getComputedStyle(row.querySelector('.tab-title')).maskImage !== 'none',
    };
  });
  await clickElement(page, '#tab-row-108 .tab-title');
  assert.deepEqual(await activeActions(), { focused: true, visibility: 'visible', masked: true });
  await move(2, 1);
  await delay(200);
  assert.deepEqual(await activeActions(), { focused: true, visibility: 'hidden', masked: false },
    'Mouse focus alone must not obscure the active title');
  // Exercise the compressed gutter using the actual fifth ancestor's x position.
  const promoted = await run(async () => {
    const row = document.getElementById('tab-row-108');
    const clientX = document.getElementById('tab-row-105').getBoundingClientRect().left + 1;
    const clientY = row.getBoundingClientRect().top + 14;
    const dataTransfer = new DataTransfer();
    const drag = (el, type) => el.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, dataTransfer, clientX, clientY,
    }));
    drag(row, 'dragstart');
    const deadline = performance.now() + 2000;
    while (!row.parentElement.querySelector('.tab-row-drag-gutter')) {
      if (performance.now() > deadline) throw new Error('Outdent gutter did not mount');
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
    const gutter = row.parentElement.querySelector('.tab-row-drag-gutter');
    drag(gutter, 'dragover');
    drag(gutter, 'drop');
    drag(row, 'dragend');
    return treeReview.messages.at(-1);
  });
  assert.equal(promoted.type, 'MOVE_TAB');
  assert.equal(promoted.targetParentTabId, 104);
  assert.equal(promoted.referenceTabId, 105);
  await run(() => {
    treeReview.reset(3);
    document.documentElement.dataset.theme = 'light';
    document.getElementById('review').dataset.wsColor = 'blue';
    const nodes = treeReview.getNodes();
    for (const node of nodes) Object.assign(node, { windowId: 1, autoTag: null, audible: false });
    treeReview.updateNode(100, { title: '收到 2 封新邮件', autoTreeColor: 'green' });
    treeReview.updateNode(101, { title: '应该是颜值最高最流畅的 Markdown 编辑器' });
    treeReview.updateNode(102, { title: 'Ciao1019/ArcMD: Proof that native apps can be fast · GitHub',
      url: 'https://github.com/Ciao1019/ArcMD', manualTag: { label: '代码', tone: 'medium' } });
    treeReview.updateNode(103, { title: 'ArcMD · 开源本地 Markdown 编辑器', tagEmoji: 'eyes' });
    treeReview.updateNode(200, { title: '镜头运动标注分镜提示词 - Google 搜索', url: 'https://www.google.com/search?q=storyboard' });
  });
  await until(() => run(() => !document.querySelector('#tab-row-108, .tree-list.is-removing')), 'short tree');
  assert.equal(await run(() => document.querySelector('#tab-row-200 .tab-title').textContent), '镜头运动标注分镜提示词 - Google 搜索');
  const short = await measure();
  assert.ok(short.every(row => row.clear && row.more + row.emojiSpace === short[0].more &&
    row.close + row.emojiSpace === short[0].close));
  assert.ok(short[3].trailing && short[3].emoji > 0, 'emoji-only row leaves the title next to the favicon');
  assert.ok(short[2].tag && !short[3].tag);
  await move(short[2].left + 6, 86);
  if (process.env.TREE_SCREENSHOTS) {
    await delay(180);
    await capture('left-tags');
  }
  await until(() => run(() => document.querySelector('[role=tooltip] strong')?.textContent.startsWith('Ciao1019')), 'repository title');
  await delay(180);
  await capture('hover');
  await move(2, 1);
  await run(() => treeReview.reset(24));
  await until(() => run(() => !!document.querySelector('#tab-row-124') && !document.querySelector('.tree-list.is-removing')), '25 levels');
  const deep = await measure();
  assert.ok(deep[24].x - deep[0].x <= 40);
  assert.ok(await run(() => [...document.querySelectorAll('.tree-children')].every(group => {
    const toggle = group.parentElement.querySelector('.tab-chevron').getBoundingClientRect();
    const row = group.querySelector('.tab-row');
    const elbow = getComputedStyle(row, '::before');
    const axis = row.getBoundingClientRect().left + parseFloat(elbow.left) + .5;
    return Math.abs(axis - toggle.left - toggle.width / 2) < .5;
  })), 'rounded guides stay on their parent axes');
  console.log('PASS title switch, deep tree, left tags, action alignment, URL details and clipboard success/fallback/failure at 200/220/260/320/420');
} finally {
  await browser?.close({ graceful: false });
  await vite.close();
  await rm(profile, { recursive: true, force: true });
}
