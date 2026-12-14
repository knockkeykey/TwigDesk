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

test('R03 智能整理移动实际标签，保留原工作区和手动标签', async t => {
  const { create, workspace, check, click, command } = await setup(t);
  const original = await workspace('Existing');
  const anchor = await create('anchor', original);
  const a = await create('one');
  const b = await create('two');
  await command('SET_TAB_TAG', { tabId: a, tag: marker });
  const before = await check('before organize');
  await click('[aria-label="智能整理未分组标签"]');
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

test('R06 同名工作区、未分组三份同网址在后台重启后仍各自独立', async t => {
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
  const worker = (await browser.targets()).find(target => target.url === browser.worker.url);
  assert.ok(worker);
  await panel.cdp('ServiceWorker.enable');
  await panel.cdp('ServiceWorker.stopAllWorkers');
  await until(async () => !(await browser.targets()).some(target => target.targetId === worker.targetId), 'worker stopped');
  await check('no reparenting, merging, or reordered siblings after wake', data => {
    assert.deepEqual(ids(data.native), ids(before.native));
    for (const id of [left, right, null]) assert.deepEqual(rows(data, id), rows(before, id));
    for (const id of [parent, child, sibling, other, loose]) {
      for (const key of ['workspaceId', 'parentTabId', 'manualTag', 'url']) {
        assert.deepEqual(data.tabs[id]?.[key], before.tabs[id][key], `${key} of ${id}`);
      }
    }
  });
});

test('R07 页面字段晚于重试出现，标签随字段变化，手动标签优先', async t => {
  const { create, fixture, browser, command, check } = await setup(t);
  const id = await create('issue');
  const page = await browser.attach((await browser.targets()).find(target => target.url === fixture.url('issue')).targetId);
  const { settings } = (await command('GET_STATE')).state;
  const rules = settings.tagRules.filter(rule => ['rule-ones-bug', 'rule-ones-subtask'].includes(rule.id))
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
  await page.run(() => { document.querySelector('.base-task-detail-form a').textContent = '子任务'; });
  await expectTag('ones-子任务');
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
    assert.equal(layout.visibleControls, 4, JSON.stringify(layout));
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
