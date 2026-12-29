// Uses real pointer input. CDP only locates controls in the closed shadow root.
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchExtension, until, clickElement } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-ball-'));
const pages = await dailyPages({
  old: '<rect width="32" height="32" rx="7" fill="#247fea"/><path stroke="white" stroke-width="3" d="M7 9H25M7 16H25M7 23H18"/>',
  design: '<circle cx="16" cy="16" r="16" fill="#9c42e1"/><path fill="white" d="M16 4L27 16 16 28 5 16Z"/>',
  review: '<rect width="32" height="32" rx="8" fill="#0b995c"/><path fill="none" stroke="white" stroke-width="3" d="M13 9L6 16 13 23M19 9L26 16 19 23"/>',
}, await readFile('public/icons/icon-48.png'));
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, [
    '--window-size=1120,800', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
  ]);
  const settings = await browser.page('options.html');
  const { run } = settings;
  const command = async (type, args = {}) => {
    const reply = await run(msg => chrome.runtime.sendMessage(msg), { type, ...args });
    assert.ok(reply?.ok, reply?.error ?? type);
    return reply;
  };
  const state = async () => (await command('GET_STATE')).state;
  const { windowId, other } = await run(async () => ({
    windowId: (await chrome.tabs.getCurrent()).windowId,
    other: (await chrome.windows.create({ type: 'normal', focused: false })).id,
  }));
  const create = async (name, color, win = windowId) =>
    (await command('CREATE_WORKSPACE', { name, color, windowId: win })).workspace.id;
  const a = await create('项目 A', 'green');
  const b = await create('项目 B', 'purple');
  const empty = await create('待读资料', 'orange');
  await create('其他窗口', 'red', other);
  const openTab = async (name, destination, parent = null) => {
    const id = await run(async (windowId, url) => (await chrome.tabs.create({ windowId, url, active: true })).id,
      windowId, pages.url(name));
    await until(async () => (await state()).tabs[id]?.url === pages.url(name), name);
    if ((await state()).tabs[id].workspaceId !== destination || parent !== null)
      await command('MOVE_TAB', { tabId: id, targetWorkspaceId: destination, targetParentTabId: parent });
    return id;
  };
  const anchor = await openTab('anchor', a);
  const old = await openTab('old', b);
  const design = await openTab('design', b, old);
  const review = await openTab('review', b);
  const root = await openTab('article', a, anchor);
  const child = await openTab('child', a, root);
  const leaf = await openTab('leaf', a, child);
  for (const [id, title, tag] of [
    [old, '移动端首页改版需求', '需求'],
    [design, '首页交互与视觉规范', '设计稿'],
    [review, '合并请求 · 导航栏适配', '代码评审'],
    [anchor, '视频选题库'], [root, '本周素材清单'], [child, '录制脚本'], [leaf, '封面参考'],
  ]) {
    await run((tabId, text) => chrome.scripting.executeScript({
      target: { tabId }, func: value => { document.title = value; }, args: [text],
    }), id, title);
    await until(async () => (await state()).tabs[id].title === title, title);
    if (tag) await until(async () => (await state()).tabs[id].favIconUrl?.endsWith('.svg'), 'native favicon for ' + title);
    if (tag) await command('SET_TAB_TAG', { tabId: id, tag: { label: tag, tone: 'soft' } });
  }
  const page = await browser.attach((await browser.targets()).find(t => t.url === pages.url('article')).targetId);
  const bringForward = async target => {
    await run(async articleId => {
      const tab = articleId ? await chrome.tabs.get(articleId) : await chrome.tabs.getCurrent();
      await chrome.windows.update(tab.windowId, { focused: true });
      await chrome.tabs.update(tab.id, { active: true });
    }, target === page ? root : null);
    await target.cdp('Page.bringToFront');
    await until(() => target.run(() => !document.hidden), 'foreground page');
  };
  const front = () => bringForward(page);
  await front();
  const host = '[data-twigdesk-ball]';
  const visible = () => page.run(sel => Boolean(document.querySelector(sel)), host);
  await until(visible, 'ball on ordinary page with side panel closed');
  assert.equal(await page.run(sel => document.querySelector(sel).shadowRoot, host), null);
  const [width, height] = await page.run(() => {
    document.body.style.height = '3000px';
    scrollTo(0, 377);
    return [document.documentElement.clientWidth, innerHeight];
  });
  async function inspect(fn, ...args) {
    const { root } = await page.cdp('DOM.getDocument', { depth: 0 });
    const { nodeId } = await page.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: host });
    if (!nodeId) return null;
    const { node } = await page.cdp('DOM.describeNode', { nodeId, pierce: true });
    const { object } = await page.cdp('DOM.resolveNode', { backendNodeId: node.shadowRoots[0].backendNodeId });
    try {
      const response = await page.cdp('Runtime.callFunctionOn', { objectId: object.objectId,
        functionDeclaration: fn.toString(), arguments: args.map(value => ({ value })), returnByValue: true });
      if (response.exceptionDetails) throw new Error(response.result.description);
      return response.result.value;
    } finally { await page.cdp('Runtime.releaseObject', { objectId: object.objectId }); }
  }
  const point = (selector, label) => until(() => inspect(function(sel, text) {
    const el = [...this.querySelectorAll(sel)].find(n => !text || n.textContent.includes(text));
    if (!el || el.getAnimations().length) return null;
    const r = el.getBoundingClientRect();
    return r.width && r.height && { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector, label), label || selector, 4000);
  const mouse = (type, xy, button = 'left', buttons = 0) => page.cdp('Input.dispatchMouseEvent',
    { type, ...xy, button, buttons, clickCount: 1 });
  const hover = xy => mouse('mouseMoved', xy, 'none');
  async function click(xy, button = 'left') {
    await hover(xy);
    await mouse('mousePressed', xy, button, button === 'left' ? 1 : 2);
    await mouse('mouseReleased', xy, button);
  }
  const choose = async (sel, label) => click(await point(sel, label));
  const expand = async () => {
    await hover({ x: width - 9, y: height / 2 });
    await point('.row', '项目 B');
    await until(() => inspect(function() { return !this.querySelector('.menu')?.getAnimations().length; }), 'settled');
  };
  const dismiss = async () => {
    await hover({ x: 90, y: 110 });
    await until(() => inspect(function() { return this.querySelector('.flyout').hidden; }), 'dismiss');
  };
  const checkPage = async () => {
    assert.equal(await page.run(() => scrollY), 377);
    assert.equal(await run(async id => (await chrome.tabs.get(id)).active, root), true);
    assert.equal(pages.count('article'), 1);
  };
  const iconLoads = () => ['old', 'design', 'review'].map(name => pages.count(name + '.svg'));
  const beforeIcons = iconLoads();
  await expand();
  const rows = await inspect(function() {
    return [...this.querySelectorAll('.row')].map(row => [
      row.querySelector('.copy > .name').firstChild.textContent, row.disabled, row.querySelector('.folder').style.color,
      row.querySelector('.count').textContent, row.querySelector('.summary').textContent,
    ]);
  });
  const panel = (await state()).panelOrder;
  assert.deepEqual(rows.map(r => r[0]), panel.filter(ref => ref.kind === 'ungrouped' || [a,b,empty].includes(ref.id))
    .map(ref => ref.kind === 'ungrouped' ? '未分组' : ref.id === a ? '项目 A' : ref.id === b ? '项目 B' : '待读资料'));
  assert.deepEqual(rows.find(row => row[0] === '项目 A').slice(1, 4), [true, 'rgb(52, 199, 89)', '4']);
  assert.equal(rows.find(row => row[0] === '待读资料')[4], '暂无网页');
  assert.equal(rows.find(row => row[0] === '项目 B')[3], '3');
  assert.equal(await inspect(function() { return getComputedStyle(this.querySelector('.ball')).backgroundColor; }), 'rgb(52, 199, 89)');
  const hoverRow = async name => {
    const xy = await point('.row', name);
    await hover(xy);
    await point('.preview-header', name);
    await until(() => inspect(function() { return this.querySelector('.preview-card')?.getAnimations().length === 0; }), 'settled preview');
    assert.deepEqual(await point('.row', name), xy, 'preview must not shift a target');
  };
  await hoverRow('未分组');
  await point('.site-icon:empty');
  await hoverRow('待读资料');
  await point('.preview .empty', '暂无网页');
  await hoverRow('项目 A');
  await point('.page-title', '封面参考');
  await hoverRow('项目 B');
  await until(() => inspect(function() {
    return this.querySelectorAll('.page .favicon').length === 3;
  }), 'three visible favicons');
  const pixels = await inspect(function() {
    return [...this.querySelectorAll('.page')].map(line => {
      const img = line.querySelector('img');
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, 32, 32);
      const [r,g,b] = ctx.getImageData(10, 5, 1, 1).data;
      return [line.querySelector('.page-title').textContent, img.src.startsWith('data:image/png;'), r, g, b];
    });
  });
  assert.ok(pixels.every(([, local]) => local), 'no external icon URLs in the page');
  assert.deepEqual(iconLoads(), beforeIcons, 'preview never contacts the sites for their icons');
  const colors = Object.fromEntries(pixels.map(([title, , ...color]) => [title, color]));
  assert.deepEqual(colors['合并请求 · 导航栏适配'], [11, 153, 92]);
  assert.deepEqual(colors['首页交互与视觉规范'], [156, 66, 225]);
  assert.deepEqual(colors['移动端首页改版需求'], [36, 127, 234]);
  console.log('PASS matching local site icons, no additional network requests, non-web fallback');
  const details = await inspect(function() {
    return [...this.querySelectorAll('.page')].map(node => node.textContent);
  });
  assert.equal(details.length, 3);
  assert.match(details.join(' '), /首页交互与视觉规范设计稿 · 127.0.0.1/);
  assert.ok(!details.some(text => text.includes('/daily/')));
  assert.equal((await state()).tabs[root].workspaceId, a);
  await checkPage();
  if (process.env.BALL_SCREENSHOT) {
    const shot = await page.cdp('Page.captureScreenshot', { format: 'png',
      clip: { x: width - 708, y: await page.run(() => scrollY) + height / 2 - 220, width: 708, height: 440, scale: 1.5 } });
    await writeFile(process.env.BALL_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await hover(await point('.page-title', '移动端首页改版需求'));
  await dismiss();
  await page.cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 660, deviceScaleFactor: 1, mobile: false });
  await hover({ x: await page.run(() => document.documentElement.clientWidth - 9), y: 330 });
  await point('.row', '项目 B');
  await until(() => inspect(function() { return this.querySelector('.menu')?.getAnimations().length === 0; }), 'narrow menu');
  await hoverRow('项目 B');
  assert.ok(await inspect(function() {
    const m = this.querySelector('.menu').getBoundingClientRect();
    const p = this.querySelector('.preview-card').getBoundingClientRect();
    return m.top >= 0 && p.top >= m.bottom && p.bottom <= innerHeight && p.left >= 0 && p.right <= innerWidth;
  }), 'narrow preview stays below workspace list');
  // The fixture's heading wraps at this width, which can trigger Chrome scroll anchoring.
  const beforeWheel = await page.run(() => scrollY);
  const scrollPoint = await point('.pages');
  await hover(scrollPoint);
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', ...scrollPoint, deltaX: 0, deltaY: 120 });
  await until(() => inspect(function() { return this.querySelector('.pages')?.scrollTop > 0; }), 'scroll preview independently');
  assert.equal(await page.run(() => scrollY), beforeWheel, 'wheel stays inside the preview');
  await hover({ x: 15, y: 25 });
  await until(() => inspect(function() { return this.querySelector('.flyout').hidden; }), 'narrow dismiss');
  await page.cdp('Emulation.clearDeviceMetricsOverride');
  await until(() => page.run(w => document.documentElement.clientWidth === w, width), 'restore viewport');
  assert.equal((await state()).tabs[root].parentTabId, anchor);
  console.log('PASS workspace-colored folder, page counts, empty/current/other workspace previews, narrow layout and passive hover');
  console.log('PASS default hover, panel order and colors, window isolation, passive dismissal');
  const verifyUndo = async () => {
    await choose('.notice button', '撤销');
    await until(async () => {
      const { tabs } = await state();
      return tabs[root].workspaceId === a && tabs[root].parentTabId === anchor &&
        tabs[child].parentTabId === root && tabs[leaf].parentTabId === child;
    }, 'restore ancestry');
    await point('.notice', '已撤销');
    await checkPage();
  };
  for (const single of [false, true]) {
    await expand();
    assert.equal(await inspect(function() { return this.querySelector('input').checked; }), false);
    if (single) await choose('label');
    await choose('.row', '项目 B');
    await point('.notice', '已移到 项目 B');
    const { tabs, workspaces } = await state();
    assert.equal(tabs[root].parentTabId, null);
    assert.equal(tabs[root].workspaceId, b);
    assert.equal(tabs[child].workspaceId, single ? a : b);
    assert.equal(tabs[child].parentTabId, single ? anchor : root);
    assert.equal(tabs[leaf].workspaceId, single ? a : b);
    assert.equal(tabs[leaf].parentTabId, child);
    assert.equal(workspaces.find(ws => ws.id === b).rootOrder[0].tabId, root);
    const native = await run(ids => Promise.all(ids.map(id => chrome.tabs.get(id))), [root, child, leaf, old]);
    assert.equal(native[0].groupId, native[3].groupId);
    assert.ok(native[0].index < native[3].index);
    assert.equal(native[0].groupId === native[1].groupId, !single);
    await checkPage();
    await verifyUndo();
    console.log('PASS', single ? 'only current tab' : 'subtree', 'to top, native group, scroll, focus and undo');
  }
  await expand();
  assert.equal(await inspect(function() { return this.querySelector('input').checked; }), false);
  await choose('.row', '未分组');
  await point('.notice button');
  const loose = Object.values((await state()).tabs).filter(t =>
    t.windowId === windowId && t.workspaceId === null && t.parentTabId === null).sort((x,y) => x.order-y.order);
  assert.equal(loose[0].tabId, root);
  await verifyUndo();
  console.log('PASS checkbox reset, ungrouped first and undo');
  const ballPoint = { x: width - 12, y: height / 2 };
  const key = async key => {
    for (const type of ['keyDown','keyUp']) await page.cdp('Input.dispatchKeyEvent', { type, key, code: key });
  };
  const enterName = async name => {
    await point('.workspace-name');
    await page.cdp('Input.insertText', { text: name });
    await key('Enter');
  };
  const active = async id => run(async id => (await chrome.tabs.get(id)).active, id);
  const back = async () => {
    await front();
    await until(visible, 'ball restored');
    await dismiss();
  };
  const color = () => inspect(function() { return getComputedStyle(this.querySelector('.ball')).backgroundColor; });
  await command('UPDATE_WORKSPACE', { workspaceId: a, patch: { color: 'red' } });
  await until(async () => await color() === 'rgb(255, 59, 48)', 'live color change');
  await expand();
  await hoverRow('项目 B');
  await choose('.page', '首页交互与视觉规范');
  await until(() => active(design), 'preview switches to existing tab');
  assert.equal((await state()).tabs[root].workspaceId, a);
  await back();
  await checkPage();
  console.log('PASS live workspace color and preview switches without moving or reloading');

  const hold = async () => {
    await expand();
    await mouse('mousePressed', ballPoint, 'left', 1);
    await until(() => inspect(function() {
      const el = this.querySelector('.pressing .ring');
      return el && parseFloat(getComputedStyle(el).strokeDashoffset) < 101;
    }), 'hold progress');
    await point('.recent .page', '首页交互与视觉规范');
    await until(() => inspect(function() { return !this.querySelector('.recent .menu')?.getAnimations().length; }), 'hold list settled');
    assert.ok(await inspect(function() { return this.querySelectorAll('.recent .page').length <= 8; }));
  };
  await hold();
  await mouse('mouseReleased', ballPoint);
  await point('.recent .page');
  await checkPage();
  await dismiss();
  await hold();
  const outside = { x: 60, y: 70 };
  await mouse('mouseMoved', outside, 'left', 1);
  await point('.outside', '松手取消');
  await mouse('mouseReleased', outside);
  await checkPage();
  await hold();
  const choice = await point('.recent .page', '首页交互与视觉规范');
  await mouse('mouseMoved', choice, 'left', 1);
  await point('.chosen .cue', '松手跳转');
  if (process.env.BALL_RECENT_SCREENSHOT) {
    const shot = await page.cdp('Page.captureScreenshot', { format: 'png',
      clip: { x: width - 382, y: await page.run(() => scrollY) + height / 2 - 254, width: 382, height: 508, scale: 1.5 } });
    await writeFile(process.env.BALL_RECENT_SCREENSHOT, Buffer.from(shot.data, 'base64'));
  }
  await mouse('mouseReleased', choice);
  await until(() => active(design), 'hold release selects target');
  await back();
  console.log('PASS long press progress, release to keep, slide outside to cancel, slide to switch');
  await expand();
  await choose('label');
  await choose('.new-workspace');
  await enterName('新项目');
  await point('.notice', '已新建');
  let current = await state();
  assert.equal(current.workspaces.find(ws => ws.id === current.tabs[root].workspaceId).name, '新项目');
  assert.equal(current.tabs[child].workspaceId, a);
  await verifyUndo();
  assert.ok(!(await state()).workspaces.some(ws => ws.name === '新项目'));
  await expand();
  await choose('.new-workspace');
  await enterName('项目 B');
  await point('.warning', '已有同名工作区');
  await choose('.actions button', '使用已有工作区');
  await point('.notice button');
  assert.equal((await state()).tabs[root].workspaceId, b);
  await verifyUndo();
  await expand();
  await choose('.new-workspace');
  await enterName('项目 B');
  await choose('.primary', '继续新建');
  await point('.notice button');
  assert.equal((await state()).workspaces.filter(ws => ws.name === '项目 B').length, 2);
  await verifyUndo();
  console.log('PASS named creation, single tab, duplicate alternatives and atomic undo');

  const drop = async (items, destination, files = []) => {
    const data = { items, files, dragOperationsMask: 1 };
    const dispatch = (type, xy) => page.cdp('Input.dispatchDragEvent', { type, ...xy, data });
    await dispatch('dragEnter', ballPoint);
    await dispatch('dragOver', ballPoint);
    await point('.dropping .new-workspace');
    await until(() => inspect(function() { return !this.querySelector('.menu')?.getAnimations().length; }), 'drop targets settled');
    const target = destination === '+' ? await point('.new-workspace') :
      destination ? await point('.row', destination) : ballPoint;
    await dispatch('dragOver', target);
    await dispatch('drop', target);
  };
  const uri = name => ({ mimeType: 'text/uri-list', data: pages.url(name) });
  const collected = async name => Object.values((await state()).tabs).filter(t => t.url === pages.url(name));
  await drop([uri('collected')], '项目 B');
  await point('.notice', '已收纳到');
  await until(async () => (await collected('collected'))[0]?.workspaceId === b, 'background grouped link');
  assert.equal((await state()).workspaces.find(ws => ws.id === b).rootOrder[0].tabId, (await collected('collected'))[0].tabId);
  await checkPage();
  await drop([uri('collected?utm_source=demo#section')], '项目 B');
  await point('.notice', '已收纳此链接');
  assert.equal(pages.count('collected'), 1);
  await drop([uri('collected')]);
  await until(async () => (await collected('collected')).some(t => t.workspaceId === a), 'same link accepted in current workspace');
  await checkPage();
  await drop([uri('abandoned')], '+');
  await point('.workspace-name');
  await key('Escape');
  assert.equal(pages.count('abandoned'), 0);
  await drop([uri('newlink')], '+');
  await enterName('链接收纳');
  await point('.notice', '链接收纳');
  const named = async name => (await state()).workspaces.find(ws => ws.name === name);
  assert.equal((await collected('newlink'))[0].workspaceId, (await named('链接收纳')).id);
  await checkPage();
  console.log('PASS drop link to selected/current/new workspace, canonical dedup and Escape');

  const png = (await readFile('public/icons/icon-48.png')).toString('base64');
  const file = join(profile, 'sample.png');
  await writeFile(file, Buffer.from(png, 'base64'));
  await drop([], '项目 B', [file]);
  await until(() => inspect(function() { const text = this.querySelector('.notice').textContent; if (/失败|无法/.test(text)) throw Error(text); return text.includes('图片暂存'); }), 'image stash');
  assert.equal((await named('项目 B')).stashedImages[0].name, 'sample.png');
  assert.equal((await named('项目 B')).todosEnabled, true);
  const htmlImage = src => ({ mimeType: 'text/html', data: '<a href="/daily/avoid"><img src="' + src + '"></a>' });
  await drop([uri('avoid'), htmlImage('data:image/png;base64,' + png)], '+');
  await enterName('图片收纳');
  await point('.notice', '图片收纳');
  assert.equal((await named('图片收纳')).stashedImages.length, 1);
  await drop([uri('avoid'), htmlImage(pages.url('invalid'))]);
  await point('.notice', '无法读取图片');
  assert.equal(pages.count('avoid'), 0);
  await checkPage();
  console.log('PASS local file, linked image priority, new image workspace and failure without link fallback');

  await drop([uri('avoid'), htmlImage(pages.url('picture.png'))], '未分组');
  await point('.notice', '已存入「未分组」');
  const stash = (await state()).defaultWorkspaces.find(ws => ws.windowId === windowId).stashedImages;
  assert.equal(stash[0].name, 'picture.png');
  assert.equal(stash[0].size, Buffer.from(png, 'base64').length);
  await checkPage();
  // Start a real browser drag at the source, including an image inside a link.
  const dragSource = async (image, name) => {
    const start = await page.run(async (image, name, pic) => {
      const a = document.createElement('a');
      a.href = name;
      a.style.cssText = 'position:fixed;top:30px;left:50px;background:white';
      if (image) {
        const img = document.createElement('img');
        img.src = pic;
        a.append(img);
        await img.decode();
      } else a.textContent = 'Save this page';
      document.body.append(a);
      const box = (a.firstElementChild || a).getBoundingClientRect();
      return {x: box.x + box.width / 2, y: box.y + box.height / 2};
    }, image, pages.url(name), pages.url('picture.png'));
    await hover(start);
    await mouse('mousePressed', start, 'left', 1);
    for (const xy of [{ x: start.x + 9, y: start.y }, { x: width / 2, y: height / 2 }, ballPoint, ballPoint])
      await mouse('mouseMoved', xy, 'left', 1);
    await point('.dropping .new-workspace');
    await mouse('mouseReleased', ballPoint);
  };
  await dragSource(false, 'native-drag');
  await point('.notice', '已收纳到');
  await until(async () => (await collected('native-drag'))[0]?.workspaceId === a, 'real dragged anchor');
  await dragSource(true, 'never-open');
  await point('.notice', '图片暂存');
  assert.equal((await named('项目 A')).stashedImages.length, 1);
  assert.equal(pages.count('never-open'), 0);
  await checkPage();
  console.log('PASS native mouse drag from a link and a linked image');
  await expand();
  await hoverRow('项目 B');
  await run(id => chrome.tabs.remove(id), review);
  await choose('.page', '合并请求');
  await point('.notice', '无法跳转');
  await checkPage();
  await dismiss();
  await page.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  for (const [lang, label] of [['en','New workspace'], ['zh-CN','新建工作区']]) {
    await run(value => chrome.storage.local.set({ twigdesk_language: value }), lang);
    await until(() => run(value => document.documentElement.lang === value, lang), lang);
    await expand();
    await point('.new-workspace', label);
    assert.equal(await inspect(function() { return getComputedStyle(this.querySelector('.menu')).backgroundColor; }), 'rgb(38, 37, 35)');
    await dismiss();
  }
  console.log('PASS web image in ungrouped, closed destination, dark theme and live language switch');

  await expand();
  await choose('.new-workspace');
  await enterName('保护新内容');
  await point('.notice button');
  const protectedWs = await named('保护新内容');
  const extra = await run(async (windowId, groupId, url) => {
    const tab = await chrome.tabs.create({ active: false, windowId, url });
    await chrome.tabs.group({ groupId, tabIds: [tab.id] });
    return tab.id;
  }, windowId, protectedWs.chromeGroupId, pages.url('extra'));
  await until(async () => (await state()).tabs[extra]?.workspaceId === protectedWs.id, 'new native tab in workspace');
  await choose('.notice button');
  await point('.notice', '未能撤销');
  assert.equal((await state()).tabs[extra].workspaceId, protectedWs.id);
  await checkPage();
  console.log('PASS shortcut undo guards new native group members');

  const initial = { x: width - 12, y: height / 2 };
  const end = { x: 35, y: 85 };
  await hover(initial);
  await mouse('mousePressed', initial, 'left', 1);
  await mouse('mouseMoved', end, 'left', 1);
  await mouse('mouseReleased', end);
  const placed = () => page.run(sel => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    return r?.left === 0 && Math.abs(r.top + 18 - 85) < 2;
  }, host);
  await until(placed, 'left snap');
  await page.cdp('Page.reload');
  await until(async () => pages.count('article') === 2 && await placed().catch(() => false), 'saved position on reload');
  await front();
  await click({ x: 9, y: 85 }, 'right');
  await choose('.row', '在此网站隐藏');
  await until(async () => !await visible(), 'site hidden');
  const secondUrl = pages.url('second-site').replace('127.0.0.1', 'localhost');
  const second = await browser.attach((await browser.cdp('Target.createTarget', { url: secondUrl })).targetId);
  await until(() => second.run(sel => {
    const rect = document.querySelector(sel)?.getBoundingClientRect();
    return rect?.left === 0 && Math.abs(rect.top + 18 - 85) < 2;
  }, host), 'second host shares position but not visibility exception');
  await front();
  await until(async () => !await visible(), 'original host still hidden');
  await bringForward(settings);
  await clickElement(settings, '.ball-hidden-site button');
  await front();
  await until(placed, 'restore from settings');
  const toggle = async () => {
    await bringForward(settings);
    await clickElement(settings, '#workspace-ball [role=switch]');
    await front();
  };
  await toggle();
  await until(async () => !await visible(), 'global off');
  await toggle();
  await until(placed, 'global on');
  console.log('PASS snap, reload, cross-site position, site hide/restore, global switch');

  // A later operation must not be undone by an old notification.
  await hover({ x: 9, y: 85 });
  await point('.row', '项目 B');
  await until(() => inspect(function() {
    const m = this.querySelector('.menu');
    return m && !m.getAnimations().length && m.getBoundingClientRect().top >= 0;
  }), 'left menu fits near top');
  await choose('.row', '项目 B');
  await point('.notice button');
  await command('UPDATE_WORKSPACE', { workspaceId: b, patch: { name: '新名称' } });
  await choose('.notice button');
  await point('.notice', '未能撤销');
  assert.equal((await state()).workspaces.find(ws => ws.id === b).name, '新名称');
  assert.equal((await state()).tabs[root].workspaceId, b);
  console.log('PASS stale undo leaves newer edits untouched');
  await run(id => chrome.tabs.update(id, { pinned: true }), root);
  await until(async () => (await state()).tabs[root]?.workspaceId === null, 'native pin');
  await hover({ x: 9, y: 85 });
  await point('.new-workspace');
  await until(() => inspect(function() { return !this.querySelector('.menu')?.getAnimations().length; }), 'pin menu');
  await choose('.new-workspace');
  await enterName('固定页禁止移动');
  await point('.notice', '包含固定页');
  assert.equal(await named('固定页禁止移动'), undefined);
  assert.ok(await run(async id => (await chrome.tabs.get(id)).pinned, root));
  console.log('PASS pinned page stays put without creating empty workspace');
} finally {
  await browser?.close();
  await pages.close();
  await rm(profile, { recursive: true, force: true });
}
