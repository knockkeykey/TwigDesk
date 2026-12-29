// Build first. Exercise the actual dock, keeping a normal tab active throughout.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { launchExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const fixture = await dailyPages();
const profile = await mkdtemp(join(tmpdir(), 'twigdesk-panel-locate-'));
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, ['--window-size=1280,720']);
  const options = await browser.page('options.html');
  const windowId = await options.run(async () => (await chrome.windows.getCurrent()).id);
  const send = async (type, fields = {}) => {
    const result = await options.run(message => chrome.runtime.sendMessage(message), { type, ...fields });
    assert.ok(result.ok, result.error || type);
    return result;
  };
  const dock = async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html'));
  const open = async () => {
    const result = await options.cdp('Runtime.evaluate', {
      expression: `chrome.sidePanel.open({ windowId: ${windowId} })`, userGesture: true, awaitPromise: true,
    });
    assert.equal(result.exceptionDetails, undefined);
    return browser.attach((await until(dock, 'docked side panel')).targetId);
  };
  const close = async () => {
    await options.run(windowId => chrome.sidePanel.close({ windowId }), windowId);
    await until(async () => !await dock(), 'closed side panel');
  };
  const expectLocated = async (panel, tabId) => {
    await until(() => panel.run(id => document.querySelector('#tab-row-' + id + '.is-active.locate-pulse') !== null, tabId), 'active row highlight');
    // Check the final position as well as the highlight. A clipped row can
    // already carry the correct class while its ancestor is still expanding.
    await until(() => panel.run(() => !document.querySelector('.locate-pulse')), 'location pulse cleared');
    const metrics = await panel.run(id => {
      const panel = document.querySelector('.sp-content');
      const row = document.getElementById('tab-row-' + id);
      const rect = row.getBoundingClientRect();
      const header = row.closest('.ws-card, .ungrouped-card').querySelector('.ws-header, .ungrouped-header');
      return { top: rect.top, bottom: rect.bottom, height: rect.height, scroll: panel.scrollTop,
        min: Math.max(panel.getBoundingClientRect().top, header.getBoundingClientRect().bottom),
        max: panel.getBoundingClientRect().bottom };
    }, tabId);

    assert.ok(metrics.height > 0 && metrics.top >= metrics.min - 1 && metrics.bottom <= metrics.max + 1, JSON.stringify(metrics));
    assert.equal(await options.run(async id => (await chrome.tabs.get(id)).active, tabId), true);
    return metrics;
  };

  const { workspace: { id: workspaceId } } = await send('CREATE_WORKSPACE', { name: 'Long list' });
  const addRoot = async title => (await send('CREATE_VIRTUAL_TAB', { workspaceId, title, placement: { mode: 'root' } })).tabId;
  for (let i = 0; i < 28; i++) await addRoot('Item ' + i);
  const parentTabId = await addRoot('Parent');
  const { tabId } = await send('CREATE_CHILD_TAB', { parentTabId });
  await options.run((id, url) => chrome.tabs.update(id, { url }), tabId, fixture.url('current'));
  for (let i = 0; i < 10; i++) await addRoot('Below ' + i);
  await send('TOGGLE_TAB_COLLAPSE', { tabId: parentTabId });
  await send('UPDATE_WORKSPACE', { workspaceId, patch: { collapsed: true, todosEnabled: true, activeTab: 'todos' } });
  const before = (await send('GET_STATE')).state;
  assert.equal(before.tabs[parentTabId].collapsed, true);
  const workspace = before.workspaces.find(ws => ws.id === workspaceId);
  assert.equal(workspace.collapsed, true);
  assert.equal(workspace.activeTab, 'todos');
  const panel = await open();
  const first = await expectLocated(panel, tabId);
  assert.ok(first.scroll > 0 && first.bottom < first.max - first.height, 'room below the located row');
  console.log('PASS opening restores a nested page inside a collapsed workspace on its to-do view');
  await panel.run(() => { document.querySelector('.sp-content').scrollTop = 0; });
  await addRoot('Unrelated update');
  await delay(800);
  assert.equal(await panel.run(() => document.querySelector('.sp-content').scrollTop), 0);
  await close();
  await expectLocated(await open(), tabId);
  console.log('PASS manual scrolling survives updates and reopening locates the same page again');
  await close();
  const loose = await send('CREATE_WORKSPACE_TAB', { workspaceId: null, windowId });
  await send('SET_UNGROUPED_COLLAPSED', { windowId, collapsed: true });
  const last = await expectLocated(await open(), loose.tabId);
  assert.equal(last.scroll, 0, 'a visible page does not move');
  console.log('PASS reopening follows the new active page in collapsed ungrouped tabs');
} finally {
  await browser?.close();
  await fixture.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
