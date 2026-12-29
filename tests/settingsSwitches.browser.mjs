// Build first. Verifies the refactored settings IA and all 5 new high-priority switches end-to-end.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';
import { dailyPages } from './helpers/dailyPages.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twigdesk-settings-switches-'));
const executable = process.argv[2] || process.env.CHROME_BIN;
const pages = await dailyPages();
let browser;

try {
  browser = await launchExtension(executable, profile, [
    '--window-size=1280,920',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ]);
  const options = await browser.page('options.html');
  const panel = await browser.page('sidepanel.html');

  const send = async (type, data = {}) => {
    const result = await panel.run((msg) => chrome.runtime.sendMessage(msg), { type, ...data });
    assert.ok(result?.ok, result?.error || type);
    return result;
  };

  const bringToFront = async (page) => {
    await page.run(async () => {
      const cur = await chrome.tabs.getCurrent();
      if (cur?.id != null) await chrome.tabs.update(cur.id, { active: true });
    });
    await page.cdp('Page.bringToFront');
    await until(() => page.run(() => document.visibilityState === 'visible'), 'page visible');
  };

  const click = async (page, selector) => {
    await bringToFront(page);
    await clickElement(page, selector);
  };

  // 1. Verify refactored navigation structure & category placement
  await until(() => options.run(() => !!document.querySelector('#opt-tab-general')), 'options loaded');
  const navLabels = await options.run(() =>
    [...document.querySelectorAll('.opt-nav-item .opt-nav-label')].map((el) => el.textContent)
  );
  assert.deepEqual(navLabels, [
    '常规',
    '外观与侧边栏',
    '自动标签规则',
    '分组与清扫规则',
    'AI 管理',
    '快照与本地备份',
    '新手任务',
    '意见反馈',
    '本地诊断日志',
  ]);

  // Verify fullscreen auto-hide moved to appearance, cleanup dedup moved to organize-rules
  assert.equal(
    await options.run(() => !!document.querySelector('#general [aria-label="全屏时自动隐藏侧边栏"]')),
    false
  );
  assert.equal(
    await options.run(() => !!document.querySelector('#dedup [name="dedup-cleanup"]')),
    false
  );
  assert.equal(
    await options.run(() => !!document.querySelector('#appearance [aria-label="全屏时自动隐藏侧边栏"]')),
    true
  );
  assert.equal(
    await options.run(() => !!document.querySelector('#organize-rules [name="dedup-cleanup"]')),
    true
  );

  // Verify tree spacing stays visible even when tree colors are turned OFF
  await click(options, '#opt-tab-appearance');
  await until(() => options.run(() => !document.querySelector('#appearance').closest('.opt-cat-panel').hidden), 'appearance visible');
  await click(options, '#tree-colors [aria-label="显示树颜色"]');
  await until(() => options.run(() =>
    document.querySelector('#tree-colors [aria-label="显示树颜色"]')?.ariaChecked === 'false'
  ), 'tree colors disabled');
  assert.equal(
    await options.run(() => !!document.querySelector('#tree-colors [aria-label="树间距"]')),
    true,
    'tree spacing must remain visible when tree colors are off'
  );
  // Restore tree colors on
  await click(options, '#tree-colors [aria-label="显示树颜色"]');
  await until(() => options.run(() =>
    document.querySelector('#tree-colors [aria-label="显示树颜色"]')?.ariaChecked === 'true'
  ), 'tree colors restored');

  // Verify AI Management 3 sub-tabs & deep-links
  await click(options, '#opt-tab-ai');
  await until(() => options.run(() => document.querySelector('#ai-subtab-core')?.ariaSelected === 'true'), 'ai core subtab');
  assert.equal(
    await options.run(() => !!document.querySelector('#ai-features [aria-label="AI 标题精简总开关"]')),
    true,
    'AI feature overview includes AI 标题精简'
  );
  await until(
    () =>
      options.run(() => {
        const switches = [...document.querySelectorAll('#ai-features [role="switch"]')];
        const moveSwitch = document.querySelector('#ai-features [aria-label="AI 整理移入已有或新建工作区"]');
        const others = switches.filter((el) => el !== moveSwitch);
        return switches.length === 7 && !!moveSwitch && moveSwitch.getAttribute('aria-checked') === 'false'
          && !moveSwitch.disabled
          && others.every((el) => el.getAttribute('aria-checked') === 'true');
      }),
    'all 7 AI overview switches match defaults (6 enabled, moveToWorkspaces disabled by default)'
  );
  // Toggling AI 整理移入已有或新建工作区 persists and disables when AI 语义整理 is turned off
  await click(options, '#ai-features [aria-label="AI 整理移入已有或新建工作区"]');
  await until(() => options.run(() =>
    document.querySelector('#ai-features [aria-label="AI 整理移入已有或新建工作区"]')?.ariaChecked === 'true'
  ), 'moveToWorkspaces enabled');
  await click(options, '#ai-features [aria-label="AI 语义整理"]');
  await until(() => options.run(() => {
    const el = document.querySelector('#ai-features [aria-label="AI 整理移入已有或新建工作区"]');
    return el?.disabled === true && el?.ariaChecked === 'true';
  }), 'moveToWorkspaces disabled while preserving preference when organizeUseAi is off');
  await click(options, '#ai-features [aria-label="AI 语义整理"]');
  await until(() => options.run(() => {
    const el = document.querySelector('#ai-features [aria-label="AI 整理移入已有或新建工作区"]');
    return el?.disabled === false && el?.ariaChecked === 'true';
  }), 'moveToWorkspaces re-enabled when organizeUseAi is restored');
  await click(options, '#ai-features [aria-label="AI 整理移入已有或新建工作区"]');
  await until(() => options.run(() =>
    document.querySelector('#ai-features [aria-label="AI 整理移入已有或新建工作区"]')?.ariaChecked === 'false'
  ), 'moveToWorkspaces restored to false');
  await click(options, '#ai-subtab-privacy');
  await until(() => options.run(() => !document.querySelector('#ai-privacy').closest('.opt-subtab-panel').hidden), 'ai privacy visible');
  await click(options, '#ai-subtab-titles');
  await until(() => options.run(() => !document.querySelector('#ai-titles').closest('.opt-subtab-panel').hidden), 'ai titles visible');
  await click(options, '#ai-titles a[href="#ai-privacy"]');
  await until(() => options.run(() => document.querySelector('#ai-subtab-privacy')?.ariaSelected === 'true'), 'jump from titles to privacy');
  console.log('PASS refactored settings IA, tree spacing visibility and AI 3 sub-tabs');

  // 2. Test Switch #1: panelAutoMultiColumn
  const wsA = (await send('CREATE_WORKSPACE', { name: 'Alpha', withNewTab: false })).workspace.id;
  const wsB = (await send('CREATE_WORKSPACE', { name: 'Beta', withNewTab: false })).workspace.id;
  await panel.cdp('Page.bringToFront');
  await until(() => panel.run(() => document.querySelectorAll('.sp-column').length >= 2), 'wide panel auto multi-column');

  await click(options, '#opt-tab-appearance');
  await click(options, '#appearance [aria-label="宽屏侧边栏自动多列排布"]');
  await until(async () => (await send('GET_STATE')).state.settings.panelAutoMultiColumn === false, 'panelAutoMultiColumn saved false');
  await panel.cdp('Page.bringToFront');
  await until(() => panel.run(() => document.querySelectorAll('.sp-column').length === 0), 'single column when disabled');

  await click(options, '#appearance [aria-label="宽屏侧边栏自动多列排布"]');
  await until(async () => (await send('GET_STATE')).state.settings.panelAutoMultiColumn === true, 'panelAutoMultiColumn saved true');
  await panel.cdp('Page.bringToFront');
  await until(() => panel.run(() => document.querySelectorAll('.sp-column').length >= 2), 'multi-column restored');
  console.log('PASS Switch #1: panelAutoMultiColumn');

  // 3. Test Switch #2: tabHoverDetails
  const tabA1 = (await send('CREATE_WORKSPACE_TAB', { workspaceId: wsA })).tabId;
  await panel.run((id, url) => chrome.tabs.update(id, { url }), tabA1, pages.url('alpha-page'));
  await until(async () => (await send('GET_STATE')).state.tabs[tabA1]?.url === pages.url('alpha-page'), 'alpha-page loaded');

  const hoverTabRow = async (tabId) => {
    await panel.cdp('Page.bringToFront');
    const pt = await panel.run((id) => {
      const row = document.getElementById('tab-row-' + id);
      row.scrollIntoView({ block: 'center' });
      const r = row.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, tabId);
    await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y });
  };

  // Turn tabHoverDetails OFF and verify hover popover never appears
  await click(options, '#opt-tab-appearance');
  await click(options, '#appearance [aria-label="悬停显示网页详情浮卡"]');
  await until(async () => (await send('GET_STATE')).state.settings.tabHoverDetails === false, 'tabHoverDetails saved false');
  await hoverTabRow(tabA1);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(await panel.run(() => !!document.querySelector('.tab-details')), false, 'hover details hidden when disabled');

  // Turn tabHoverDetails ON and verify hover popover appears
  await click(options, '#appearance [aria-label="悬停显示网页详情浮卡"]');
  await until(async () => (await send('GET_STATE')).state.settings.tabHoverDetails === true, 'tabHoverDetails saved true');
  await panel.cdp('Page.bringToFront');
  await panel.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  await hoverTabRow(tabA1);
  await until(() => panel.run(() => !!document.querySelector('.tab-details')), 'hover details shown when enabled');
  console.log('PASS Switch #2: tabHoverDetails');

  // 4. Test Switch #3: newBlankTabFollowWorkspace
  await click(options, '#opt-tab-general');
  await click(options, '#general [aria-label="新建空白标签页自动归入当前工作区"]');
  await until(async () => (await send('GET_STATE')).state.settings.newBlankTabFollowWorkspace === false, 'newBlankTabFollowWorkspace saved false');

  // Activate tabA1 inside wsA, then create a blank new tab (simulating Cmd+T)
  await panel.run((id) => chrome.tabs.update(id, { active: true }), tabA1);
  await until(async () => (await send('GET_STATE')).state.tabs[tabA1]?.active === true, 'tabA1 active');
  const blankLoose = await panel.run(async () => (await chrome.tabs.create({ url: 'chrome://newtab', active: true })).id);
  await until(async () => (await send('GET_STATE')).state.tabs[blankLoose] !== undefined, 'blankLoose tracked');
  assert.equal((await send('GET_STATE')).state.tabs[blankLoose].workspaceId, null, 'blank new tab goes to ungrouped when disabled');
  await panel.run((id) => chrome.tabs.remove(id), blankLoose);

  // Turn newBlankTabFollowWorkspace back ON
  await click(options, '#general [aria-label="新建空白标签页自动归入当前工作区"]');
  await until(async () => (await send('GET_STATE')).state.settings.newBlankTabFollowWorkspace === true, 'newBlankTabFollowWorkspace saved true');
  await panel.run((id) => chrome.tabs.update(id, { active: true }), tabA1);
  await until(async () => (await send('GET_STATE')).state.tabs[tabA1]?.active === true, 'tabA1 active again');
  const blankFollow = await panel.run(async () => (await chrome.tabs.create({ url: 'chrome://newtab', active: true })).id);
  await until(async () => (await send('GET_STATE')).state.tabs[blankFollow]?.workspaceId === wsA, 'blank new tab follows active workspace when enabled');
  await panel.run((id) => chrome.tabs.remove(id), blankFollow);
  console.log('PASS Switch #3: newBlankTabFollowWorkspace');

  // 5. Test Switch #4: closeTabReturnToPrevious
  // Create tabs in wsB so tab order is [..., tabA1, tabB1, tabB2, tabB3]
  const tabB1 = (await send('CREATE_WORKSPACE_TAB', { workspaceId: wsB })).tabId;
  const tabB2 = (await send('CREATE_WORKSPACE_TAB', { workspaceId: wsB })).tabId;
  const tabB3 = (await send('CREATE_WORKSPACE_TAB', { workspaceId: wsB })).tabId;
  await panel.run((id, url) => chrome.tabs.update(id, { url }), tabB1, pages.url('b1'));
  await panel.run((id, url) => chrome.tabs.update(id, { url }), tabB2, pages.url('b2'));
  await panel.run((id, url) => chrome.tabs.update(id, { url }), tabB3, pages.url('b3'));

  // Disable closeTabReturnToPrevious: visit tabA1 -> tabB2, then close tabB2.
  // With MRU off, Chrome should stay on a neighbor in wsB (tabB1 or tabB3), NOT jump back to tabA1!
  await click(options, '#opt-tab-general');
  await click(options, '#general [aria-label="关闭标签页后切回上次浏览的页面"]');
  await until(async () => (await send('GET_STATE')).state.settings.closeTabReturnToPrevious === false, 'closeTabReturnToPrevious saved false');

  await panel.run((id) => chrome.tabs.update(id, { active: true }), tabA1);
  await until(async () => (await send('GET_STATE')).state.tabs[tabA1]?.active === true, 'visited tabA1');
  await panel.run((id) => chrome.tabs.update(id, { active: true }), tabB2);
  await until(async () => (await send('GET_STATE')).state.tabs[tabB2]?.active === true, 'visited tabB2');
  await send('CLOSE_TAB', { tabId: tabB2 });
  await until(async () => !(await send('GET_STATE')).state.tabs[tabB2], 'tabB2 closed');
  const activeAfterNativeClose = await panel.run(async () => {
    const [active] = await chrome.tabs.query({ currentWindow: true, active: true });
    return active?.id;
  });
  assert.notEqual(activeAfterNativeClose, tabA1, 'closing active tab must follow native neighbor when MRU switch is off');

  // Re-enable closeTabReturnToPrevious: visit tabA1 -> tabB3, then close tabB3 -> must return to tabA1!
  await click(options, '#general [aria-label="关闭标签页后切回上次浏览的页面"]');
  await until(async () => (await send('GET_STATE')).state.settings.closeTabReturnToPrevious === true, 'closeTabReturnToPrevious saved true');
  await panel.run((id) => chrome.tabs.update(id, { active: true }), tabA1);
  await until(async () => (await send('GET_STATE')).state.tabs[tabA1]?.active === true, 'visited tabA1 again');
  await panel.run((id) => chrome.tabs.update(id, { active: true }), tabB3);
  await until(async () => (await send('GET_STATE')).state.tabs[tabB3]?.active === true, 'visited tabB3');
  await send('CLOSE_TAB', { tabId: tabB3 });
  await until(async () => (await send('GET_STATE')).state.tabs[tabA1]?.active === true, 'returned to tabA1 when MRU switch is on');
  console.log('PASS Switch #4: closeTabReturnToPrevious');

  // 6. Test Switch #5: dragTabToNewWindow
  await click(options, '#opt-tab-general');
  await click(options, '#general [aria-label="拖出侧边栏拆分为新窗口"]');
  await until(async () => (await send('GET_STATE')).state.settings.dragTabToNewWindow === false, 'dragTabToNewWindow saved false');

  const windowCount = () => panel.run(async () => (await chrome.windows.getAll()).length);
  const initialWindows = await windowCount();

  const dragOutside = async (tabId) => {
    await bringToFront(panel);
    await panel.run(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return panel.run((id) => {
      const row = document.getElementById('tab-row-' + id);
      row.scrollIntoView({ block: 'center' });
      const r = row.getBoundingClientRect();
      const startX = r.left + 20;
      const startY = r.top + r.height / 2;
      row.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true, cancelable: true, isPrimary: true, button: 0, pointerType: 'mouse', pointerId: 1,
        clientX: startX, clientY: startY, screenX: startX + 100, screenY: startY + 100,
      }));
      const shell = document.querySelector('.sp-shell');
      shell.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, isPrimary: true, buttons: 1, pointerType: 'mouse', pointerId: 1,
        clientX: startX + 20, clientY: startY + 20, screenX: startX + 120, screenY: startY + 120,
      }));
      shell.dispatchEvent(new PointerEvent('pointermove', {
        bubbles: true, cancelable: true, isPrimary: true, buttons: 1, pointerType: 'mouse', pointerId: 1,
        clientX: window.innerWidth + 120, clientY: startY + 20, screenX: startX + 600, screenY: startY + 120,
      }));
      shell.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true, cancelable: true, isPrimary: true, button: 0, pointerType: 'mouse', pointerId: 1,
        clientX: window.innerWidth + 120, clientY: startY + 20, screenX: startX + 600, screenY: startY + 120,
      }));
      return true;
    }, tabId);
  };

  assert.equal(await dragOutside(tabB1), true);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await windowCount(), initialWindows, 'dragging outside side panel must not open new window when disabled');
  assert.equal(
    await panel.run(() => document.querySelector('.sp-toast')?.textContent ?? ''),
    '',
    'side panel itself suppresses detach without triggering error toast'
  );

  // Turn dragTabToNewWindow back ON and verify dragging outside detaches into a new window
  await click(options, '#opt-tab-general');
  await click(options, '#general [aria-label="拖出侧边栏拆分为新窗口"]');
  await until(async () => (await send('GET_STATE')).state.settings.dragTabToNewWindow === true, 'dragTabToNewWindow saved true');
  assert.equal(await dragOutside(tabB1), true);
  await until(async () => (await windowCount()) === initialWindows + 1, 'dragging outside opens new window when enabled');
  console.log('PASS Switch #5: dragTabToNewWindow');

  // 7. Test restore-default buttons for workspace & tree expansion limits
  await click(options, '#opt-tab-general');
  const setNumber = async (selector, value) => {
    await click(options, selector);
    await options.run((sel) => document.querySelector(sel).select(), selector);
    await options.cdp('Input.insertText', { text: String(value) });
    for (const type of ['keyDown', 'keyUp']) {
      await options.cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    }
  };
  const limitControls = [
    {
      input: '#general [aria-label="同时展开的工作区上限"]',
      reset: '#general [aria-label="恢复同时展开的工作区上限默认值"]',
      toggle: '#general [aria-label="限制同时展开的工作区数量"]',
      valueKey: 'maxExpandedWorkspaces',
      enabledKey: 'limitExpandedWorkspaces',
    },
    {
      input: '#general [aria-label="同时展开的树上限"]',
      reset: '#general [aria-label="恢复同时展开的树上限默认值"]',
      toggle: '#general [aria-label="限制同时展开的树数量"]',
      valueKey: 'maxExpandedTrees',
      enabledKey: 'limitExpandedTrees',
    },
  ];
  for (const ctl of limitControls) {
    assert.equal(await options.run((sel) => document.querySelector(sel)?.disabled, ctl.reset), true);
    await setNumber(ctl.input, 1);
    await until(async () => (await send('GET_STATE')).state.settings[ctl.valueKey] === 1, `${ctl.valueKey} saved 1`);
    await until(() => options.run((sel) => document.querySelector(sel)?.disabled === false, ctl.reset), `${ctl.valueKey} reset enabled`);
    await click(options, ctl.toggle);
    await until(async () => (await send('GET_STATE')).state.settings[ctl.enabledKey] === false, `${ctl.enabledKey} off`);
    assert.equal(await options.run((sel) => document.querySelector(sel)?.disabled, ctl.reset), true);
    await click(options, ctl.toggle);
    await until(() => options.run((sel) => document.querySelector(sel)?.disabled === false, ctl.reset), `${ctl.valueKey} reset re-enabled`);
    await click(options, ctl.reset);
    await until(async () => (await send('GET_STATE')).state.settings[ctl.valueKey] === 3, `${ctl.valueKey} restored to 3`);
    await until(
      () => options.run((i, b) => document.querySelector(i)?.value === '3' && document.querySelector(b)?.disabled === true, ctl.input, ctl.reset),
      `${ctl.valueKey} UI restored`
    );
  }
  console.log('PASS restore default buttons for workspace and tree expansion limits');
} finally {
  await pages.close().catch(() => {});
  await browser?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
}
