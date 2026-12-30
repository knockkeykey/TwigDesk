// Each regression gets its own real extension, docked panel and disposable Chrome profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { clickElement, launchExtension, reloadExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const executable = process.argv[2] || process.env.CHROME_BIN;
assert.ok(executable, 'Pass Chrome for Testing executable or set CHROME_BIN');
const card = id => id ? `ws-card-${id}` : 'ungrouped-card';
const rows = (data, id) => data.rows.filter(row => row.card === card(id)).map(row => row.id);
const ids = tabs => tabs.map(tab => tab.id).sort((a, b) => a - b);
const marker = { label: '保留', tone: 'soft' };

async function setup(t) {
  const profile = await mkdtemp(join(tmpdir(), 'tabspace-regression-'));
  let browser, fixture;
  t.after(async () => {
    try { await browser?.close(); }
    finally {
      await fixture?.close();
      await rm(profile, { recursive: true, force: true });
    }
  });
  fixture = await dailyPages();
  browser = await launchExtension(executable, profile, [
    '--window-size=1280,900', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
  ]);
  const launcher = await browser.page('options.html');
  const opened = await launcher.cdp('Runtime.evaluate', {
    expression: 'chrome.windows.getCurrent().then(w => chrome.sidePanel.open({windowId:w.id}))',
    userGesture: true, awaitPromise: true,
  });
  assert.equal(opened.exceptionDetails, undefined, opened.result.description);
  const target = await until(async () => (await browser.targets()).find(item =>
    item.url.endsWith('/sidepanel.html')), 'docked panel');
  const panel = await browser.attach(target.targetId);
  const { run } = panel;
  await until(() => run(() => !!document.querySelector('.sp-content')), 'panel rendered');
  const click = selector => clickElement(panel, selector);
  async function command(type, args = {}) {
    const result = await run(message => chrome.runtime.sendMessage(message), { type, ...args });
    assert.equal(result?.ok, true, `${type}: ${result?.error}`);
    return result;
  }

  async function check(description, verify = () => {}) {
    let failure;
    try {
      return await until(async () => {
        const data = await run(async () => {
          const { state } = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
          const { tabspace_state_v1: stored } = await chrome.storage.local.get('tabspace_state_v1');
          const native = await chrome.tabs.query({});
          const rows = [...document.querySelectorAll('.sp-content .tab-row[id]')].map(row => {
            const rect = row.getBoundingClientRect();
            return {
              id: Number(row.id.slice('tab-row-'.length)),
              card: row.closest('.ws-card, .ungrouped-card')?.id,
              active: row.classList.contains('is-active'),
              visible: row.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
              tag: row.querySelector('.tab-tag-wrap')?.textContent,
            };
          });
          return { ...state, stored, native, rows, search: document.querySelector('.sp-search-input').value };
        });
        try {
          assert.deepEqual(data.stored?.tabs, data.tabs, 'saved tabs');
          assert.deepEqual(data.stored?.workspaces, data.workspaces, 'saved layout');
          const nativeNodes = Object.values(data.tabs).filter(tab => !tab.virtual);
          assert.deepEqual(ids(data.native), nativeNodes.map(tab => tab.tabId).sort((a, b) => a - b), 'tab IDs');
          for (const tab of data.native) {
            const node = data.tabs[tab.id];
            const ws = data.workspaces.find(item => item.id === node.workspaceId);
            if (node.workspaceId !== null) assert.ok(ws, 'missing workspace');
            assert.equal(tab.groupId, ws?.chromeGroupId ?? -1, `group of ${tab.id}`);
            assert.equal(tab.active, node.active, `activity of ${tab.id}`);
            assert.equal(tab.windowId, node.windowId);
          }
          verify(data);
          return data;
        } catch (error) {
          if (!(error instanceof assert.AssertionError)) throw error;
          failure = error;
          return false;
        }
      }, description);
    } catch (error) {
      throw new Error(`${description}: ${error.message}`, { cause: failure ?? error });
    }
  }
  const workspace = async name => (await command('CREATE_WORKSPACE', { name })).workspace.id;
  async function create(name, workspaceId = null, parentTabId = null) {
    const { tabId } = parentTabId
      ? await command('CREATE_CHILD_TAB', { parentTabId })
      : await command('CREATE_WORKSPACE_TAB', { workspaceId });
    const url = fixture.url(name);
    await run((id, url) => chrome.tabs.update(id, { url }), tabId, url);
    await check(name, data => {
      assert.equal(data.tabs[tabId]?.url, url);
      assert.equal(data.tabs[tabId].status, 'complete');
      assert.equal(data.tabs[tabId].workspaceId, workspaceId);
      assert.equal(data.tabs[tabId].parentTabId, parentTabId);
      assert.ok(rows(data, workspaceId).includes(tabId));
    });
    return tabId;
  }
  async function clickPlus(selector, workspaceId = null, first = false) {
    const before = await check('before plus');
    await click(selector);
    return check('one visible new root at the requested position', data => {
      const added = data.native.filter(tab => !before.tabs[tab.id]);
      assert.equal(added.length, 1);
      assert.equal(data.native.length, before.native.length + 1);
      const id = added[0].id;
      assert.equal(data.tabs[id].workspaceId, workspaceId);
      assert.equal(data.tabs[id].parentTabId, null);
      assert.equal(data.tabs[id].active, true);
      assert.equal(data.search, '');
      assert.equal(rows(data, workspaceId).at(first ? 0 : -1), id);
      assert.ok(data.rows.some(row => row.id === id && row.active && row.visible));
    });
  }
  return { browser, panel, fixture, run, click, command, check, workspace, create, clickPlus };
}

test('R01 未分组和工具栏加号默认插到首位，关闭工作区开关后追加到末尾', async t => {
  const { browser, panel, create, workspace, run, check, click, clickPlus } = await setup(t);
  const anchor = await create('anchor', await workspace('Existing'));
  const tail = await create('tail');
  const parent = await create('parent');
  const child = await create('child', null, parent);
  const plus = '[title="在未分组中新建标签页"]';
  const expected = rows(await check('initial branch'), null);
  assert.deepEqual(expected.slice(0, 3), [parent, child, tail]);
  async function add(first, toolbar = false) {
    await run(id => chrome.tabs.update(id, { active: true }), anchor);
    if (toolbar) await click('[data-toolbar-key="add"] > button');
    const after = await clickPlus(toolbar ? '.sp-add-menu button:first-child' : plus, null, first);
    const created = after.native.find(tab => tab.active).id;
    if (first) expected.unshift(created);
    else expected.push(created);
    assert.deepEqual(rows(after, null), expected);
    assert.equal(after.native.filter(tab => tab.groupId === -1).at(first ? 0 : -1).id, created);
    assert.equal(after.tabs[child].parentTabId, parent);
    return created;
  }
  await click('#ungrouped-card .ws-collapse-btn');
  await check('collapsed', data => assert.equal(rows(data, null).length, 0));
  await add(true);
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'parent' });
  await check('filtered', data => assert.equal(data.search, 'parent'));
  await add(true);
  await add(true, true);

  const options = await browser.page('options.html');
  await options.cdp('Page.bringToFront');
  await clickElement(options, '#general [role="switch"][aria-label="新标签页排在工作区首位"]');
  await check('same preference, no reorder', data => {
    assert.equal(data.stored.settings.newWorkspaceTabFirst, false);
    assert.deepEqual(rows(data, null), expected);
  });
  const removed = [];
  for (let i = 0; i < 5; i++) removed.push(await add(false));
  const last = await add(false);
  await run(list => chrome.tabs.remove(list), removed);
  expected.splice(expected.indexOf(removed[0]), removed.length);
  await check('saved order exceeds next Chrome index', data => {
    assert.ok(removed.every(id => !data.tabs[id]));
    assert.ok(data.tabs[last].order > data.native.length);
    assert.deepEqual(rows(data, null), expected);
  });
  await add(false);
  await add(false, true);
});

test('R02 折叠和搜索状态下工作区加号展开树并保留分隔线', async t => {
  const { browser, create, workspace, command, check, panel, click, clickPlus } = await setup(t);
  const id = await workspace('Target');
  const root = await create('searchable', id);
  const { divider } = await command('ADD_DIVIDER', { workspaceId: id, label: 'Keep' });
  const plus = `#${card(id)} [title="在工作区中新建标签页"]`;
  await click(`#${card(id)} .ws-collapse-btn`);
  await check('collapsed', data => assert.equal(rows(data, id).length, 0));
  const first = await clickPlus(plus, id, true);
  const firstId = first.native.find(tab => tab.active).id;
  assert.deepEqual(rows(first, id), [firstId, root]);
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'searchable' });
  await check('filtered', data => {
    assert.equal(data.search, 'searchable');
    assert.deepEqual(rows(data, id), [root]);
  });
  const second = await clickPlus(plus, id, true);
  const secondId = second.native.find(tab => tab.active).id;
  const expected = [secondId, firstId, root];
  const nativeOrder = data => data.native.filter(tab => data.tabs[tab.id].workspaceId === id).map(tab => tab.id);
  assert.deepEqual(rows(second, id), expected);
  assert.deepEqual(nativeOrder(second), expected);
  const layout = [...expected.map(tabId => ({ kind: 'tab', tabId })), { kind: 'divider', id: divider.id }];
  assert.deepEqual(second.workspaces.find(ws => ws.id === id).rootOrder, layout);

  const options = await browser.page('options.html');
  const toggle = '#general [role="switch"][aria-label="新标签页排在工作区首位"]';
  const checked = value => options.run((sel, v) =>
    document.querySelector(sel)?.getAttribute('aria-checked') === String(v), toggle, value).catch(() => false);
  await options.cdp('Page.bringToFront');
  await until(() => checked(true), 'workspace plus defaults to first');
  await clickElement(options, toggle);
  await check('switch saved without moving existing rows', data => {
    assert.equal(data.stored.settings.newWorkspaceTabFirst, false);
    assert.deepEqual(rows(data, id), expected);
  });
  await options.cdp('Page.reload');
  await until(() => checked(false), 'workspace plus preference restored');
  const last = await clickPlus(plus, id);
  const lastId = last.native.find(tab => tab.active).id;
  assert.deepEqual(nativeOrder(last), [...expected, lastId]);
  assert.deepEqual(last.workspaces.find(ws => ws.id === id).rootOrder, [...layout, { kind: 'tab', tabId: lastId }]);
  await options.cdp('Page.bringToFront');
  await clickElement(options, toggle);
  await check('switch back to first', data => assert.equal(data.stored.settings.newWorkspaceTabFirst, true));
  const again = await clickPlus(plus, id, true);
  assert.deepEqual(rows(again, id), [again.native.find(tab => tab.active).id, ...expected, lastId]);
});

