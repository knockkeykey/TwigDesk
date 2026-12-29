// Build first. Exercise the actual dissolve dialog in a disposable extension profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-removal-'));
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, [
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
  ]);
  const panel = await browser.page('sidepanel.html');
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 560, deviceScaleFactor: 2, mobile: false });
  const send = async (type, data = {}) => {
    const result = await panel.run(msg => chrome.runtime.sendMessage(msg), { type, ...data });
    assert.ok(result.ok, result.error || type);
    return result;
  };
  for (const name of ['A', 'B', 'C', 'D', 'E']) {
    const { workspace } = await send('CREATE_WORKSPACE', { name, withNewTab: false });
    await send('CREATE_VIRTUAL_TAB', { workspaceId: workspace.id, title: name, placement: { mode: 'root' } });
  }
  await send('SET_ALL_WORKSPACES_COLLAPSED', { collapsed: true });
  await until(() => panel.run(() => document.querySelectorAll('.ws-card .ws-collapse-btn[aria-expanded=false]').length === 5
    && !document.querySelector('.workspace-panel') && !document.getAnimations().length), 'collapsed cards');

  for (const mode of ['collapsed', 'expanded', 'reduced']) {
    const target = await panel.run(() => '#' + document.querySelectorAll('.ws-card')[1].id);
    if (mode === 'expanded') {
      await clickElement(panel, target + ' .ws-collapse-btn');
      await until(() => panel.run(sel => !!document.querySelector(sel + ' .workspace-panel[data-state=open]'), target), 'expanded card');
    }
    if (mode === 'reduced') {
      await panel.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    }
    await clickElement(panel, target + ' [data-workspace-more]');
    await clickElement(panel, target + ' .ws-more-menu .danger');
    await until(() => panel.run(() => !!document.querySelector('.confirm-btn-danger')), 'dissolve dialog');
    if (mode === 'expanded') await clickElement(panel, '.dissolve-option:last-child input');
    const frames = await panel.run(async sel => {
      const card = document.querySelector(sel);
      const anchor = card.previousElementSibling;
      const next = card.nextElementSibling;
      const frames = [];
      const sample = () => {
        const ghost = document.querySelector('.flip-removal-ghost');
        frames.push({
          anchor: anchor.getBoundingClientRect().top,
          next: next.getBoundingClientRect().top,
          top: (ghost || card).offsetTop,
          height: card.isConnected || ghost ? parseFloat(getComputedStyle(ghost || card).height) : 0,
          fading: !!ghost,
        });
      };
      sample();
      card.querySelector('.confirm-btn-danger').click();
      const start = performance.now();
      do {
        await new Promise(requestAnimationFrame);
        sample();
      } while (performance.now() - start < 900);
      return frames;
    }, target);
    const first = frames[0];
    const last = frames.at(-1);
    const fading = frames.find(frame => frame.fading);
    assert.ok(fading && !last.fading, 'card fades out and is removed');
    assert.equal(fading.top, first.top);
    assert.equal(fading.height, first.height);
    assert.ok(Math.abs(first.next - last.next - first.height - 8) < 0.01, 'closes exactly one card and gap');
    assert.ok(frames.every(frame => Math.abs(frame.anchor - first.anchor) < 1), 'preceding card stays still');
    assert.ok(frames.every((frame, i) => !i || frame.next <= frames[i - 1].next + 0.5), 'no downward jump');
    const inMotion = frames.filter(frame => frame.next < first.next - 1 && frame.next > last.next + 1);
    if (mode === 'reduced') assert.equal(inMotion.length, 0);
    else assert.ok(inMotion.length >= 3, 'following card slides into place');
    console.log('PASS', mode, first.height, 'px card, next card moves from', first.next, 'to', last.next);
  }
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
