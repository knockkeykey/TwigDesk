// Build first. Verifies auto-locating the active parent tab when opening background child tabs.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-bg-child-locate-'));
const executable = process.argv[2] || process.env.CHROME_BIN;
assert.ok(executable, 'Provide a Chrome for Testing or Chromium executable, or set CHROME_BIN');
const pages = await dailyPages();
let browser;

try {
  browser = await launchExtension(executable, profile, [
    '--window-size=420,620',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ]);
  const panel = await browser.page('sidepanel.html');
  const options = await browser.page('options.html');

  // Keep sidepanel narrow & scrollable
  await panel.cdp('Emulation.setDeviceMetricsOverride', {
    width: 400,
    height: 520,
    deviceScaleFactor: 1,
    mobile: false,
  });

  const send = async (type, data = {}) => {
    const result = await panel.run((msg) => chrome.runtime.sendMessage(msg), { type, ...data });
    assert.ok(result?.ok, result?.error || type);
    return result;
  };

  // Create a tall workspace so .sp-content scrolls substantially
  const wsRes = await send('CREATE_WORKSPACE', { name: '阅读区', color: 'blue' });
  const wsId = wsRes.workspace.id;
  await send('UPDATE_WORKSPACE', { workspaceId: wsId, patch: { todosEnabled: true } });

  const createdIds = [];
  for (let i = 0; i < 18; i++) {
    const res = await send('CREATE_WORKSPACE_TAB', { workspaceId: wsId });
    createdIds.push(res.tabId);
    await panel.run(
      ({ tabId, url }) => chrome.tabs.update(tabId, { url }),
      { tabId: res.tabId, url: pages.url(`/article-${i}`) }
    );
  }
  const parentTabId = createdIds[createdIds.length - 1]; // first row in workspace (newWorkspaceTabFirst = true)

  // Activate the top parent tab so it's the active tab (without switching away from sidepanel visibility in headless)
  const panelTab = await panel.run(() => chrome.tabs.getCurrent());
  await panel.run((id) => chrome.tabs.update(id, { active: true }), parentTabId);

  // Wait for sidepanel to render the active parent row and have real overflow
  await until(
    () =>
      panel.run((pid) => {
        const el = document.getElementById(`tab-row-${pid}`);
        const content = document.querySelector('.sp-content');
        return Boolean(
          el?.classList.contains('is-active') &&
          content &&
          content.scrollHeight > content.clientHeight + 200
        );
      }, parentTabId),
    'scrollable workspace with active parent tab'
  );

  // Helper to watch causal-arrival-flash on parent row
  const armFlashWatch = () =>
    panel.run((pid) => {
      window.__flashSeen = false;
      window.__pulseSeen = false;
      window.__flashObserver?.disconnect();
      const target = document.getElementById(`tab-row-${pid}`);
      const check = () => {
        const el = document.getElementById(`tab-row-${pid}`);
        if (el?.classList.contains('causal-arrival-flash')) {
          window.__flashSeen = true;
          window.__flashAnimName = getComputedStyle(el, '::after').animationName;
        }
        if (el?.classList.contains('locate-pulse')) window.__pulseSeen = true;
      };
      const obs = new MutationObserver(check);
      obs.observe(target?.closest('.sp-content') ?? document.body, {
        subtree: true,
        attributes: true,
        attributeFilter: ['class'],
      });
      window.__flashObserver = obs;
      check();
    }, parentTabId);

  const isRowUnobscured = () =>
    panel.run((pid) => {
      const el = document.getElementById(`tab-row-${pid}`);
      const content = document.querySelector('.sp-content');
      if (!el || !content) return null;
      const cr = content.getBoundingClientRect();
      const rr = el.getBoundingClientRect();
      const card = el.closest('.ws-card, .ungrouped-card');
      const header = card?.querySelector(':scope > .ws-header:not(.widget-header), :scope > .ungrouped-header');
      const hr = header?.getBoundingClientRect();
      const visibleTop = Math.max(cr.top, hr ? hr.bottom : cr.top);
      return {
        visible: rr.top >= visibleTop - 1 && rr.bottom <= cr.bottom + 1,
        scrollTop: content.scrollTop,
        rowTop: rr.top,
        visibleTop,
        bottom: cr.bottom,
      };
    }, parentTabId);

  // 1. Scroll parent completely out of view (to bottom), then open a background child tab
  await panel.run(() => {
    const content = document.querySelector('.sp-content');
    content.scrollTop = content.scrollHeight;
  });
  await until(async () => (await isRowUnobscured())?.visible === false, 'parent scrolled out of view');
  await armFlashWatch();

  const child1 = await panel.run(
    ({ openerTabId, url }) => chrome.tabs.create({ url, active: false, openerTabId }),
    { openerTabId: parentTabId, url: pages.url('/bg-child-1') }
  );

  await until(
    async () => {
      const status = await isRowUnobscured();
      const childPresent = await panel.run((id) => !!document.getElementById(`tab-row-${id}`), child1.id);
      return status?.visible === true && childPresent;
    },
    'parent auto-scrolled into unobscured viewport'
  );
  await until(() => panel.run(() => window.__flashSeen === true), 'gentle causal-arrival-flash played');
  const afterFirst = await panel.run(() => ({
    pulseSeen: window.__pulseSeen,
    flashAnimName: window.__flashAnimName,
    hasToast: !!document.querySelector('.sp-toast'),
    scrollTop: document.querySelector('.sp-content').scrollTop,
  }));
  assert.equal(afterFirst.pulseSeen, false, 'should not play heavy locate-pulse');
  assert.equal(afterFirst.flashAnimName, 'activeTabArrivalFlash', 'active row should use activeTabArrivalFlash without fading to transparent');
  assert.equal(afterFirst.hasToast, false, 'should not show toast');
  console.log('PASS 1: off-screen active parent scrolls smoothly into view with gentle arrival flash');

  // Wait for first arrival flash to finish clearing
  await until(
    () => panel.run((pid) => !document.getElementById(`tab-row-${pid}`)?.classList.contains('causal-arrival-flash'), parentTabId),
    'first flash cleared'
  );

  // 2. While parent is ALREADY visible, open a second background child tab -> no scroll jump, no re-flash
  const scrollBeforeSecond = await panel.run(() => document.querySelector('.sp-content').scrollTop);
  await armFlashWatch();
  const child2 = await panel.run(
    ({ openerTabId, url }) => chrome.tabs.create({ url, active: false, openerTabId }),
    { openerTabId: parentTabId, url: pages.url('/bg-child-2') }
  );
  await until(() => panel.run((id) => !!document.getElementById(`tab-row-${id}`), child2.id), 'second child mounted');
  await delay(450);
  const afterSecond = await panel.run(() => ({
    scrollTop: document.querySelector('.sp-content').scrollTop,
    flashSeen: window.__flashSeen,
  }));
  assert.ok(
    Math.abs(afterSecond.scrollTop - scrollBeforeSecond) <= 1,
    `scrollTop should stay steady when parent already visible (${scrollBeforeSecond} -> ${afterSecond.scrollTop})`
  );
  assert.equal(afterSecond.flashSeen, false, 'should not re-flash parent when already visible');
  console.log('PASS 2: consecutive background child keeps scroll steady without re-flashing');

  // 3. Collapse workspace and switch it to todos -> background child expands & returns to tree + flashes
  await send('UPDATE_WORKSPACE', { workspaceId: wsId, patch: { collapsed: true, activeTab: 'todos' } });
  await until(() => panel.run((pid) => !document.getElementById(`tab-row-${pid}`), parentTabId), 'workspace collapsed');
  await armFlashWatch();
  const child3 = await panel.run(
    ({ openerTabId, url }) => chrome.tabs.create({ url, active: false, openerTabId }),
    { openerTabId: parentTabId, url: pages.url('/bg-child-3') }
  );
  await until(
    async () => {
      const status = await isRowUnobscured();
      const childPresent = await panel.run((id) => !!document.getElementById(`tab-row-${id}`), child3.id);
      return status?.visible === true && childPresent;
    },
    'collapsed workspace expanded and returned to tree'
  );
  await until(() => panel.run(() => window.__flashSeen === true), 'flash played after workspace reveal');
  console.log('PASS 3: collapsed/todos workspace auto-expands and reveals active parent');

  // 4. Searching in sidepanel: do not clear search or scroll away
  await panel.run(() => {
    const input = document.querySelector('.sp-search-input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'article-0');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await until(() => panel.run(() => document.querySelector('.sp-search-input')?.value === 'article-0'), 'search entered');
  const scrollDuringSearch = await panel.run(() => document.querySelector('.sp-content').scrollTop);
  await panel.run(
    ({ openerTabId, url }) => chrome.tabs.create({ url, active: false, openerTabId }),
    { openerTabId: parentTabId, url: pages.url('/bg-child-4') }
  );
  await delay(450);
  const afterSearchChild = await panel.run(() => ({
    query: document.querySelector('.sp-search-input')?.value,
    scrollTop: document.querySelector('.sp-content').scrollTop,
  }));
  assert.equal(afterSearchChild.query, 'article-0', 'search query must stay intact');
  assert.ok(Math.abs(afterSearchChild.scrollTop - scrollDuringSearch) <= 1, 'scroll must not jump during search');
  // Clear search
  await panel.run(() => {
    const input = document.querySelector('.sp-search-input');
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  console.log('PASS 4: active search is preserved and skips auto-locate');

  // 5. Options switch defaults to ON and disables auto-locate when turned OFF
  await until(() => options.run(() => !!document.querySelector('[aria-label="后台开子标签页时自动定位当前页"]')), 'options switch present');
  assert.equal(
    await options.run(() => document.querySelector('[aria-label="后台开子标签页时自动定位当前页"]')?.getAttribute('aria-checked')),
    'true'
  );
  await options.cdp('Page.bringToFront');
  await clickElement(options, '[aria-label="后台开子标签页时自动定位当前页"]');
  await until(
    () =>
      options.run(
        () => document.querySelector('[aria-label="后台开子标签页时自动定位当前页"]')?.getAttribute('aria-checked') === 'false'
      ),
    'options switch turned off'
  );

  // Re-activate parent tab, collapse workspace, open another background child -> must NOT expand or locate
  await panel.run((id) => chrome.tabs.update(id, { active: true }), parentTabId);
  await send('UPDATE_WORKSPACE', { workspaceId: wsId, patch: { collapsed: true } });
  await until(
    async () => {
      const res = await panel.run(() => chrome.runtime.sendMessage({ type: 'GET_STATE' }));
      return res?.state?.workspaces?.find((w) => w.id === wsId)?.collapsed === true;
    },
    'workspace collapsed again'
  );
  await panel.run(
    ({ openerTabId, url }) => chrome.tabs.create({ url, active: false, openerTabId }),
    { openerTabId: parentTabId, url: pages.url('/bg-child-5') }
  );
  await delay(450);
  const resAfterOff = await panel.run(() => chrome.runtime.sendMessage({ type: 'GET_STATE' }));
  assert.equal(
    resAfterOff?.state?.workspaces?.find((w) => w.id === wsId)?.collapsed,
    true,
    'workspace must remain collapsed when setting is off'
  );
  console.log('PASS 5: disabling switch in Options turns off background-child auto-locate');

  // Keep lint happy on panelTab reference
  assert.ok(panelTab?.id !== undefined);
} finally {
  await browser?.close();
  await pages.close();
  await rm(profile, { recursive: true, force: true });
}