test('R03 未分组和工作区菜单提供三个操作和三个整理开关，查看说明不改变分组', async t => {
  const { create, workspace, check, click, command, run } = await setup(t);
  const original = await workspace('Existing');
  const anchor = await create('anchor', original);
  const a = await create('one');
  const b = await create('two');
  await command('SET_TAB_TAG', { tabId: a, tag: marker });
  const before = await check('before organize');
  const icons = selector => run(sel => [...document.querySelector(sel).querySelectorAll(':scope > button > svg')]
    .map(svg => [svg.getAttribute('class'), svg.getAttribute('width')]), selector);
  assert.deepEqual(await icons('.ungrouped-actions'), await icons('.ws-card .ws-header-right'));
  for (const id of [null, original]) {
    const trigger = '#' + card(id) + ' [title="整理与清扫标签页"]';
    await click(trigger);
    const menu = '#' + card(id) + ' .ws-organize-menu[data-presence="open"]';
    await until(() => run(sel => !!document.querySelector(sel), menu), 'organize menu');
    assert.deepEqual(await run(sel => [...document.querySelectorAll(sel + ' .popover-item')]
      .map(el => el.querySelector('.ws-organize-label, span:last-child')?.textContent.trim()), menu), ['整理', '清扫', '清扫并整理']);
    assert.equal(await run(sel => document.querySelectorAll(sel + ' .ws-organize-more-btn').length, menu), 2);
    // Combined button must span the full inner menu width just like the split rows above it.
    assert.ok(await run(sel => {
      const row = document.querySelector(sel + ' .ws-organize-row').getBoundingClientRect();
      const combined = document.querySelector(sel + ' .combined-entry > .popover-item').getBoundingClientRect();
      return Math.abs(row.width - combined.width) < 1;
    }, menu), 'combined entry button fills full menu row width');
    await click(menu + ' [aria-label="整理更多设置"]');
    await until(() => run(sel => !!document.querySelector(sel + ' [role="switch"]'), menu), 'organize subpanel');
    assert.deepEqual(await run(sel => [...document.querySelectorAll(sel + ' [role="switch"]')].map(el => el.ariaLabel), menu),
      ['是否使用 AI', '移入已有或新建工作区', '允许 AI 拆开并重组现有树']);
    await click(trigger);
    await until(() => run(() => !document.querySelector('.ws-organize-menu')), 'close organize menu');
    await click(trigger);
    await click(menu + ' .combined-entry button');
    await until(() => run(() => !!document.querySelector('.combined-dialog .combined-summary')), 'local combined preview');
    assert.ok(await run(() => !!document.querySelector('.combined-dialog .local-plan-hint button') &&
      !document.querySelector('.ai-key-dialog, .ai-consent, .ai-target') &&
      [...document.querySelectorAll('.combined-heading small')].every(el => el.textContent === '本地')));
    assert.equal(await run(() => !!document.querySelector('.combined-dialog .ai-scope-switch')), false);
    await click('.combined-dialog .ws-dialog-btn-ghost');
    await until(() => run(() => !document.querySelector('dialog[open]')), 'cancel preview');
    const settings = (await command('GET_STATE')).state.settings;
    assert.ok(settings.organizeUseAi && settings.cleanupUseAi, 'temporary local fallback preserves both switches');
  }
  await check('unchanged after inspecting menus', data => {
    assert.deepEqual(data.workspaces, before.workspaces);
    assert.deepEqual(rows(data, null), rows(before, null));
    assert.equal(data.tabs[a].workspaceId, null);
    assert.equal(data.tabs[b].workspaceId, null);
    assert.deepEqual(rows(data, original), [anchor]);
    assert.deepEqual(data.tabs[a].manualTag, marker);
    assert.deepEqual(ids(data.native), ids(before.native));
  });
});

test('R03b 未配置服务时直接本地整理和预览清扫，保留 AI 偏好且不跨工作区', async t => {
  const { create, workspace, check, click, command, run, browser } = await setup(t);
  const worker = await browser.attach(browser.worker.targetId);
  await worker.run(() => {
    globalThis.requests = 0;
    globalThis.fetch = async () => { globalThis.requests++; return Response.error(); };
  });
  const original = await workspace('本地整理');
  const prefs = (await command('GET_STATE')).state.settings;
  assert.ok(!prefs.deepseekApiKey && prefs.organizeUseAi && prefs.cleanupUseAi);
  await command('UPDATE_SETTINGS', { settings: { ...prefs, organizeMoveToWorkspaces: true } });
  for (const id of [original, null]) {
    const a = await create('one', id);
    const b = await create('one', id);
    const c = await create('two', id);
    const before = await check('before local actions');
    const trigger = '#' + card(id) + ' [title="整理与清扫标签页"]';
    const menu = '#' + card(id) + ' .ws-organize-menu[data-presence="open"]';
    await click(trigger);
    await until(() => run(s => !!document.querySelector(s), menu), 'open local menu');
    assert.equal(await run(() => !!document.querySelector('.ws-organize-badge')), false);
    await click(menu + ' .ws-organize-row:nth-child(2) .popover-item');
    await until(() => run(() => !!document.querySelector('.ws-cleanup-dialog[open] .local-plan-hint button') &&
      !!document.querySelector('.cleanup-row.is-checked') && !document.querySelector('.ws-organize-menu')), 'local cleanup');
    assert.deepEqual(ids((await check('preview only')).native), ids(before.native));
    await click('.ws-cleanup-dialog .ws-dialog-btn-ghost');
    await until(() => run(() => !document.querySelector('dialog[open]')), 'dismiss local cleanup');
    await click(trigger);
    await click(menu + ' .combined-entry button');
    await until(() => run(() => !!document.querySelector('.combined-summary') &&
      !document.querySelector('.ws-organize-menu')), 'combined preview');
    assert.ok(await run(() => !document.querySelector('.ai-target') && !!document.querySelector('.combined-dialog .local-plan-hint')));
    await click('.combined-dialog .ws-dialog-btn-ghost');
    await click(trigger);
    await click(menu + ' .ws-organize-row .popover-item');
    await until(() => run(() => !!document.querySelector('.sp-toast button') &&
      !document.querySelector('dialog[open], .ws-organize-menu')), 'local organize result');
    await check('local only', data => {
      assert.ok(data.settings.organizeUseAi && data.settings.cleanupUseAi && data.settings.organizeMoveToWorkspaces);
      assert.deepEqual(ids(data.native), ids(before.native));
      assert.equal(data.workspaces.length, before.workspaces.length);
      assert.equal(data.tabs[a].workspaceId, id);
      assert.equal(data.tabs[b].workspaceId, id);
      if (id) assert.ok(data.workspaces.find(ws => ws.id === id).dividers.length);
      else assert.ok([a,b,c].some(tabId => data.tabs[tabId].ungroupedDividers?.before.length));
    });
  }
  assert.equal(await worker.run(() => globalThis.requests), 0);
});

test('R04 移至未分组子级后连续两次关闭、原生恢复，不回旧分组或多开', async t => {
  const { create, workspace, command, run, check, fixture } = await setup(t);
  const old = await workspace('Old');
  const anchor = await create('anchor', old);
  const parent = await create('parent');
  let moved = await create('moved', old);
  await command('SET_TAB_TAG', { tabId: moved, tag: marker });
  await command('MOVE_TAB', { tabId: moved, targetWorkspaceId: null, targetParentTabId: parent });
  function verify(data) {
    assert.equal(data.tabs[moved]?.workspaceId, null);
    assert.equal(data.tabs[moved].parentTabId, parent);
    assert.deepEqual(data.tabs[moved].manualTag, marker);
    assert.deepEqual(rows(data, old), [anchor]);
    assert.deepEqual(rows(data, null).slice(0, 2), [parent, moved]);
    assert.equal(data.native.filter(tab => tab.url === fixture.url('moved')).length, 1);
  }
  await check('moved out of original group', verify);
  for (let i = 0; i < 2; i++) {
    await run(id => chrome.tabs.remove(id), moved);
    const closed = await check('removed before restore', data => {
      assert.ok(!data.tabs[moved]);
      assert.ok(!data.rows.some(row => row.id === moved));
    });
    const session = await until(() => run(async url =>
      (await chrome.sessions.getRecentlyClosed()).find(item => item.tab?.url === url)?.tab.sessionId,
    fixture.url('moved')), 'closed session available');
    const { tab } = await run(id => chrome.sessions.restore(id), session);
    assert.notEqual(tab.id, moved);
    moved = tab.id;
    await check('native restore keeps last parent, tag and exact survivors', data => {
      verify(data);
      assert.deepEqual(ids(data.native.filter(tab => tab.id !== moved)), ids(closed.native));
    });
  }
});

test('R05 后台关闭不抢焦点，侧栏连续关闭按最近访问返回', async t => {
  const { create, check, click, run } = await setup(t);
  const a = await create('a');
  const b = await create('b');
  const c = await create('c');
  const background = await create('background');
  const close = id => click(`#tab-row-${id} [aria-label="关闭标签"]`);
  const active = (data, id) => {
    assert.deepEqual(ids(data.native.filter(tab => tab.active)), [id]);
    assert.deepEqual(ids(data.rows.filter(row => row.active)), [id]);
  };
  const before = await check('all visits ready');
  await run(async order => {
    for (const id of order) await chrome.tabs.update(id, { active: true });
  }, [b, a, c]);
  await close(background);
  await check('background close', data => {
    assert.ok(!data.tabs[background]);
    active(data, c);
  });
  await close(c);
  await until(() => run(id => !!document.querySelector(`#tab-row-${id}.is-active`), a), 'first return to A');
  await close(a);
  await check('second return to B', data => {
    active(data, b);
    assert.deepEqual(ids(data.native), ids(before.native.filter(tab => ![background, a, c].includes(tab.id))));
  });
});

test('R06 同名工作区、未分组三份同网址在后台重启和扩展重载后仍各自独立', async t => {
  const { create, workspace, command, browser, panel, check } = await setup(t);
  const left = await workspace('Same');
  const parent = await create('parent', left);
  const child = await create('same', left, parent);
  const sibling = await create('later', left, parent);
  const right = await workspace('Same');
  assert.notEqual(left, right);
  const other = await create('same', right);
  const loose = await create('same');
  for (const [tabId, label] of [[child, 'child'], [other, 'other'], [loose, 'loose']]) {
    await command('SET_TAB_TAG', { tabId, tag: { label, tone: 'soft' } });
  }
  const before = await check('distinct native group IDs', data => {
    assert.deepEqual(data.workspaces.filter(ws => ws.name === 'Same').map(ws => ws.id).sort(), [left, right].sort());
    assert.deepEqual(rows(data, left), [parent, sibling, child]);
    assert.deepEqual(rows(data, right), [other]);
    assert.ok(rows(data, null).includes(loose));
  });
  for (const resetSession of [false, true]) {
    if (resetSession) {
      // Simulate extension reload in this disposable profile. Native groups
      // and tab IDs survive, but the worker loses its session markers.
      await panel.run(() => chrome.storage.session.remove(['tabspace_layout_session', 'tabspace_startup_recovery_v1']));
    }
    const worker = (await browser.targets()).find(target => target.url === browser.worker.url);
    assert.ok(worker);
    await panel.cdp('ServiceWorker.enable');
    await panel.cdp('ServiceWorker.stopAllWorkers');
    await until(async () => !(await browser.targets()).some(target => target.targetId === worker.targetId), 'worker stopped');
    await check(`no reparenting, merging, or reordered siblings (reset session=${resetSession})`, data => {
      assert.deepEqual(ids(data.native), ids(before.native));
      for (const id of [left, right, null]) assert.deepEqual(rows(data, id), rows(before, id));
      for (const id of [parent, child, sibling, other, loose]) {
        for (const key of ['workspaceId', 'parentTabId', 'manualTag', 'url']) {
          assert.deepEqual(data.tabs[id]?.[key], before.tabs[id][key], `${key} of ${id}`);
        }
      }
    });
    assert.equal(await panel.run(async () => Boolean(await chrome.alarms.get('tabspace_recover_workspaces'))), false);
  }

  // Reload from the extension manager in this disposable browser. The panel
  // itself is destroyed, so verify the new worker and durable data directly.
  await panel.run(() => chrome.storage.session.set({ reloadMarker: true }));
  await reloadExtension(browser);
  const observer = await browser.page('manifest.json');
  const after = await until(() => observer.run(async () => {
    await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    const session = await chrome.storage.session.get(['reloadMarker', 'tabspace_layout_session']);
    if (!session.tabspace_layout_session) return null;
    const { tabspace_state_v1: stored } = await chrome.storage.local.get('tabspace_state_v1');
    return { stored, marker: !!session.reloadMarker, native: await chrome.tabs.query({}) };
  }), 'extension finished startup');
  assert.equal(after.marker, false);
  assert.ok(after.stored.tabs[sibling].order < after.stored.tabs[child].order);
  for (const id of [parent, child, sibling, other, loose]) {
    const tab = after.stored.tabs[id];
    assert.equal(tab.workspaceId, before.tabs[id].workspaceId);
    assert.equal(tab.parentTabId, before.tabs[id].parentTabId);
    assert.deepEqual(tab.manualTag, before.tabs[id].manualTag);
    const groupId = after.stored.workspaces.find(ws => ws.id === tab.workspaceId)?.chromeGroupId ?? -1;
    assert.equal(after.native.find(t => t.id === id)?.groupId, groupId);
  }
  assert.ok(after.stored.workspaces.every(ws => !ws.recoveryTabs?.length));
});

