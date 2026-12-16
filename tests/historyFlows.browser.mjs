// Each regression gets its own real extension, docked panel and disposable Chrome profile.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';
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
  browser = await launchExtension(executable, profile, ['--window-size=1280,900']);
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
          assert.deepEqual(ids(data.native), Object.keys(data.tabs).map(Number).sort((a, b) => a - b), 'tab IDs');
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
  async function append(selector, workspaceId = null) {
    const before = await check('before plus');
    await click(selector);
    return check('one visible new root at the end', data => {
      const added = data.native.filter(tab => !before.tabs[tab.id]);
      assert.equal(added.length, 1);
      assert.equal(data.native.length, before.native.length + 1);
      const id = added[0].id;
      assert.equal(data.tabs[id].workspaceId, workspaceId);
      assert.equal(data.tabs[id].parentTabId, null);
      assert.equal(data.tabs[id].active, true);
      assert.equal(data.search, '');
      assert.equal(rows(data, workspaceId).at(-1), id);
      assert.ok(data.rows.some(row => row.id === id && row.active && row.visible));
    });
  }
  return { browser, panel, fixture, run, click, command, check, workspace, create, append };
}

test('R01 删除前排标签后，未分组和工具栏加号都追加到树末尾', async t => {
  const { create, workspace, run, check, click, append } = await setup(t);
  const anchor = await create('anchor', await workspace('Existing'));
  const removed = [];
  for (let i = 0; i < 5; i++) removed.push(await create('remove-' + i));
  const parent = await create('parent');
  const child = await create('child', null, parent);
  const tail = await create('tail');
  await run(list => chrome.tabs.remove(list), removed);
  const baseline = await check('saved order exceeds next Chrome index', data => {
    assert.ok(removed.every(id => !data.tabs[id]));
    assert.ok(data.tabs[tail].order > data.native.length);
    assert.deepEqual(rows(data, null).slice(-3), [parent, child, tail]);
  });
  const expected = rows(baseline, null);
  for (const toolbar of [false, false, true]) {
    await run(id => chrome.tabs.update(id, { active: true }), anchor);
    if (toolbar) await click('[data-toolbar-key="add"] > button');
    const after = await append(toolbar ? '.sp-add-menu button:first-child' : '[title="在未分组中新建标签页"]');
    expected.push(after.native.find(tab => tab.active).id);
    assert.deepEqual(rows(after, null), expected);
    assert.equal(after.tabs[child].parentTabId, parent);
  }
});

test('R02 折叠和搜索状态下工作区加号展开树并保留分隔线', async t => {
  const { create, workspace, command, check, panel, click, append } = await setup(t);
  const id = await workspace('Target');
  const root = await create('searchable', id);
  const { divider } = await command('ADD_DIVIDER', { workspaceId: id, label: 'Keep' });
  const plus = `#${card(id)} [title="在工作区中新建标签页"]`;
  await click(`#${card(id)} .ws-collapse-btn`);
  await check('collapsed', data => assert.equal(rows(data, id).length, 0));
  const first = await append(plus, id);
  const firstId = first.native.find(tab => tab.active).id;
  assert.deepEqual(rows(first, id), [root, firstId]);
  await click('.sp-search-input');
  await panel.cdp('Input.insertText', { text: 'searchable' });
  await check('filtered', data => {
    assert.equal(data.search, 'searchable');
    assert.deepEqual(rows(data, id), [root]);
  });
  const second = await append(plus, id);
  const secondId = second.native.find(tab => tab.active).id;
  assert.deepEqual(rows(second, id), [root, firstId, secondId]);
  assert.deepEqual(second.workspaces.find(ws => ws.id === id).rootOrder, [
    { kind: 'tab', tabId: root }, { kind: 'divider', id: divider.id },
    { kind: 'tab', tabId: firstId }, { kind: 'tab', tabId: secondId },
  ]);
});

