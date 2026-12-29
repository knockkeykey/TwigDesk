// npm run build && node tests/tabFavicon.browser.mjs "<Chrome for Testing executable>"
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const colors = { white: '#fff', black: '#24292f', blue: '#2785ef', yellow: '#ffed85', red: '#ff0000' };
let pageLoads = 0;
const server = createServer((request, response) => {
  const path = request.url.slice(1);
  if (path.endsWith('.svg')) {
    const fill = colors[path.slice(0, -4)];
    response.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    response.end(`<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><path fill="${fill}" fill-rule="evenodd" d="M16 1a15 15 0 1 0 .01 0M16 8l8 14H8Z"/></svg>`);
  } else if (Object.hasOwn(colors, path)) {
    pageLoads++;
    response.end(`<!doctype html><title>Icon ${path}</title><link rel="icon" href="/${path}.svg">`);
  } else response.writeHead(404).end();
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'tabspace-favicon-'));
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, ['--disable-background-timer-throttling']);
  const panel = await browser.page('sidepanel.html');
  const { run, cdp } = panel;
  await cdp('Emulation.setDeviceMetricsOverride', { width: 420, height: 760, deviceScaleFactor: 2, mobile: false });

  // A typed navigation keeps the new tab in history so Back returns to the same row.
  const newTabUrl = 'chrome://newtab/';
  const { targetId } = await browser.cdp('Target.createTarget', { url: newTabUrl });
  const page = await browser.attach(targetId);
  await until(() => page.run(() => location.protocol === 'chrome:' && document.readyState === 'complete')
    .catch(() => false), 'new tab');
  const siteUrl = origin + '/blue';
  await page.cdp('Page.navigate', { url: siteUrl, transitionType: 'typed' });
  const id = await until(() => run(async (url, src) => {
    const [tab] = await chrome.tabs.query({ url });
    const icon = document.querySelector(`#tab-row-${tab?.id} .tab-favicon`);
    return icon?.src === src && icon.naturalWidth && tab.id;
  }, siteUrl, siteUrl + '.svg'), 'site icon before Back');
  await run(id => chrome.tabs.goBack(id), id);
  await until(() => run(async (id, url) => {
    const node = (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).state.tabs[id];
    return node?.url === url && node.status === 'complete' && !node.favIconUrl;
  }, id, newTabUrl), 'site icon cleared after Back');
  await until(() => run(id => !!document.querySelector(`#tab-row-${id} .tab-favicon-fallback svg`), id),
    'restored new tab globe');
  await run(id => chrome.tabs.remove(id), id);

  const ids = {};
  for (const name of Object.keys(colors)) {
    const url = origin + '/' + name;
    const tab = await run(url => chrome.tabs.create({ url }), url);
    ids[name] = tab.id;
    await until(() => run(async id => (await chrome.tabs.get(id)).favIconUrl?.endsWith('.svg'), tab.id), name);
  }
  await browser.cdp('Target.activateTarget', { targetId: panel.targetId });
  const stats = selector => run(selector => {
    const icon = document.querySelector(selector);
    if (!icon?.naturalWidth) return null;
    const style = getComputedStyle(icon);
    return { filter: style.filter, background: style.backgroundColor, opacity: style.opacity,
      tone: icon.dataset.faviconTone, src: icon.src };
  }, selector);
  const icon = name => `#tab-row-${ids[name]} .tab-favicon`;
  await run(() => document.documentElement.dataset.theme = 'light');
  await until(async () => (await stats(icon('white')))?.tone === 'light' &&
    (await stats(icon('black')))?.tone === 'dark' && (await stats(icon('yellow')))?.tone === 'color-light' &&
    (await stats(icon('red')))?.src && (await stats(icon('blue')))?.src, 'loaded icons');
  const before = pageLoads;
  const sleeping = await run(id => chrome.tabs.discard(id), ids.white);
  assert.ok(sleeping.discarded);
  ids.white = sleeping.id;
  await until(() => run(id => !!document.querySelector(`#tab-row-${id}.is-discarded .tab-favicon`), ids.white), 'discard');
  const snapshot = async label => {
    if (!process.env.FAVICON_SCREENSHOTS) return;
    await run(() => Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations === 1)
      .map(a => a.finished.catch(() => {}))));
    const { data } = await cdp('Page.captureScreenshot', {
      format: 'png', clip: { x: 0, y: 46, width: 420, height: 310, scale: 1 },
    });
    await writeFile(join(process.env.FAVICON_SCREENSHOTS, label + '.png'), Buffer.from(data, 'base64'));
  };
  for (const theme of ['light', 'dark']) {
    await run(theme => document.documentElement.dataset.theme = theme, theme);
    const white = await stats(icon('white'));
    const black = await stats(icon('black'));
    const blue = await stats(icon('blue'));
    const yellow = await stats(icon('yellow'));
    assert.equal(white.opacity, '1');
    assert.equal(white.filter.startsWith('invert'), theme === 'light');
    assert.equal(black.filter.startsWith('invert'), theme === 'dark');
    assert.equal(blue.filter, 'none');
    assert.equal(blue.background, 'rgba(0, 0, 0, 0)');
    const red = await stats(icon('red'));
    assert.equal(red.filter, 'none');
    assert.equal(red.background, 'rgba(0, 0, 0, 0)');
    assert.equal(yellow.filter, 'none');
    assert.equal(yellow.background === 'rgba(0, 0, 0, 0)', theme === 'dark');
    await snapshot(theme);
  }
  await run(() => document.documentElement.dataset.theme = 'light');
  const point = await run(id => {
    const rect = document.querySelector(`#tab-row-${id} .tab-title`).getBoundingClientRect();
    return { x: rect.x + 2, y: rect.y + 5 };
  }, ids.white);
  const row = '#tab-row-' + ids.white;
  const motion = (sel, id = 'twigdesk-icon') => run((sel, id) =>
    document.querySelector(sel).getAnimations({ subtree: true }).filter(a => a.id === id)
      .map(a => [a.effect.getTiming().duration, a.startTime]), sel, id);
  const hover = async sel => {
    const pos = await run(sel => {
      const r = document.querySelector(sel).getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, sel);
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pos });
  };
  const titleBox = () => run(sel => document.querySelector(sel + ' .tab-title').getBoundingClientRect().toJSON(), row);
  const box = await titleBox();
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  const start = await until(async () => (await motion(icon('white')))[0]?.[1], 'favicon playback');
  await hover(icon('white'));
  assert.deepEqual(await motion(icon('white')), [[780, start]], 'title to icon does not restart');
  await run(sel => {
    const a = document.querySelector(sel).getAnimations().find(a => a.id === 'twigdesk-icon');
    a.pause();
    a.currentTime = 350;
  }, icon('white'));
  assert.notEqual(await run(sel => getComputedStyle(document.querySelector(sel)).transform, icon('white')), 'none');
  assert.deepEqual(await titleBox(), box, 'favicon movement must not shift title or hit area');
  await hover(icon('red'));
  assert.equal((await motion(icon('white'), 'twigdesk-icon-return'))[0]?.[0], 150);
  assert.equal((await motion(icon('red')))[0]?.[0], 780);
  await hover(icon('white'));
  for (const name of ['smile', 'more', 'close']) {
    const selector = row + ' [data-hover-icon="' + name + '"]';
    await hover(selector);
    assert.ok((await motion(selector)).length, name);
    assert.deepEqual(await motion(icon('white')), [], 'only the hovered action plays');
  }
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  await until(async () => (await stats('.tab-details-favicon'))?.filter.startsWith('invert'), 'details');
  assert.match((await stats(icon('white'))).filter, /^invert/);
  await snapshot('hover');
  await clickElement(panel, '[data-toolbar-key="recent"]', { button: 'right' });
  await until(async () => (await stats('.sp-recent-favicon[data-favicon-tone="light"]'))?.filter.startsWith('invert'), 'recent');
  await clickElement(panel, '[data-toolbar-key="recent"]');
  // Force the direct image to fail on remount. The discarded page must stay asleep.
  assert.equal((await stats(icon('white'))).src, origin + '/white.svg');
  await cdp('Network.enable');
  await cdp('Network.setBlockedURLs', { urls: [origin + '/white.svg'] });
  await cdp('Page.reload', { ignoreCache: true });
  await until(async () => {
    const result = await stats(icon('white')).catch(() => null);
    return result?.src.includes('/_favicon/') && result.tone === 'light';
  }, 'Chrome cached white icon');
  await cdp('Network.setBlockedURLs', { urls: [origin + '/white.svg', '*/_favicon/*'] });
  await cdp('Page.reload', { ignoreCache: true });
  await until(() => run(id => !!document.querySelector(`#tab-row-${id} .tab-favicon-fallback svg`), ids.white)
    .catch(() => false), 'globe fallback');
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 });
  await hover(row + ' .tab-favicon-fallback');
  assert.equal((await motion(row + ' .tab-favicon-fallback'))[0]?.[0], 840);
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await until(async () => !(await motion(row)).length, 'globe stops for reduced motion');
  await hover(icon('red'));
  assert.deepEqual(await motion(icon('red')), []);
  console.log('PASS real site icons, quick return, no layout movement, row actions, fallback globe and reduced motion');
  assert.equal(await run(async id => (await chrome.tabs.get(id)).discarded, ids.white), true);
  assert.equal(pageLoads, before);
  console.log('PASS Back to new tab, native discard, light/dark, color preservation, hover, details, recent, Chrome cache, globe, no page wake');
} catch (error) {
  if (browser) {
    const panel = await browser.page('sidepanel.html');
    console.log(await panel.run(() => [document.body.innerText.slice(0, 400), [...document.querySelectorAll('.tab-row')].map(row =>
      [row.id, row.querySelector('img')?.src, row.querySelector('img')?.dataset.faviconTone])]));
  }
  throw error;
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
  await rm(profile, { recursive: true, force: true });
}