test('R07 页面字段晚于重试出现，标签随字段变化，手动标签优先', async t => {
  const { create, fixture, browser, command, check } = await setup(t);
  const id = await create('issue');
  const page = await browser.attach((await browser.targets()).find(target => target.url === fixture.url('issue')).targetId);
  const { settings } = (await command('GET_STATE')).state;
  const rules = settings.tagRules.filter(rule => ['rule-ones-bug', 'rule-ones-req'].includes(rule.id))
    .map(rule => ({ ...rule, enabled: true, urlPattern: '/daily/issue' }));
  assert.equal(rules.length, 2);
  await command('UPDATE_SETTINGS', { settings: { ...settings, tagRules: rules } });
  // Deliberately exceed the background's 800 + 1500 + 2500 + 4000 ms retries.
  await delay(10_000);
  await check('no field yet', data => assert.equal(data.tabs[id].autoTag, null));
  await page.run(() => {
    const form = document.createElement('div');
    form.className = 'base-task-detail-form';
    form.innerHTML = '<a href="?issueTypeUUID=local">缺陷</a>';
    document.body.append(form);
  });
  const expectTag = label => check(label, data => {
    assert.equal((data.tabs[id].manualTag ?? data.tabs[id].autoTag)?.label, label);
    assert.equal(data.rows.find(row => row.id === id)?.tag, label);
  });
  await expectTag('ones-缺陷');
  await page.run(() => { document.querySelector('.base-task-detail-form a').textContent = '需求'; });
  await expectTag('ones-需求');
  await command('SET_TAB_TAG', { tabId: id, tag: marker });
  await page.run(() => { document.querySelector('.base-task-detail-form a').textContent = '缺陷'; });
  await delay(500); // Give the 250 ms content observer a chance to overwrite the manual tag.
  await expectTag(marker.label);
});

test('R08 窄停靠侧栏保留工作区名称、九层树标题和操作入口', async t => {
  const { panel, run, workspace, create, click } = await setup(t);
  const id = await workspace('深层标签与笔记');
  const root = '#' + card(id);
  let parent = null;
  for (let i = 0; i < 9; i++) parent = await create('long-review-title-' + i, id, parent);
  const measure = () => run(async selector => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const ws = document.querySelector(selector);
    const content = ws.closest('.sp-content');
    const title = ws.querySelector('.ws-title');
    const widths = [...ws.querySelectorAll('.tab-title')].map(node => node.clientWidth);
    const controls = [...ws.querySelectorAll('.ws-header-right > button')];
    return {
      width: innerWidth, name: title.clientWidth, widths,
      overflow: content.scrollWidth > content.clientWidth,
      visibleControls: controls.filter(button => {
        const r = button.getBoundingClientRect();
        return r.width && r.left >= 0 && r.right <= innerWidth &&
          button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }).length,
    };
  }, root);
  for (const width of [220, 260, 320, 360, 420]) {
    await panel.cdp('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
    const layout = await measure();
    assert.equal(layout.width, width);
    assert.equal(layout.widths.length, 9);
    assert.ok(layout.name >= 60 && Math.min(...layout.widths) >= 60, JSON.stringify(layout));
    assert.equal(layout.visibleControls, 3, JSON.stringify(layout));
    assert.equal(layout.overflow, false);
    if (width !== 220) continue;
    await click(root + ' .ws-collapse-btn');
    await until(() => run(sel => !document.querySelector(sel + ' .tab-row'), root), 'tree collapsed');
    assert.ok(await run(sel => {
      const count = document.querySelector(sel + ' .ws-count');
      return count.clientWidth > 0 && count.textContent === '9';
    }, root), 'collapsed count missing');
    await click(root + ' .ws-collapse-btn');
    await until(() => run(sel => document.querySelectorAll(sel + ' .tab-row').length === 9, root), 'tree reopened');
    await click(root + ' .ws-header-right > button[title="更多操作"]');
    await until(() => run(sel => {
      const menu = document.querySelector(sel + ' .ws-header-right .popover-menu[data-presence="open"]');
      const rect = menu?.getBoundingClientRect();
      return rect && rect.left >= 0 && rect.right <= innerWidth;
    }, root), 'workspace menu fits');
    await click(root + ' .ws-header-right .popover-item:has(.lucide-pencil)');
    await until(() => run(sel => document.querySelector(sel + ' .ws-title-input')?.clientWidth >= 60, root), 'rename fits');
    for (const type of ['keyDown', 'keyUp']) {
      await panel.cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    }
    await until(() => run(sel => document.querySelector(sel + ' .ws-title')?.textContent === '深层标签与笔记', root), 'rename cancelled');
  }
});

test('R09 紧凑工具栏和待办月历在窄侧栏内完整显示', async t => {
  const { panel, run, workspace, click } = await setup(t);
  const root = '#' + card(await workspace('项目排期'));
  await click(root + ' [aria-label="更多操作"]');
  await click(root + ' .ws-more-menu [role="switch"]');
  await until(() => run(sel => !!document.querySelector(sel + ' .todo-view-toggle'), root), 'todos');
  await click(root + ' .todo-view-toggle-btn:last-child');
  await until(() => run(sel => !!document.querySelector(sel + ' .todo-cal-grid'), root), 'calendar');
  for (const width of [220, 260, 320, 360]) {
    await panel.cdp('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
    const layout = await run(async sel => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const ws = document.querySelector(sel);
      const cells = [...ws.querySelectorAll('.todo-cal-cell')];
      const bounds = ws.getBoundingClientRect();
      const outOfBounds = [...ws.querySelectorAll('.todo-view-bar, .todo-add-box, .todo-cal-nav, .todo-cal-day-num')]
        .filter(el => {
          const rect = el.getBoundingClientRect();
          return rect.left < bounds.left || rect.right > bounds.right;
        });
      return {
        days: cells.length,
        clipped: outOfBounds.map(el => el.className),
        header: document.querySelector('.sp-header-row').offsetHeight,
      };
    }, root);
    assert.ok(layout.days >= 28);
    assert.deepEqual(layout.clipped, [], JSON.stringify({ width, layout }));
    assert.ok(layout.header <= (width >= 320 ? 32 : 64), JSON.stringify({ width, layout }));
  }
});