test('R03 未分组智能整理仅在确认后创建工作区，保留原工作区和手动标签', async t => {
  const { create, workspace, check, click, command, run } = await setup(t);
  const original = await workspace('Existing');
  const anchor = await create('anchor', original);
  const a = await create('one');
  const b = await create('two');
  await command('SET_TAB_TAG', { tabId: a, tag: marker });
  const before = await check('before organize');
  const icons = selector => run(sel => [...document.querySelector(sel).querySelectorAll(':scope > button > svg')]
    .map(svg => [svg.getAttribute('class'), svg.getAttribute('width')]), selector);
  assert.deepEqual(await icons('.ungrouped-actions'), await icons('.ws-header-right'));
  async function preview() {
    await click('[aria-label="智能整理未分组标签"]');
    await click('.ungrouped-actions .ws-organize-menu .popover-item:has(.lucide-zap)');
    await until(() => run(() => !!document.querySelector('.smart-dialog[open]') &&
      !document.querySelector('.ws-organize-menu')), 'ungrouped preview');
    assert.match(await run(() => document.querySelector('#smart-dialog-summary').textContent),
      /新建 1 个工作区，移入 2 个标签页/);
    assert.deepEqual(await run(() => [...document.querySelectorAll('.smart-preview-group li')]
      .map(el => el.textContent).sort()), ['Daily one', 'Daily two']);
  }
  await preview();
  await click('.smart-dialog-footer button:not(.smart-dialog-confirm)');
  await until(() => run(() => !document.querySelector('.smart-dialog')), 'cancel organize');
  await check('unchanged after cancel', data => {
    assert.deepEqual(data.workspaces, before.workspaces);
    assert.deepEqual(rows(data, null), rows(before, null));
  });
  await preview();
  await click('.smart-dialog-confirm');
  await check('organize membership', data => {
    const target = data.tabs[a].workspaceId;
    assert.ok(target && target !== original);
    assert.equal(data.tabs[b].workspaceId, target);
    assert.deepEqual(rows(data, target).sort(), [a, b].sort());
    assert.deepEqual(rows(data, original), [anchor]);
    assert.deepEqual(data.tabs[a].manualTag, marker);
    assert.deepEqual(ids(data.native), ids(before.native));
    assert.equal(data.workspaces.length, before.workspaces.length + 1);
  });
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
    assert.deepEqual(rows(data, null).slice(-2), [parent, moved]);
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
    assert.deepEqual(rows(data, left), [parent, child, sibling]);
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
  const previous = (await browser.targets()).find(t => t.url === browser.worker.url);
  await panel.run(() => chrome.storage.session.set({ reloadMarker: true }));
  const { targetId } = await browser.cdp('Target.createTarget', { url: 'chrome://extensions/' });
  const manager = await browser.attach(targetId);
  await until(() => manager.run(id => {
    const root = document.querySelector('extensions-manager')?.shadowRoot;
    const item = root?.querySelector('extensions-item-list')?.shadowRoot?.getElementById(id);
    const button = item?.shadowRoot?.getElementById('dev-reload-button');
    if (!button) return false;
    const devMode = root.querySelector('extensions-toolbar')?.shadowRoot?.getElementById('devMode');
    if (devMode && !devMode.checked) { devMode.click(); return false; }
    if (button.disabled || !button.getBoundingClientRect().width) return false;
    button.click();
    return true;
  }, new URL(browser.worker.url).host), 'extension reload button');
  await until(async () => (await browser.targets()).find(t =>
    t.url === browser.worker.url && t.targetId !== previous.targetId), 'new worker after reload');
  const observer = await browser.page('manifest.json');
  const after = await until(() => observer.run(async () => {
    await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    const session = await chrome.storage.session.get(['reloadMarker', 'tabspace_layout_session']);
    if (!session.tabspace_layout_session) return null;
    const { tabspace_state_v1: stored } = await chrome.storage.local.get('tabspace_state_v1');
    return { stored, marker: !!session.reloadMarker, native: await chrome.tabs.query({}) };
  }), 'extension finished startup');
  assert.equal(after.marker, false);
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
  await click(root + ' .ws-seg-btn:last-child');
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
  const id = await workspace('整理说明');
  const root = '#' + card(id);
  const { state } = await command('GET_STATE');
  await command('UPDATE_SETTINGS', { settings: { ...state.settings, deepseekApiKey: 'test-only' } });
  await click(root + ' [aria-label="整理工作区"]');
  const menu = root + ' .ws-organize-menu';
  await until(() => run(sel => document.querySelector(sel)?.dataset.presence === 'open', menu), 'organize menu');
  assert.deepEqual(await run(sel => [...document.querySelectorAll(sel + ' .popover-item')]
    .map(el => el.querySelector('span').textContent), menu), ['整理', '清理']);
  assert.equal(await run(sel => document.querySelector(sel + ' [role="switch"]')?.getAttribute('aria-checked'), menu), 'false');
  await click(menu + ' [aria-label="整理说明"]');
  await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await until(() => run(sel => document.querySelector(sel + ' .ws-organize-help')
    ?.textContent.includes('本机整理'), menu), 'local organize help');
  await click(menu + ' [role="switch"]');
  await until(() => run(sel => document.querySelector(sel + ' [role="switch"]')?.getAttribute('aria-checked') === 'true' &&
    document.querySelector(sel + ' .ws-organize-help')?.textContent.includes('先预览'), menu), 'AI organize help');
  await click(menu + ' [aria-label="清理说明"]');
  await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await until(() => run(sel => document.querySelector(sel + ' .ws-organize-help')
    ?.textContent.includes('只关闭选中'), menu), 'cleanup help');
  for (const width of [220, 260, 320]) {
    await panel.cdp('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
    assert.ok(await run(sel => {
      const el = document.querySelector(sel);
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth &&
        [...el.querySelectorAll('button')].every(btn => btn.getBoundingClientRect().right <= rect.right);
    }, menu), 'menu fits at ' + width);
  }
  // An empty workspace exercises the AI preview's local validation without sending page data.
  await click(menu + ' .popover-item:has(.lucide-sparkles)');
  await until(() => run(() => document.querySelector('.ai-organize-dialog[open]')?.textContent
    .includes('至少需要 2 个根级标签')), 'AI preview validation');
  await click('.ai-organize-dialog [aria-label="关闭"]');
  await create('first', id);
  await create('second', id);
  await click(root + ' [aria-label="整理工作区"]');
  await until(() => run(sel => document.querySelector(sel + ' [role="switch"]')?.getAttribute('aria-checked') === 'true', menu), 'AI switch persisted');
  await click(menu + ' [role="switch"]');
  await until(() => run(sel => document.querySelector(sel + ' [role="switch"]')?.getAttribute('aria-checked') === 'false', menu), 'AI switch off');
  await click(menu + ' .popover-item:has(.lucide-zap)');
  await check('workspace smart grouping', data => {
    assert.ok(data.workspaces.find(ws => ws.id === id).dividers.length > 0);
  });
});

test('R11 合并入口的清理预览可取消，确认只关闭当前范围内的重复页', async t => {
  const { workspace, create, check, click, run } = await setup(t);
  const id = await workspace('测试清理');
  const inside = [await create('inside', id), await create('inside', id)];
  const outside = [await create('outside'), await create('outside')];
  const baseline = await check('two duplicate pairs');
  async function preview(scope, title) {
    const root = '#' + card(scope);
    await click(root + ' button:has(> .lucide-sparkles)');
    await click(root + ' .ws-organize-menu .popover-item:has(.lucide-eraser)');
    await until(() => run(expected => {
      const dialog = document.querySelector('.ws-cleanup-dialog[open]');
      return !document.querySelector('.ws-organize-menu') &&
        dialog?.querySelector('.cleanup-row-title')?.textContent.includes(expected);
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
  assert.deepEqual(await run(sel => [...document.querySelectorAll(sel + ' .popover-item')].map(x => x.textContent), menu),
    ['重命名', '添加分隔线']);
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
    assert.deepEqual(data.stored.settings.ungroupedAppearance, { name: '临时收件箱', color: 'green' });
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