test('R10 工作区整理与清理共用菜单，点击问号只切换说明', async t => {
  const { panel, run, workspace, click, command, create, check } = await setup(t);
  const initial = await command('GET_STATE');
  await command('UPDATE_SETTINGS', { settings: { ...initial.state.settings, organizeUseAi: false, cleanupUseAi: false } });
  const id = await workspace('整理说明');
  const root = '#' + card(id);
  const { state } = await command('GET_STATE');
  await command('UPDATE_SETTINGS', { settings: { ...state.settings, deepseekApiKey: 'test-only' } });
  await click(root + ' [aria-label="整理工作区"]');
  const menu = root + ' .ws-organize-menu';
  await until(() => run(sel => document.querySelector(sel)?.dataset.presence === 'open', menu), 'organize menu');
  assert.deepEqual(await run(sel => [...document.querySelectorAll(sel + ' .popover-item')]
    .map(el => el.querySelector('.ws-organize-label, span:last-child')?.textContent.trim()), menu), ['整理', '清扫', '清扫并整理']);
  await click(menu + ' [aria-label="整理更多设置"]');
  await until(() => run(sel => document.querySelector(sel + ' [aria-label="是否使用 AI"]')?.getAttribute('aria-checked') === 'false' &&
    document.querySelector(sel + ' [aria-label="移入已有或新建工作区"]')?.disabled === true &&
    document.querySelector(sel + ' .ws-organize-help')?.textContent.includes('本机整理'), menu), 'local organize subpanel');
  await click(menu + ' [aria-label="是否使用 AI"]');
  await until(() => run(sel => document.querySelector(sel + ' [aria-label="是否使用 AI"]')?.getAttribute('aria-checked') === 'true' &&
    document.querySelector(sel + ' [aria-label="移入已有或新建工作区"]')?.disabled === false &&
    document.querySelector(sel + ' .ws-organize-help')?.textContent.includes('先预览'), menu), 'AI organize subpanel');
  await click(menu + ' [aria-label="移入已有或新建工作区"]');
  await until(() => run(sel => document.querySelector(sel + ' [aria-label="移入已有或新建工作区"]')?.getAttribute('aria-checked') === 'true' &&
    document.querySelector(sel + ' .ws-organize-help')?.textContent.includes('移入已有或新建工作区'), menu), 'move to workspaces help');
  await click(menu + ' [aria-label="移入已有或新建工作区"]');
  // Pressing Escape inside subpanel returns to root menu instead of closing.
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until(() => run(sel => document.querySelector(sel)?.dataset.subpanel === 'root', menu), 'Escape pops back to root menu');
  await click(menu + ' [aria-label="清扫更多设置"]');
  await until(() => run(sel => document.querySelector(sel + ' .ws-organize-help')
    ?.textContent.includes('只关闭选中'), menu), 'cleanup subpanel help');
  for (const width of [220, 260, 320]) {
    await panel.cdp('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
    assert.ok(await run(sel => {
      const el = document.querySelector(sel);
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth &&
        [...el.querySelectorAll('button')].every(btn => btn.getBoundingClientRect().right <= rect.right);
    }, menu), 'subpanel fits at ' + width);
  }
  await click(menu + ' .ws-organize-back');
  await until(() => run(sel => document.querySelector(sel)?.dataset.subpanel === 'root', menu), 'back to root menu');
  for (const width of [220, 260, 320]) {
    await panel.cdp('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
    assert.ok(await run(sel => {
      const el = document.querySelector(sel);
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth &&
        [...el.querySelectorAll('button')].every(btn => btn.getBoundingClientRect().right <= rect.right);
    }, menu), 'root menu fits at ' + width);
  }
  // An empty workspace exercises the AI preview's local validation without sending page data.
  await click(menu + ' .popover-item:has(.lucide-sparkles)');
  await until(() => run(() => document.querySelector('.ai-organize-dialog[open]')?.textContent
    .includes('至少需要 2 个根级标签')), 'AI preview validation');
  await click('.ai-organize-dialog [aria-label="关闭"]');
  await create('first', id);
  await create('second', id);
  await click(root + ' [aria-label="整理工作区"]');
  await click(menu + ' [aria-label="整理更多设置"]');
  await until(() => run(sel => document.querySelector(sel + ' [aria-label="是否使用 AI"]')?.getAttribute('aria-checked') === 'true', menu), 'AI switch persisted');
  await click(menu + ' [aria-label="是否使用 AI"]');
  await until(() => run(sel => document.querySelector(sel + ' [aria-label="是否使用 AI"]')?.getAttribute('aria-checked') === 'false', menu), 'AI switch off');
  await click(menu + ' .ws-organize-back');
  await click(menu + ' .ws-organize-row .popover-item:has(.lucide-zap)');
  await check('workspace smart grouping', data => {
    assert.ok(data.workspaces.find(ws => ws.id === id).dividers.length > 0);
  });
});

test('R11 合并入口的清理预览可取消，确认只关闭当前范围内的重复页', async t => {
  const { workspace, create, check, click, run, command } = await setup(t);
  const initial = await command('GET_STATE');
  await command('UPDATE_SETTINGS', { settings: { ...initial.state.settings, organizeUseAi: false, cleanupUseAi: false } });
  const id = await workspace('测试清理');
  const inside = [await create('inside', id), await create('inside', id)];
  const outside = [await create('outside'), await create('outside')];
  const baseline = await check('two duplicate pairs');
  async function preview(scope, title) {
    const root = '#' + card(scope);
    await click(root + ' button:has(> .lucide-sparkles)');
    await click(root + '  .ws-organize-menu .ws-organize-row:nth-child(2) .popover-item');
    await until(() => run(expected => {
      const dialog = document.querySelector('.ws-cleanup-dialog[open]');
      // The welcome and settings tabs may also be listed as duplicates before the fixture.
      return !document.querySelector('.ws-organize-menu') && !!dialog &&
        [...dialog.querySelectorAll('.cleanup-row.is-checked .cleanup-row-title')]
          .some(row => row.textContent.trim() === 'Daily ' + expected);
    }, title), 'cleanup preview for ' + title);
    assert.deepEqual(ids((await check('preview only')).native), ids(baseline.native));
  }
  await preview(null, 'outside');
  await click('.ws-cleanup-dialog .ws-dialog-btn-ghost');
  await until(() => run(() => !document.querySelector('.ws-cleanup-dialog')), 'cancel cleanup');
  await preview(id, 'inside');
  await click('.ws-cleanup-dialog .ws-dialog-btn-danger');
  await check('workspace cleanup only', data => {
    assert.equal(data.native.length, baseline.native.length - 1);
    assert.equal(inside.filter(tabId => data.tabs[tabId]).length, 1);
    assert.ok(outside.every(tabId => data.tabs[tabId]?.workspaceId === null));
  });
});

test('R12 未分组更多菜单在窄侧栏可用，改名、换色、分隔线不改变原生分组', async t => {
  const { panel, create, workspace, check, run, click, command } = await setup(t);
  const original = await workspace('已有工作区');
  await create('anchor', original);
  const root = await create('loose');
  const child = await create('child', null, root);
  const before = await check('before menu');
  const section = '#ungrouped-card';
  const more = section + ' .ungrouped-actions > [title="更多操作"]';
  const menu = section + ' .ws-more-menu';
  const open = async () => {
    await click(more);
    await until(() => run(sel => {
      const popup = document.querySelector(sel);
      const rect = popup?.getBoundingClientRect();
      return popup?.dataset.presence === 'open' && rect.left >= 0 && rect.right <= innerWidth &&
        rect.bottom <= innerHeight && popup.scrollWidth <= popup.clientWidth;
    }, menu), 'more menu fits');
  };
  const key = async (key, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) {
      await panel.cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode });
    }
  };
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 220, height: 760, deviceScaleFactor: 1, mobile: false });
  await open();
  assert.deepEqual(await run(sel => [...document.querySelectorAll(sel + ' .popover-item')].map(x => x.textContent.trim()), menu),
    ['重命名', '新建虚拟标签页', '添加分隔线', '待办', 'AI 精简全部标题']);
  await key('Escape', 27);
  await until(() => run(sel => !document.querySelector(sel), menu), 'menu dismissed');
  await open();
  await click(menu + ' [title="松绿"]');
  await until(() => run(sel => document.querySelector(sel)?.dataset.wsColor === 'green', section), 'color applied');
  await open();
  await click(menu + ' .popover-item:has(.lucide-pencil)');
  await until(() => run(() => document.activeElement.matches('.ws-title-input')), 'editing name');
  await panel.cdp('Input.insertText', { text: '临时收件箱' });
  await key('Enter', 13);
  await check('saved appearance', data => {
    const saved = data.stored.defaultWorkspaces.find(ws => ws.windowId === data.tabs[root].windowId);
    assert.equal(saved.name, '临时收件箱');
    assert.equal(saved.color, 'green');
    assert.deepEqual(data.stored.settings.ungroupedAppearance, {});
  });
  await click(section + ' .ungrouped-title');
  await until(() => run(sel => !document.querySelector(sel + ' .tab-row'), section), 'collapsed');
  await open();
  await click(menu + ' .popover-item:has(.lucide-separator-horizontal)');
  await check('divider after active subtree', data => {
    assert.equal(data.tabs[root].ungroupedDividers?.after.length, 1);
    assert.equal(data.tabs[child].parentTabId, root);
    assert.deepEqual(rows(data, null), rows(before, null));
  });
  const divider = section + ' .tree-divider-row';
  const hover = async () => {
    const point = await run(sel => {
      const rect = document.querySelector(sel).getBoundingClientRect();
      return { x: rect.left + 10, y: rect.top + rect.height / 2 };
    }, divider);
    await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  };
  await hover();
  await click(divider + ' [title="编辑分隔线标题"]');
  await panel.cdp('Input.insertText', { text: '稍后' });
  await key('Enter', 13);
  await until(() => run(sel => document.querySelector(sel + ' .tree-divider-label')?.textContent === '稍后', divider), 'divider renamed');
  await hover();
  await click(divider + ' [title="删除分隔线"]');
  await check('deleted', data => assert.equal(data.tabs[root].ungroupedDividers, undefined));
  await command('UNDO');
  await check('undo only the divider deletion', data => {
    assert.equal(data.tabs[root].ungroupedDividers?.after[0].label, '稍后');
    assert.deepEqual(data.workspaces, before.workspaces);
    assert.deepEqual(ids(data.native), ids(before.native));
    assert.deepEqual(rows(data, null), rows(before, null));
  });
});

test('R13 拖动标签时按目标层级留出虚线框，松手后落在预览的位置', async t => {
  const { create, workspace, panel, run, check, command } = await setup(t);
  const id = await workspace('Reading');
  const source = await create('notes', id);
  const root = await create('articles', id);
  const child = await create('chapter', id, root);
  const mouse = (type, x, y) => panel.cdp('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  const bounds = selector => run(sel => document.querySelector(sel)?.getBoundingClientRect().toJSON(), selector);
  const slot = '.tab-drop-indicator';
  const settle = () => until(() => run(() => !document.querySelector('.tree-list.is-removing')), 'rows settled');
  const start = async () => {
    await settle();
    const row = await until(() => run(id => {
      const el = document.getElementById('tab-row-' + id);
      const rect = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(rect.left + 64, rect.top + rect.height / 2)) && rect.toJSON();
    }, source), 'source returned to its final location');
    await mouse('mousePressed', row.left + 64, row.top + row.height / 2);
    await mouse('mouseMoved', row.left + 72, row.top + row.height / 2);
    await until(() => run(id => {
      const el = document.querySelector(`#tab-row-${id}.is-drag-source`);
      return el && !el.checkVisibility({ visibilityProperty: true }) && !!document.querySelector('.tab-drag-preview');
    }, source), 'only floating preview visible');
  };
  const parent = await bounds(`#tab-row-${root}`);
  const before = await bounds(`#tab-row-${child}`);
  const x = before.left + 70;
  await start();
  await mouse('mouseMoved', x, before.top + 3);
  const grab = await until(async () => {
    const preview = await bounds('.tab-drag-preview');
    return preview && Math.abs((before.top + 3) - (preview.top + preview.height / 2)) < 1 && preview;
  }, 'pointer stays on floating tab');
  const scale = grab.width / await run(() => document.querySelector('.tab-drag-preview').offsetWidth);
  assert.ok(Math.abs(x - grab.left - 64 * scale) <= 1, 'horizontal grab offset is preserved');
  const box = await until(() => bounds(slot), 'insert before child');
  assert.equal(await run(sel => getComputedStyle(document.querySelector(sel)).borderStyle, slot), 'dashed');
  assert.equal(box.height, before.height);
  assert.equal(box.top, before.top);
  await settle();
  assert.ok(box.left > parent.left && box.bottom <= (await bounds(`#tab-row-${child}`)).top);
  await mouse('mouseMoved', x, box.top + box.height / 2);
  await mouse('mouseReleased', x, box.top + box.height / 2);
  await check('drop inside the placeholder', data => {
    assert.equal(data.tabs[source].parentTabId, root);
    assert.deepEqual(rows(data, id), [root, source, child]);
  });
  assert.ok(!await bounds(slot));

  await start();
  await until(() => run(id => document.getElementById(`tab-row-${id}`).getAnimations()
    .some(anim => anim.effect.getKeyframes().some(frame => frame.transform?.includes('translate'))), child),
    'following child slides up');
  await settle();
  assert.equal((await bounds(`#tab-row-${child}`)).top, before.top, 'following child fills source position');
  assert.ok(!await bounds(slot), 'lifting does not immediately open a new slot');
  await mouse('mouseMoved', x, parent.bottom - 3);
  const after = await until(() => bounds(slot), 'insert after expanded parent');
  assert.equal(after.left, parent.left);
  assert.ok(after.top >= (await bounds(`#tab-row-${child}`)).bottom);
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await mouse('mouseReleased', x, parent.bottom - 3);
  // Leave the parent before setting up the next drag. Its delayed details popover
  // can otherwise cover the source as the rows slide back after Escape.
  await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1, buttons: 0 });
  await until(async () => !await bounds(slot), 'dismiss placeholder');
  await check('cancel preserves tree', data => assert.deepEqual(rows(data, id), [root, source, child]));
  await until(async () => !await bounds('.tab-drag-preview'), 'cancel animation');

  const { divider } = await command('ADD_DIVIDER', { workspaceId: id, label: 'Later' });
  await until(() => bounds('.tree-divider-row'), 'divider');
  await start();
  await settle();
  const line = await bounds('.tree-divider-row');
  await mouse('mouseMoved', x, line.bottom - 3);
  const below = await until(() => bounds(slot), 'insert after divider');
  assert.equal(below.height, before.height, "Single tabs use the normal row height when promoted");
  assert.ok(below.top >= line.bottom);
  await mouse('mouseReleased', x, below.top + 10);
  await check('root after divider', data => {
    assert.equal(data.tabs[source].parentTabId, null);
    assert.deepEqual(data.workspaces.find(ws => ws.id === id).rootOrder.slice(-2), [
      { kind: 'divider', id: divider.id }, { kind: 'tab', tabId: source },
    ]);
  });

  await start();
  await mouse('mouseMoved', x, parent.top + parent.height / 2);
  await until(() => bounds(`#tab-row-${root}.drag-over-tab`), 'nest highlight');
  const nested = await until(() => bounds(slot), 'nest among existing children');
  assert.equal(nested.left, box.left);
  assert.equal(nested.top, before.bottom);
  await mouse('mouseReleased', x, parent.top + parent.height / 2);
  await check('nest on center', data => {
    assert.equal(data.tabs[source].parentTabId, root);
    assert.deepEqual(rows(data, id), [root, child, source]);
  });
  await settle();
  assert.equal((await bounds(`#tab-row-${source}`)).top, nested.top);

  await start();
  await mouse('mouseMoved', x, before.top + before.height / 2);
  await until(() => bounds(`#tab-row-${child}.drag-over-tab`), 'leaf highlight');
  const firstChild = await until(() => bounds(slot), 'first child preview');
  assert.ok(firstChild.left > nested.left);
  assert.equal(firstChild.top, before.bottom);
  assert.equal(firstChild.height, before.height);
  await mouse('mouseMoved', x, firstChild.top + firstChild.height / 2);
  await mouse('mouseReleased', x, firstChild.top + firstChild.height / 2);
  await check('drop on the new child slot', data => assert.equal(data.tabs[source].parentTabId, child));
  // The worker may publish the new parent before the landing slot unmounts.
  await until(async () => !await bounds(slot), 'child landing slot removed');
  await settle();
  assert.equal((await bounds(`#tab-row-${source}`)).top, firstChild.top);
  assert.ok(!await bounds(slot));
});

test('R14 工作区拖动保留抓取点，平滑补位，支持取消、排序和撤销', async t => {
  const { workspace, create, run, panel, check, command } = await setup(t);
  const a = await workspace('Reading');
  const b = await workspace('Planning');
  const c = await workspace('Writing');
  await create('notes', a);
  const selector = id => '#'+card(id);
  const rect = sel => run(s => document.querySelector(s)?.getBoundingClientRect().toJSON(), sel);
  const order = () => run(() => [...document.querySelectorAll('.sp-content > section')].map(el => el.id));
  const mouse = (type, x, y) => panel.cdp('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  const settle = () => until(() => run(() => !document.querySelector('.panel-drag-preview') &&
    [...document.querySelectorAll('.sp-content > section')].every(el =>
      !el.getAnimations().some(a => a.playState === 'running'))), 'cards settled');
  const start = async id => {
    const header = await rect(selector(id) + ' .ws-header');
    const x = Math.round(header.left + 65);
    const y = Math.round(header.top + 11);
    await mouse('mousePressed', x, y);
    await mouse('mouseMoved', x + 7, y);
    await until(() => rect('.panel-drag-preview'), 'floating header');
    assert.equal((await rect(selector(id))).height, 0, 'source no longer takes up space');
    return { x: x + 7, y, dx: x - header.left, dy: y - header.top };
  };
  await settle();
  const original = await order();
  const first = await rect(selector(a));
  const drag = await start(a);
  await until(() => run(sel => document.querySelector(sel).getAnimations().some(animation =>
    animation.effect.getKeyframes().some(frame => frame.transform?.includes('translate'))), selector(b)),
    'second card slides up');
  await until(async () => Math.abs((await rect(selector(b))).top - first.top) < 0.5, 'fills source position');
  const last = await rect(selector(c));
  const y = last.bottom - 5;
  await mouse('mouseMoved', drag.x, y);
  const slot = await until(() => rect('.panel-drop-indicator'), 'slot after last card');
  assert.ok(slot.top >= last.bottom);
  assert.equal(await run(() => getComputedStyle(document.querySelector('.panel-drop-indicator')).borderStyle), 'dashed');
  const preview = await rect('.panel-drag-preview');
  assert.ok(Math.abs(y - preview.top - drag.dy) <= 1);
  assert.ok(Math.abs(drag.x - preview.left - drag.dx) <= 2);
  await mouse('mouseReleased', drag.x, y);
  const expected = [card(null), card(b), card(c), card(a)];
  await until(async () => (await order()).join() === expected.join(), 'new order');
  await check('saved order', data => assert.deepEqual(data.stored.panelOrder.map(item => item.id), ['ungrouped', b, c, a]));
  await settle();
  const next = await start(a);
  const top = (await rect(selector(null))).top + 6;
  await mouse('mouseMoved', next.x, top);
  await until(() => rect('.panel-drop-indicator'), 'slot above ungrouped');
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await mouse('mouseReleased', next.x, top);
  await settle();
  assert.deepEqual(await order(), expected);
  assert.ok(!await rect('.panel-drop-indicator'));
  await command('UNDO');
  await until(async () => (await order()).join() === original.join(), 'undo restores original order');
});

test('R15 按下到拖起之间列表滚动时，标签和工作区浮卡仍跟住鼠标', async t => {
  const { panel, run, workspace } = await setup(t);
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 430, deviceScaleFactor: 2, mobile: false });
  const id = await workspace('Scroll');
  await run(async () => {
    for (let i = 0; i < 24; i++) await chrome.tabs.create({ active: false, url: 'about:blank' });
  });
  await until(() => run(() => document.querySelectorAll('#ungrouped-card .tab-row').length >= 24 &&
    !document.querySelector('.tree-list.is-removing')), 'scrollable list');
  const mouse = (type, x, y) => panel.cdp('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  const verify = async (selector, preview, delta) => {
    const point = await run(sel => {
      const el = document.querySelector(sel);
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const rect = el.getBoundingClientRect();
      return { x: rect.left + 80, y: Math.round(rect.top + rect.height / 3), top: rect.top, height: rect.height };
    }, selector);
    await mouse('mousePressed', point.x, point.y);
    // Scroll inertia can move the row before the pointer crosses the drag threshold.
    const actual = await run(dy => {
      const el = document.querySelector('.sp-content');
      const before = el.scrollTop;
      el.scrollTop += dy;
      return el.scrollTop - before;
    }, delta);
    assert.equal(actual, delta);
    await mouse('mouseMoved', 135, 195);
    await until(() => run(sel => !!document.querySelector(sel), preview), 'drag preview');
    await mouse('mouseMoved', 155, 220);
    await until(() => run(sel => !document.querySelector(sel).getAnimations().length, preview), 'lift settled');
    const bounds = await run(sel => document.querySelector(sel).getBoundingClientRect().toJSON(), preview);
    const grip = bounds.top + bounds.height * (point.y - point.top) / point.height;
    assert.ok(Math.abs(grip - 220) <= 1, `${preview} grab point at ${grip}, pointer at 220`);
    await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mouse('mouseReleased', 155, 220);
    await until(() => run(sel => !document.querySelector(sel), preview), 'preview dismissed');
  };
  await verify('#ungrouped-card .tree-branch:nth-of-type(11) > .tab-row', '.tab-drag-preview', 200);
  await verify(`#${card(id)} .ws-header`, '.panel-drag-preview', -200);
});

test('R16 撤销未分组关闭不能拆散同窗口的其他原生组', async t => {
  const { create, workspace, command, run, check } = await setup(t);
  const groups = [];
  for (const name of ['A', 'B']) {
    const ws = await workspace(name);
    const parent = await create(name + '-root', ws);
    groups.push([parent, await create(name + '-child', ws, parent), await create(name + '-tail', ws)]);
  }
  const loose = await create('loose');
  const target = await create('loose-child', null, loose);
  const before = await check('ready');
  const counts = () => run(async groups => {
    const tabs = await chrome.tabs.query({});
    return groups.map(ids => ids.filter(id => tabs.some(t => t.id === id && t.groupId !== -1)).length);
  }, groups);
  assert.deepEqual(await counts(), [3, 3]);
  await command('CLOSE_TAB', { tabId: target });
  await command('UNDO');
  assert.deepEqual(await counts(), [3, 3], 'undo must preserve every member');
  await command('REDO');
  assert.deepEqual(await counts(), [3, 3], 'redo must preserve every member');
  await command('UNDO');
  await check('native and persisted groups agree', data => {
    for (const id of groups.flat()) {
      assert.equal(data.tabs[id].workspaceId, before.tabs[id].workspaceId);
      assert.equal(data.tabs[id].parentTabId, before.tabs[id].parentTabId);
    }
  });
});

test('R17 原位修复只接收同窗口同网址的现有标签，保留分隔线和层级', async t => {
  const { create, workspace, command, check } = await setup(t);
  const ws = await workspace('Recovery');
  const anchorId = await create('anchor', ws);
  const { divider } = await command('ADD_DIVIDER', { workspaceId: ws, label: 'Section' });
  const parent = await create('parent');
  const child = await create('child', null, parent);
  const other = await create('unrelated');
  const before = await check('before repair');
  const groupId = before.tabs[anchorId].workspaceId === ws && before.workspaces.find(w => w.id === ws).chromeGroupId;
  const plan = { workspaceId: ws, groupId, windowId: before.tabs[parent].windowId, anchorId,
    members: [parent, child, anchorId].map(tabId => ({ tabId, parentTabId: before.tabs[tabId].parentTabId, url: before.tabs[tabId].url })),
    rootOrder: [{ kind: 'divider', id: divider.id }, { kind: 'tab', tabId: parent }, { kind: 'tab', tabId: anchorId }] };
  const repair = p => command('REPAIR_GROUPS', { plans: [p] });
  const invalid = structuredClone(plan);
  invalid.members[0].url += 'changed';
  assert.equal((await repair(invalid)).skipped, 1);
  assert.equal((await repair({ ...plan, groupId: -1 })).skipped, 1);
  assert.equal((await repair(plan)).repaired, 2);
  assert.equal((await repair(plan)).repaired, 0);
  await check('confirmed membership', data => {
    assert.deepEqual(ids(data.native), ids(before.native));
    assert.equal(data.tabs[parent].workspaceId, ws);
    assert.equal(data.tabs[child].parentTabId, parent);
    assert.equal(data.tabs[other].workspaceId, null);
    assert.deepEqual(data.workspaces.find(w => w.id === ws).rootOrder, plan.rootOrder);
    assert.deepEqual(rows(data, ws), [parent, child, anchorId]);
  });
});

test('R18 加载失败时显示重试，恢复后显示已保存的工作区', async t => {
  const { panel, run, workspace, create } = await setup(t);
  const id = await workspace('Retry');
  const tabId = await create('retry', id);
  await panel.cdp('Page.enable');
  await panel.cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{
    // Block both delivery paths. An unsolicited broadcast legitimately
    // completes initialization even if GET_STATE itself is unavailable.
    const subscribe = chrome.runtime.onMessage.addListener.bind(chrome.runtime.onMessage);
    chrome.runtime.onMessage.addListener = listener => subscribe((msg, ...args) => {
      if (window.allowReads || msg.type !== 'STATE_UPDATED') return listener(msg, ...args);
    });
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    window.failedReads = 0;
    chrome.runtime.sendMessage = (message, ...args) => {
      if (message.type === 'GET_STATE' && !window.allowReads) {
        window.failedReads++;
        return Promise.resolve({ok:false});
      }
      return send(message, ...args);
    };
  }` });
  await panel.cdp('Page.reload');
  await until(() => run(() => document.querySelector('.ws-empty[role=alert]')?.textContent.includes('工作区加载失败'))
    .catch(() => false), 'load failure visible');
  assert.ok(await run(() => window.failedReads >= 3));
  await run(() => { window.allowReads = true; document.querySelector('.ws-empty[role=alert] button').click(); });
  await until(() => run(tab => !!document.querySelector('#tab-row-' + tab) &&
    !document.querySelector('.ws-empty[role=alert]'), tabId), 'retry restores rows');
});

test('R19 待办按工作区开关，有数据时二次确认，重新开启保留内容', async t => {
  const { panel, run, workspace, click, command, check } = await setup(t);
  const id = await workspace('选题');
  const other = await workspace('哔哩哔哩');
  const root = '#' + card(id);
  const more = root + ' [aria-label="更多操作"]';
  const toggle = root + ' .ws-more-menu [role="switch"][aria-label="待办"]';
  const open = async () => {
    await click(more);
    await until(() => run(sel => document.querySelector(sel)?.closest('.ws-more-menu').dataset.presence === 'open', toggle), 'toggle visible');
  };
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 220, height: 760, deviceScaleFactor: 1, mobile: false });
  await open();
  assert.equal(await run(sel => document.querySelector(sel).getAttribute('aria-checked'), toggle), 'false');
  assert.equal(await run(() => document.querySelectorAll('.ws-segmented').length), 0);
  await click(toggle);
  await until(() => run(sel => !!document.querySelector(sel + ' .todo-view-toggle') && !document.querySelector('.ws-more-menu'), root), 'todo view');
  await command('ADD_TODO', { workspaceId: id, title: '已完成选题' });
  const todoId = (await command('GET_STATE')).state.workspaces.find(ws => ws.id === id).todos[0].id;
  await command('UPDATE_TODO', { workspaceId: id, todoId, patch: { completed: true } });
  await open();
  assert.ok(await run(sel => {
    const btn = document.querySelector(sel);
    const menu = btn.closest('.ws-more-menu');
    return !btn.disabled && btn.getAttribute('aria-checked') === 'true' &&
      menu.getBoundingClientRect().left >= 0 && menu.scrollWidth <= menu.clientWidth;
  }, toggle));
  assert.equal(await run(sel => !!document.querySelector(sel + ' .ws-segmented'), '#' + card(other)), false);
  const dialog = root + ' .ws-hide-todos[open]';
  await click(toggle);
  await until(() => run(sel => {
    const el = document.querySelector(sel);
    return el?.textContent.includes('选题') && el.textContent.includes('1 条待办') && el.scrollWidth <= el.clientWidth;
  }, dialog), 'close confirmation fits');
  await click(dialog + ' .confirm-btn-cancel');
  await until(() => run(sel => !document.querySelector(sel) && !document.querySelector('.ws-more-menu'), dialog), 'cancel');
  assert.equal((await command('GET_STATE')).state.workspaces.find(ws => ws.id === id).todosEnabled, true);
  await open();
  await click(toggle);
  await click(dialog + ' .smart-dialog-confirm');
  await check('confirmed hide keeps completed item', data => {
    const ws = data.workspaces.find(w => w.id === id);
    assert.equal(ws.todosEnabled, false);
    assert.equal(ws.activeTab, 'tree');
    assert.equal(ws.todos[0].id, todoId);
    assert.equal(ws.todos[0].completed, true);
  });
  await until(() => run(() => !document.querySelector('.ws-segmented, .ws-more-menu')), 'hidden');
  await open();
  await click(toggle);
  await click(root + ' .todo-completed-section .todo-cal-unscheduled-trigger');
  await until(() => run(sel => document.querySelector(sel + ' .todo-item')?.textContent.includes('已完成选题') &&
    !document.querySelector('.ws-more-menu'), root), 'reopened with saved item');
  await command('DELETE_TODO', { workspaceId: id, todoId });
  await open();
  await click(toggle);
  await check('empty workspace closes without confirmation', data => {
    const ws = data.workspaces.find(w => w.id === id);
    assert.equal(ws.todosEnabled, false);
    assert.equal(ws.activeTab, 'tree');
  });
  await until(() => run(sel => !!document.querySelector(sel + ' .ws-empty') && !document.querySelector('.ws-segmented') &&
    document.querySelector(sel + ' .ws-count').clientWidth > 0, root), 'tree only with count');
});

test('R20 工具栏新建工作区时选中唯一的新标签页，并可一步撤销', async t => {
  const { create, workspace, command, check, panel, click } = await setup(t);
  const original = await workspace('Existing');
  const anchor = await create('anchor', original);
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'anchor' });
  const before = await check('search active', data => assert.equal(data.search, 'anchor'));
  await click('[data-toolbar-key="add"] > button');
  await click('.sp-add-menu .popover-item:nth-child(2)');
  const created = await check('new workspace and focused first tab', data => {
    assert.equal(data.workspaces.length, before.workspaces.length + 1);
    const ws = data.workspaces.at(-1);
    const added = data.native.filter(tab => !before.tabs[tab.id]);
    assert.equal(added.length, 1);
    const tab = added[0];
    assert.equal(tab.active, true);
    assert.equal(tab.windowId, before.tabs[anchor].windowId);
    assert.equal(data.tabs[tab.id].workspaceId, ws.id);
    assert.equal(data.tabs[tab.id].parentTabId, null);
    assert.equal(data.search, '');
    assert.deepEqual(rows(data, original), [anchor]);
    assert.deepEqual(rows(data, ws.id), [tab.id]);
    assert.ok(data.rows.some(row => row.id === tab.id && row.active && row.visible));
  });
  await command('UNDO');
  await check('one undo restores original workspace and tabs', data => {
    assert.deepEqual(ids(data.native), ids(before.native));
    assert.deepEqual(data.workspaces.map(ws => ws.id), before.workspaces.map(ws => ws.id));
    assert.deepEqual(rows(data, original), [anchor]);
  });
  await command('REDO');
  await check('redo restores one workspace with one tab', data => {
    assert.deepEqual(data.workspaces.map(ws => ws.id), created.workspaces.map(ws => ws.id));
    assert.equal(data.native.length, created.native.length);
    assert.equal(rows(data, created.workspaces.at(-1).id).length, 1);
    assert.deepEqual(rows(data, original), [anchor]);
  });
});

test('R21 AI 整理预览支持跨组拖动、边缘滚动和新建分组，应用前不改变工作区', async t => {
  const { panel, run, workspace, create, click, command, check } = await setup(t);
  const id = await workspace('AI 预览');
  const tabs = [];
  for (let i = 0; i < 6; i++) tabs.unshift(await create('topic-' + i, id));
  const [a, b, c, d, e, f] = tabs;
  const { state } = await command('GET_STATE');
  await command('UPDATE_SETTINGS', { settings: { ...state.settings, deepseekApiKey: 'test-only', organizeUseAi: false } });
  // Stub only the preview response. Applying, persisting and undoing use the real extension.
  await run(sections => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = message => message.type === 'PREVIEW_AI_ORGANIZE_WORKSPACE'
      ? Promise.resolve({ ok: true, sections }) : send(message);
  }, [
    { title: '需求与任务', tabIds: [a, b] },
    { title: '设计', tabIds: [c, d, e] },
    { title: '开发', tabIds: [f] },
  ]);
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 360, height: 540, deviceScaleFactor: 1, mobile: false });
  const menu = '#' + card(id) + ' .ws-organize-menu';
  await click('#' + card(id) + ' [aria-label="整理工作区"]');
  await click(menu + ' [aria-label="整理更多设置"]');
  await click(menu + ' [aria-label="是否使用 AI"]');
  await click(menu + ' .ws-organize-back');
  await click(menu + ' .popover-item:has(.lucide-sparkles)');
  await until(() => run(() => document.querySelectorAll('.ai-section-card').length === 3 &&
    !document.querySelector('.ai-organize-dialog').getAnimations().length), 'AI groups');
  const groups = () => run(() => [...document.querySelectorAll('.ai-section-card')].map(group =>
    [...group.querySelectorAll('[data-ai-tab]')].map(row => Number(row.dataset.aiTab))));
  const point = selector => run(sel => {
    const rect = document.querySelector(sel).getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }, selector);
  const mouse = (type, pos) => panel.cdp('Input.dispatchMouseEvent', {
    type, ...pos, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1,
  });
  async function drag(tabId, target, { escape, scroll } = {}) {
    const start = await point(`.ai-section-tabs [data-ai-tab="${tabId}"]`);
    await mouse('mousePressed', start);
    await mouse('mouseMoved', { ...start, x: start.x + 10 });
    await until(() => run(() => !!document.querySelector('.ai-drag-preview')), 'drag started');
    if (scroll) {
      const edge = await run(() => document.querySelector('.ai-preview-body').getBoundingClientRect().bottom - 3);
      await mouse('mouseMoved', { x: start.x, y: edge });
      await until(() => run(() => {
        const el = document.querySelector('.ai-preview-body');
        return el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      }), 'scroll to last group');
    }
    const end = await point(`[data-ai-drop="${target}"]`);
    await mouse('mouseMoved', end);
    await until(() => run(key => document.querySelector('[data-ai-drop].is-drop-target')?.dataset.aiDrop === key, target), 'drop highlight');
    if (escape) await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mouse('mouseReleased', end);
    await until(() => run(() => !!document.querySelector('.ai-organize-dialog[open]') &&
      !document.querySelector('.ai-drag-preview, [data-ai-drop].is-drop-target')), 'drag cleared');
  }
  assert.equal(await run(() => !!document.querySelector('.ai-section-tab select')), false);
  await drag(a, '1', { escape: true });
  assert.deepEqual(await groups(), [[a, b], [c, d, e], [f]]);
  await drag(a, '2', { scroll: true });
  assert.deepEqual(await groups(), [[b], [c, d, e], [f, a]]);
  await drag(a, 'new');
  assert.deepEqual(await groups(), [[b], [c, d, e], [f], [a]]);
  await drag(a, '2');
  assert.deepEqual(await groups(), [[b], [c, d, e], [f, a]]);
  for (const key of ['ArrowUp', 'ArrowDown']) {
    await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, modifiers: 1 });
    assert.deepEqual(await groups(), key === 'ArrowUp' ? [[b], [c, d, e, a], [f]] : [[b], [c, d, e], [f, a]]);
  }
  await check('preview only', data => assert.deepEqual(rows(data, id), tabs));
  await click('.ai-organize-dialog .smart-dialog-button');
  await check('applied', data => {
    assert.deepEqual(rows(data, id), [b, c, d, e, f, a]);
    assert.deepEqual(data.workspaces.find(ws => ws.id === id).dividers.map(div => div.label), ['需求与任务', '设计', '开发']);
  });
  await command('UNDO');
  await check('undo AI grouping', data => assert.deepEqual(rows(data, id), tabs));
});

test('R22 搜索跨越展开上限，清空搜索后恢复原顺序和折叠状态，明暗空态可读', async t => {
  const { panel, command, run, check, click, create, workspace } = await setup(t);
  const { settings } = (await command('GET_STATE')).state;
  await command('UPDATE_SETTINGS', { settings: { ...settings, maxExpandedWorkspaces: 1, theme: 'light' } });
  const loose = await create('commonUngrouped');
  const a = await workspace('A');
  const first = await create('commonFirst', a);
  const b = await workspace('B');
  const second = await create('commonSecond', b);
  const fixed = data => {
    assert.deepEqual(data.stored.expandedWorkspaceIds, [b]);
    assert.equal(data.workspaces.find(w => w.id === a).collapsed, true);
    assert.equal(data.workspaces.find(w => w.id === b).collapsed, false);
  };
  await check('oldest card folded', data => {
    fixed(data);
    assert.deepEqual(rows(data, a), []);
  });
  await panel.cdp('Emulation.setDeviceMetricsOverride', { width: 220, height: 640, deviceScaleFactor: 1, mobile: false });
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'common' });
  await check('all matching pages shown including ungrouped', data => {
    fixed(data);
    assert.deepEqual(rows(data, null), [loose]);
    assert.deepEqual(rows(data, a), [first]);
    assert.deepEqual(rows(data, b), [second]);
  });
  await panel.cdp('Input.insertText', { text: 'Unmatched' });
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark') await command('UPDATE_SETTINGS', { settings: { ...(await command('GET_STATE')).state.settings, theme } });
    await until(() => run(mode => {
      const empty = document.querySelector('.ws-empty-illustrated');
      if (!empty?.textContent.includes('commonUnmatched') || document.documentElement.dataset.theme !== mode) return false;
      const visible = [...empty.querySelectorAll('img')].filter(img => img.getClientRects().length);
      const image = visible[0];
      return visible.length === 1 && getComputedStyle(image).colorScheme === mode && image.naturalWidth > 0 &&
        image.dataset.scene === 'noResult' && image.src.startsWith(chrome.runtime.getURL('')) && empty.scrollWidth <= empty.clientWidth;
    }, theme), theme + ' empty result illustration');
  }
  await click('.sp-search-clear');
  await check('clear restores only previously expanded card', data => {
    fixed(data);
    assert.deepEqual(rows(data, null), []);
    assert.deepEqual(rows(data, a), []);
    assert.deepEqual(rows(data, b), [second]);
  });
});

test('R23 展开上限为一时带标签新建工作区、撤销和重做只切换受影响的卡片', async t => {
  const { command, workspace, create, check } = await setup(t);
  const { settings } = (await command('GET_STATE')).state;
  await command('UPDATE_SETTINGS', { settings: { ...settings, maxExpandedWorkspaces: 1 } });
  const a = await workspace('A');
  const tab = await create('kept', a);
  const baseline = await check('original group');
  const groupId = baseline.workspaces.find(w => w.id === a).chromeGroupId;
  const original = data => {
    assert.equal(data.tabs[tab].workspaceId, a);
    assert.equal(data.native.find(t => t.id === tab).groupId, groupId);
  };
  const { workspace: b } = await command('CREATE_WORKSPACE', { name: 'B', withNewTab: true });
  const added = data => {
    original(data);
    assert.deepEqual(data.stored.expandedWorkspaceIds, [b.id]);
    assert.deepEqual(rows(data, a), []);
    assert.equal(rows(data, b.id).length, 1);
    assert.equal(data.native.length, baseline.native.length + 1);
  };
  await check('new card only', added);
  await command('UNDO');
  await check('previous card restored', data => {
    original(data);
    assert.deepEqual(data.stored.expandedWorkspaceIds, [a]);
    assert.deepEqual(ids(data.native), ids(baseline.native));
    assert.deepEqual(rows(data, a), [tab]);
    assert.ok(!data.workspaces.some(ws => ws.id === b.id));
  });
  await command('REDO');
  await check('new card only after redo', added);
});

test('R24 虚拟父页与真实子页的颜色、表情、固定、手动标签和隐藏待办随快照独立恢复', async t => {
  const { command, workspace, create, check } = await setup(t);
  const id = await workspace('资料');
  const child = await create('child', id);
  const { tabId: parent } = await command('CREATE_VIRTUAL_TAB', {
    workspaceId: id, title: '资料树', placement: { mode: 'wrap', tabIds: [child] },
  });
  await command('SET_TREE_COLOR', { tabId: parent, color: 'purple' });
  await command('SET_TAB_EMOJI', { tabId: parent, emoji: 'fire' });
  await command('SET_TAB_TAG', { tabId: child, tag: marker });
  await command('UPDATE_WORKSPACE', { workspaceId: id, patch: { todosEnabled: true } });
  await command('ADD_TODO', { workspaceId: id, title: '保留待办' });
  await command('UPDATE_WORKSPACE', { workspaceId: id, patch: { todosEnabled: false }, confirmHideTodos: true });
  const before = await check('ready for snapshot');
  const { snapshot } = await command('CREATE_SNAPSHOT');
  await command('SET_TAB_EMOJI', { tabId: parent, emoji: 'pushpin' });
  const restored = await command('RESTORE_SNAPSHOT', { snapshotId: snapshot.id, workspaceIds: [id] });
  const [copyId] = restored.workspaceIds;
  assert.notEqual(copyId, id);
  assert.equal(restored.restored, 1);
  await check('copied tree remaps IDs without touching original', data => {
    assert.equal(data.native.length, before.native.length + 1);
    assert.equal(data.tabs[child].parentTabId, parent);
    assert.equal(data.tabs[parent].tagEmoji, 'pushpin');
    const ws = data.workspaces.find(w => w.id === copyId);
    assert.equal(ws?.todosEnabled, false);
    assert.deepEqual(ws.todos.map(t => t.title), ['保留待办']);
    const copies = Object.values(data.tabs).filter(t => t.workspaceId === copyId);
    assert.equal(copies.length, 2);
    const root = copies.find(t => t.virtual);
    const leaf = copies.find(t => !t.virtual);
    assert.equal(root?.title, '资料树');
    assert.equal(root.treeColor, 'purple');
    assert.equal(root.tagEmoji, 'fire');
    assert.equal(leaf?.parentTabId, root.tabId);
    assert.equal(leaf.manualTag.label, marker.label);
    assert.equal(leaf.url, before.tabs[child].url);
    assert.notEqual(ws.chromeGroupId, before.workspaces.find(w => w.id === id).chromeGroupId);
  });
});

test('R25 子页开关两种状态下，新建同级标签和副本默认紧跟来源分支，撤销恢复原顺序', async t => {
  const { create, workspace, command, click, check } = await setup(t);
  const ws = await workspace('Siblings');
  const parent = await create('parent', ws);
  const c = await create('C', ws, parent);
  const b = await create('B', ws, parent);
  const a = await create('A', ws, parent);
  const leaf = await create('leaf', ws, b);
  const original = [parent, a, b, leaf, c];
  const before = await check('initial branch', data => assert.deepEqual(rows(data, ws), original));
  for (const newChildFirst of [true, false]) {
    await command('UPDATE_SETTINGS', { settings: { ...before.settings, newChildFirst } });
    const added = [];
    for (const key of ['S', 'D']) {
      await click(`#tab-row-${b} [aria-label="更多操作"]`);
      await click(`[role="menuitem"][aria-keyshortcuts="${key}"]`);
      const after = await check('menu ' + key, data => {
        const ids = rows(data, ws);
        const id = ids[4];
        assert.ok(!original.includes(id) && !added.includes(id));
        assert.deepEqual(ids, [parent, a, b, leaf, id, ...added, c]);
        assert.equal(data.tabs[id].parentTabId, parent);
        assert.equal(data.tabs[leaf].parentTabId, b);
        assert.equal(data.settings.newChildFirst, newChildFirst);
        if (key === 'D') assert.equal(data.tabs[id].url, data.tabs[b].url);
        else assert.equal(data.tabs[id].createdFrom.tabId, b);
      });
      added.unshift(rows(after, ws)[4]);
    }
    while (added.length) {
      await command('UNDO');
      added.shift();
      await check('undo sibling creation', data =>
        assert.deepEqual(rows(data, ws), [parent, a, b, leaf, ...added, c]));
    }
  }
});

test('R26 未分组虚拟标签的行内和菜单加号均在已有多层树前插入，明确新建同级仍在树后', async t => {
  const { create, command, click, check, run } = await setup(t);
  const rest = rows(await check('existing ungrouped tabs'), null);
  const last = await create('last');
  const first = await create('first');
  const leaf = await create('leaf', null, first);
  const { id: windowId } = await run(() => chrome.windows.getCurrent());
  const { tabId: parent } = await command('CREATE_VIRTUAL_TAB', {
    workspaceId: null, windowId,
    title: '', placement: { mode: 'wrap', tabIds: [first, last] },
  });
  const row = '#tab-row-' + parent;
  const branch = data => {
    const tabs = rows(data, null);
    assert.deepEqual(tabs.slice(tabs.length - rest.length), rest);
    return tabs.slice(0, tabs.length - rest.length);
  };
  const initial = await check('wrapped tree', data => assert.deepEqual(branch(data), [parent, first, leaf, last]));
  const expected = [parent, first, leaf, last];
  async function add(selector, index, sibling = false) {
    const before = await check('before click');
    if (selector.startsWith('[role')) await click(row + ' [aria-label="更多操作"]');
    await click(selector);
    const result = await check(selector, data => {
      const added = data.native.filter(tab => !before.tabs[tab.id]);
      assert.equal(added.length, 1);
      const [tab] = added;
      assert.equal(tab.groupId, -1);
      assert.equal(data.tabs[tab.id].parentTabId, sibling ? null : parent);
      assert.deepEqual(branch(data), [...expected.slice(0, index), tab.id, ...expected.slice(index)]);
    });
    expected.splice(index, 0, branch(result)[index]);
  }
  const plus = row + ' .tab-hover-actions button:has(.lucide-plus)';
  await add(plus, 1);
  await add(plus, 1);
  await add('[role="menuitem"]:has(.lucide-plus)', 1);
  await command('UPDATE_SETTINGS', { settings: { ...initial.settings, newChildFirst: false } });
  await add(plus, expected.length);
  await add('[role="menuitem"][aria-keyshortcuts="S"]', expected.length, true);
});

test('R27 关闭同级开关后，同级标签和副本追加到同级末尾，重新开启不重排已有页面', async t => {
  const { browser, create, workspace, command, click, check } = await setup(t);
  const ws = await workspace('Placement');
  const tail = await create('tail', ws);
  const parent = await create('parent', ws);
  const b = await create('B', ws, parent);
  const a = await create('A', ws, parent);
  const leaf = await create('leaf', ws, b);
  const options = await browser.page('options.html');
  const toggle = '[role="switch"][aria-label="新同级标签页紧跟当前分支"]';
  const checked = value => options.run((sel, v) =>
    document.querySelector(sel)?.getAttribute('aria-checked') === String(v), toggle, value).catch(() => false);
  await options.cdp('Page.bringToFront');
  await until(() => checked(true), 'default enabled');
  await clickElement(options, toggle);
  await check('independent settings persisted', data => {
    assert.deepEqual(data.native.filter(tab => data.tabs[tab.id].workspaceId === ws).map(tab => tab.id), [parent, a, b, leaf, tail]);
    assert.equal(data.stored.settings.newSiblingAfterCurrent, false);
    assert.equal(data.stored.settings.newChildFirst, true);
    assert.deepEqual(rows(data, ws), [parent, a, b, leaf, tail]);
  });
  await options.cdp('Page.reload');
  await until(() => checked(false), 'saved switch restored');
  const added = [];
  for (const key of ['S', 'D']) {
    await click(`#tab-row-${a} [aria-label="更多操作"]`);
    await click(`[role="menuitem"][aria-keyshortcuts="${key}"]`);
    const after = await check('append ' + key, data => {
      const id = rows(data, ws).at(-2);
      assert.deepEqual(rows(data, ws), [parent, a, b, leaf, ...added, id, tail]);
      assert.equal(data.tabs[id].parentTabId, parent);
      if (key === 'S') assert.equal(data.tabs[id].createdFrom.tabId, a);
      else assert.equal(data.tabs[id].url, data.tabs[a].url);
      const native = data.native.map(tab => tab.id);
      assert.ok(native.indexOf(id) > native.indexOf(added.at(-1) ?? leaf));
      assert.ok(native.indexOf(id) < native.indexOf(tail));
    });
    added.push(rows(after, ws).at(-2));
  }
  await options.cdp('Page.bringToFront');
  await clickElement(options, toggle);
  const original = [parent, a, b, leaf, ...added, tail];
  await check('re-enable without reordering', data => {
    assert.equal(data.stored.settings.newSiblingAfterCurrent, true);
    assert.deepEqual(rows(data, ws), original);
  });
  const { tabId } = await command('CREATE_SIBLING_TAB', { sourceTabId: a });
  await check('insert beside source', data => assert.deepEqual(rows(data, ws), [parent, a, tabId, b, leaf, ...added, tail]));
  await command('UNDO');
  await check('undo', data => assert.deepEqual(rows(data, ws), original));
});

test('R28 停靠侧栏配置 AI 后回到原网页，取消和原工作区消失时不续接', async t => {
  const { browser, run, click, workspace, create, command, check } = await setup(t);
  const worker = await browser.attach(browser.worker.targetId);
  await worker.run(() => {
    globalThis.models = 0;
    globalThis.fetch = async url => {
      if (url.endsWith('/models')) {
        if (globalThis.hold) await new Promise(resolve => { globalThis.finish = resolve; });
        return Response.json({});
      }
      globalThis.models++;
      return Response.error();
    };
  });
  // Exercise turning AI on, independent of the installed default.
  const initial = await command('GET_STATE');
  await command('UPDATE_SETTINGS', { settings: { ...initial.state.settings, cleanupUseAi: false } });
  const id = await workspace('原工作区');
  const source = await create('return-to-me', id);
  const open = async target => {
    const root = '#' + card(target);
    // Wait for the previous card removal and menu motion before hit-testing.
    const stable = async selector => {
      let previous, frames = 0;
      await until(async () => {
        const pos = await run(sel => {
          const box = document.querySelector(sel)?.getBoundingClientRect();
          return box && [box.x, box.y, box.width, box.height].join(',');
        }, selector);
        frames = pos && previous === pos ? frames + 1 : 0;
        previous = pos;
        return frames >= 3;
      }, 'stable control ' + selector);
      await click(selector);
    };
    await stable(root + ' [aria-label="整理工作区"]');
    await stable(root + ' .ws-organize-menu[data-presence="open"] [aria-label="清扫更多设置"]');
    await stable(root + ' .ws-organize-menu[data-presence="open"] [aria-label="清扫是否使用 AI"]');
    await click('.ai-key-configure');
    const tab = await until(async () => (await browser.targets()).find(t =>
      t.url.endsWith('/options.html#ai-organize')), 'temporary tab');
    const settings = await browser.attach(tab.targetId);
    await until(() => settings.run(() => document.activeElement?.id === 'deepseek-key' &&
      document.querySelector('.ai-setup-return')?.innerText.includes('清扫')), 'cleanup return notice');
    return settings;
  };
  const verify = async settings => {
    await clickElement(settings, '#deepseek-key');
    await settings.cdp('Input.insertText', { text: 'offline' });
    await clickElement(settings, '.ai-key-controls .btn-secondary');
  };
  const back = async () => check('original page active, no temporary settings', data => {
    assert.equal(data.native.find(t => t.active)?.id, source);
    assert.ok(!data.native.some(t => t.url.endsWith('/options.html#ai-organize')));
  });

  await worker.run(() => { globalThis.hold = true; });
  const cancelled = await open(id);
  await verify(cancelled);
  await until(() => worker.run(() => !!globalThis.finish), 'test connection in progress');
  await clickElement(cancelled, '.ai-setup-return button');
  await worker.run(() => { globalThis.hold = false; globalThis.finish(); });
  await until(() => cancelled.run(() => document.querySelector('.ai-key-controls button.btn-secondary').textContent === '测试连接'),
    'cancelled test completed');
  assert.equal((await command('GET_STATE')).state.settings.deepseekApiKey, '');
  assert.equal(await cancelled.run(async () => (await chrome.tabs.getCurrent()).active), true);
  await browser.cdp('Target.closeTarget', { targetId: cancelled.targetId });
  assert.equal((await back()).settings.cleanupUseAi, false);

  const deleted = await workspace('待移除');
  await run(tabId => chrome.tabs.update(tabId, { active: true }), source);
  const config = await open(deleted);
  await command('DELETE_WORKSPACE', { workspaceId: deleted, closeTabs: false });
  await verify(config);
  await back();
  await until(() => run(() => document.body.innerText.includes('已取消续接')), 'missing workspace message');
  const saved = (await command('GET_STATE')).state.settings;
  assert.equal(saved.cleanupUseAi, false);
  assert.equal(saved.deepseekApiKey, 'offline');
  await command('UPDATE_SETTINGS', { settings: { ...saved, deepseekApiKey: '' } });
  await verify(await open(id));
  await back();
  await until(() => run(sel => document.querySelector(sel)?.ariaChecked === 'true',
    '#' + card(id) + ' .ws-organize-menu[data-presence="open"] [aria-label="清扫是否使用 AI"]'), 'docked menu restored');
  assert.equal(await worker.run(() => globalThis.models), 0);
});

test('R29 默认工作区待办、图片、搜索、隐藏确认、快照和撤销', async t => {
  const { panel, run, click, check, command, create } = await setup(t);
  const tabId = await create('parity');
  const { windowId } = (await check('ready')).tabs[tabId];
  const id = 'ungrouped:' + windowId;
  const card = data => data.stored.defaultWorkspaces?.find(ws => ws.id === id);
  const toggle = async () => {
    await click('#ungrouped-card [aria-label="更多操作"]');
    await click('#ungrouped-card .ws-todos-toggle');
  };
  await toggle();
  await click('#ungrouped-card .todo-add-input');
  await panel.cdp('Input.insertText', { text: 'DefaultInboxTask' });
  await click('#ungrouped-card [title="添加待办"]');
  await check('saved task', data => assert.equal(card(data)?.todos[0]?.title, 'DefaultInboxTask'));
  await command('UNDO');
  await check('undo task', data => assert.equal(card(data)?.todos.length, 0));
  await command('REDO');
  await check('redo task', data => assert.equal(card(data)?.todos.length, 1));
  const { root } = await panel.cdp('DOM.getDocument');
  const { nodeId } = await panel.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#ungrouped-card .image-stash-file' });
  await panel.cdp('DOM.setFileInputFiles', { nodeId, files: [join(process.cwd(), 'public/icons/icon-128.png')] });
  const stored = await check('image saved', data => assert.equal(card(data)?.stashedImages?.length, 1));
  const image = card(stored).stashedImages[0].id;
  await toggle();
  await click('#ungrouped-card .ws-hide-todos .smart-dialog-confirm');
  await check('hide preserves both', data => {
    assert.equal(card(data)?.todosEnabled, false);
    assert.equal(card(data).stashedImages[0].id, image);
  });
  await toggle();
  await until(() => run(() => !!document.querySelector('#ungrouped-card .image-stash-thumbnail:not(:disabled)')), 'image available');
  await click('#ungrouped-card .ws-seg-btn:first-child');
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'DefaultInboxTask' });
  await until(() => run(() => document.querySelector('#ungrouped-card .todo-list-view')?.textContent.includes('DefaultInboxTask')), 'todo search');
  assert.equal(await run(() => !!document.querySelector('#ungrouped-card .ungrouped-actions > [title="整理与清扫标签页"]')), true);
  await click('#ungrouped-card .ungrouped-actions > [title="更多操作"]');
  await click('#ungrouped-card .ws-more-menu .popover-item:has(.lucide-separator-horizontal)');
  await check('search divider', data => {
    assert.equal(data.search, '');
    assert.equal(data.native.find(tab => tab.id === tabId).groupId, -1);
    assert.equal(data.tabs[tabId].ungroupedDividers?.after.length, 1);
  });
  const { snapshot } = await command('CREATE_SNAPSHOT');
  const result = await command('RESTORE_SNAPSHOT', { snapshotId: snapshot.id, workspaceIds: [id] });
  await check('default workspace restored as independent copy', data => {
    const copy = data.workspaces.find(ws => ws.id === result.workspaceIds[0]);
    assert.equal(copy?.todos[0].title, 'DefaultInboxTask');
    assert.equal(copy.stashedImages[0].id, image);
    assert.equal(copy.dividers.length, 1);
    assert.equal(data.tabs[tabId].workspaceId, null);
    assert.ok(data.native.every(tab => tab.groupId === -1 || tab.groupId === copy.chromeGroupId));
  });
});

test('R30 默认工作区跨窗口名称和颜色互不覆盖，整组移动合并内容、撤销及重做', async t => {
  const { run, click, check, command, panel, fixture } = await setup(t);
  const home = await run(async () => (await chrome.windows.getCurrent()).id);
  const other = await run(url => chrome.windows.create({ focused: false, url }), fixture.url('away'));
  const moved = other.tabs[0].id;
  const name = 'WindowTwo';
  const source = 'ungrouped:' + other.id;
  const target = 'ungrouped:' + home;
  await check('new window', data => assert.equal(data.tabs[moved]?.windowId, other.id));
  for (const [workspaceId, title, color] of [[source, name, 'green'], [target, 'Home', 'red']]) {
    await command('UPDATE_WORKSPACE', { workspaceId, patch: { name: title, color, todosEnabled: true } });
    await command('ADD_TODO', { workspaceId, title });
  }
  const { workspace } = await command('CREATE_WORKSPACE', { windowId: other.id, name: 'Keep', withNewTab: true });
  const { tabId: child } = await command('CREATE_CHILD_TAB', { parentTabId: moved });
  const all = await check('both cards', data => {
    assert.equal(data.tabs[child]?.parentTabId, moved);
    assert.equal(data.stored.defaultWorkspaces.length, 2);
  });
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: name });
  // Search is scoped to the current window. Verify that scope independently
  // from the background command that merges two default workspaces.
  await until(() => run(q => document.querySelector('.sp-search-input').value === q &&
    document.body.innerText.includes('未找到「' + q + '」'), name), 'no results outside the current window');
  assert.equal(await run(id => !!document.getElementById('ungrouped-card-' + id), other.id), false);
  await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until(() => run(() => document.querySelector('#ungrouped-card')?.dataset.wsColor === 'red'), 'home card restored');
  await click('#ungrouped-card .ungrouped-actions > [title="更多操作"]');
  await until(() => run(() => !!document.querySelector('#ungrouped-card .ws-more-menu')), 'home menu');
  assert.equal(await run(() => !!document.querySelector('#ungrouped-card .ws-more-menu .danger')), false);
  await click('#ungrouped-card .ungrouped-actions > [title="更多操作"]');
  await command('MOVE_WORKSPACE_TO_WINDOW', { workspaceId: source, targetWindowId: home });
  const verify = (data, merged) => {
    const dest = data.stored.defaultWorkspaces.find(ws => ws.id === target);
    assert.deepEqual(dest?.todos.map(td => td.title), merged ? ['Home', name] : ['Home']);
    assert.equal(dest.color, 'red');
    assert.equal(dest.name, 'Home');
    assert.equal(data.tabs[child].parentTabId, moved);
    assert.equal(data.tabs[child].windowId, merged ? home : other.id);
    assert.equal(data.tabs[moved].windowId, merged ? home : other.id);
    assert.deepEqual(ids(data.native), ids(all.native));
    assert.equal(data.workspaces.find(ws => ws.id === workspace.id).windowId, other.id);
    assert.equal(data.stored.defaultWorkspaces.find(ws => ws.id === source)?.name, merged ? undefined : name);
  };
  await check('move', data => verify(data, true));
  await command('UNDO');
  await check('undo', data => verify(data, false));
  await command('REDO');
  await check('redo', data => verify(data, true));
});

test('R31 默认工作区本地整理原位生成分隔线，子树、窗口和原生分组不变', async t => {
  const { create, check, command, click } = await setup(t);
  const a = await create('a');
  const b = await create('b');
  const child = await create('child', null, b);
  const before = await check('before');
  await command('UPDATE_SETTINGS', { settings: { ...before.settings, organizeUseAi: false } });
  await click('#ungrouped-card [title="整理与清扫标签页"]');
  await click('#ungrouped-card .ws-organize-menu .ws-organize-row .popover-item:has(.lucide-zap)');
  await check('in-place', data => {
    assert.deepEqual(data.workspaces, before.workspaces);
    assert.ok([a,b].some(id => data.tabs[id].ungroupedDividers?.before.length));
    assert.equal(data.tabs[child].parentTabId, b);
    assert.deepEqual(ids(data.native), ids(before.native));
  });
  await command('UNDO');
  await check('undo in-place', data => {
    assert.deepEqual(rows(data, null), rows(before, null));
    assert.ok(!data.tabs[a].ungroupedDividers && !data.tabs[b].ungroupedDividers);
  });
});
