// Build first, then run with: node tests/tabOutdentDrag.browser.mjs <Chrome for Testing executable>
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-outdent-'));
const server = createServer((req, res) => {
  const name = decodeURIComponent((req.url || '/').slice(1) || 'root');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(`<title>${name}</title><h1>${name}</h1>`);
}).listen(0, '127.0.0.1');

let browser;
try {
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  browser = await launchExtension(process.argv[2], profile, ['--window-size=1220,854']);
  const launcher = await browser.page('options.html');

  const setup = await launcher.run(async (origin) => {
    const create = async (slug) => chrome.tabs.create({ url: `${origin}/${encodeURIComponent(slug)}`, active: false });
    const fb = await create('Facebook');
    const matthew = await create('Matthew');
    const threads = await create('Threads');
    const x = await create('X');
    const ytStudio = await create('YouTube Studio');
    const google = await create('Google');
    const youtube = await create('YouTube');
    const all = [fb, matthew, threads, x, ytStudio, google, youtube];
    const groupId = await chrome.tabs.group({ tabIds: all.map(t => t.id) });
    await chrome.tabGroups.update(groupId, { title: 'Social' });

    // Wait for background to track all tabs in the workspace.
    const deadline = Date.now() + 8000;
    let wsId = null;
    while (Date.now() < deadline) {
      const { state } = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
      const tracked = all.every(t => state.tabs[t.id]?.workspaceId);
      if (tracked) {
        wsId = state.tabs[fb.id].workspaceId;
        break;
      }
      await new Promise(r => setTimeout(r, 50));
    }
    if (!wsId) throw new Error('Workspace not tracked');

    // Arrange exact nested hierarchy matching the screenshot:
    // Facebook (0)
    //   Matthew (1)
    //   Threads (1)
    //   X (1)
    //     YouTube Studio (2)
    //       Google (3)
    //       YouTube (3)
    const move = (tabId, targetParentTabId, referenceTabId, position) =>
      chrome.runtime.sendMessage({
        type: 'MOVE_TAB',
        tabId,
        targetWorkspaceId: wsId,
        targetParentTabId,
        ...(referenceTabId ? { referenceTabId, position } : {}),
      });

    await move(matthew.id, fb.id);
    await move(threads.id, fb.id, matthew.id, 'after');
    await move(x.id, fb.id, threads.id, 'after');
    await move(ytStudio.id, x.id);
    await move(google.id, ytStudio.id);
    await move(youtube.id, ytStudio.id, google.id, 'after');

    return {
      windowId: fb.windowId,
      wsId,
      ids: {
        fb: fb.id,
        matthew: matthew.id,
        threads: threads.id,
        x: x.id,
        ytStudio: ytStudio.id,
        google: google.id,
        youtube: youtube.id,
      },
    };
  }, baseUrl);

  const opened = await launcher.cdp('Runtime.evaluate', {
    expression: `chrome.sidePanel.open({windowId:${setup.windowId}})`,
    userGesture: true,
    awaitPromise: true,
  });
  assert.equal(opened.exceptionDetails, undefined);

  const target = await until(
    async () => (await browser.targets()).find(t => t.url.endsWith('/sidepanel.html')),
    'docked sidepanel',
  );
  const panel = await browser.attach(target.targetId);

  const mouse = (type, x, y) => panel.cdp('Input.dispatchMouseEvent', {
    type,
    x,
    y,
    button: 'left',
    buttons: type === 'mouseReleased' ? 0 : 1,
    clickCount: 1,
  });

  const getState = () => launcher.run(async () => (await chrome.runtime.sendMessage({ type: 'GET_STATE' })).state);

  const waitRow = (tabId) => until(() => panel.run((id) => {
    const row = document.getElementById(`tab-row-${id}`);
    if (!row) return null;
    const rect = row.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height, bottom: rect.bottom };
  }, tabId), `row ${tabId}`);

  const waitSettled = () => until(
    () => panel.run(() => !document.querySelector('.tab-drag-preview, .is-lifted, .tree-list.is-removing')),
    'drag settled',
  );

  const readSlotCue = () => panel.run(() => {
    const slot = document.querySelector('.tab-drop-indicator');
    if (!slot) return null;
    const style = getComputedStyle(slot);
    return {
      intent: slot.getAttribute('data-drop-intent'),
      borderColor: style.borderTopColor,
      label: slot.textContent?.trim() || '',
    };
  });

  const { ids } = setup;
  await waitRow(ids.youtube);

  // 0. Verify all 4 semantic intents (sibling, nest, outdent, root) produce distinct border colors & labels.
  {
    const ytBox = await waitRow(ids.youtube);
    const gBox = await waitRow(ids.google);
    const startX = Math.floor(ytBox.left + 90);
    const startY = Math.floor(ytBox.top + ytBox.height / 2);
    await mouse('mousePressed', startX, startY);

    // Sibling (before Google, same parent YouTube Studio) => workspace color, no label.
    await mouse('mouseMoved', startX, Math.floor(gBox.top + 3));
    const siblingCue = await until(async () => {
      const cue = await readSlotCue();
      return cue?.intent === 'sibling' ? cue : null;
    }, 'sibling intent cue');
    assert.equal(siblingCue.label, '', 'sibling slot stays clean without label');

    // Nest (middle of Google — note the open 'before' slot pushed Google down by 33px).
    const gLive = await panel.run((id) => {
      const area = document.getElementById(`tab-row-${id}`)?.parentElement?.querySelector(':scope > .tab-drop-area');
      const r = area?.getBoundingClientRect();
      return r ? { top: r.top, height: r.height } : null;
    }, ids.google);
    await mouse('mouseMoved', startX, Math.floor(gLive.top + gLive.height / 2));
    const nestCue = await until(async () => {
      const cue = await readSlotCue();
      return cue?.intent === 'nest' ? cue : null;
    }, 'nest intent cue');
    assert.equal(nestCue.label, '成为「Google」子级');
    assert.ok(await panel.run((id) => document.getElementById(`tab-row-${id}`)?.classList.contains('drag-over-tab'), ids.google),
      'nest target row receives drag-over-tab');

    // Outdent (down into Social workspace's tail below Google's nest slot -> depth 2, sibling of YouTube Studio) => amber outdent + reference name.
    const tailPoint = await panel.run((wsId) => {
      const tail = document.querySelector(`#ws-card-${wsId} .tree-drop-tail`);
      const r = tail?.getBoundingClientRect();
      return r ? Math.floor(r.top + r.height / 2) : null;
    }, setup.wsId);
    await mouse('mouseMoved', startX, tailPoint);
    const outdentCue = await until(async () => {
      const cue = await readSlotCue();
      return cue?.intent === 'outdent' ? cue : null;
    }, 'outdent intent cue');
    assert.equal(outdentCue.label, '与「YouTube Studio」同级');

    // Pull left 45px inside the open outdent slot -> root intent (leaving tree completely) => slate + root label.
    const outdentSlotY = await panel.run(() => {
      const r = document.querySelector('.tab-drop-indicator')?.getBoundingClientRect();
      return r ? Math.floor(r.top + r.height / 2) : null;
    });
    await mouse('mouseMoved', startX, outdentSlotY);
    await mouse('mouseMoved', startX - 45, outdentSlotY);
    const rootCue = await until(async () => {
      const cue = await readSlotCue();
      return cue?.intent === 'root' ? cue : null;
    }, 'root intent cue');
    assert.equal(rootCue.label, '移出到根级');

    const distinctColors = new Set([siblingCue.borderColor, nestCue.borderColor, outdentCue.borderColor, rootCue.borderColor]);
    assert.equal(distinctColors.size, 4,
      `All 4 drop intents must have distinct border colors: ${JSON.stringify({ siblingCue, nestCue, outdentCue, rootCue })}`);

    // Cancel drag with Escape so the original tree stays intact for scenarios 1-5.
    await panel.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await mouse('mouseReleased', startX - 45, startY + 10);
    await waitSettled();
  }

  // 1. Drag last nested child (YouTube, depth 3) straight DOWN into the bottom tail ->
  //    must outdent to depth 2 (sibling AFTER YouTube Studio, parent = X).
  {
    const ytBox = await waitRow(ids.youtube);
    const startX = Math.floor(ytBox.left + 90);
    const startY = Math.floor(ytBox.top + ytBox.height / 2);
    await mouse('mousePressed', startX, startY);
    await mouse('mouseMoved', startX, startY + 10);
    await until(() => panel.run(() => !!document.querySelector('.tab-drop-indicator')), 'tail drop slot');
    await mouse('mouseReleased', startX, startY + 10);
    await waitSettled();

    await until(async () => {
      const state = await getState();
      return state.tabs[ids.youtube]?.parentTabId === ids.x;
    }, 'YouTube promoted to sibling of YouTube Studio');
    const state = await getState();
    assert.ok(state.tabs[ids.youtube].order > state.tabs[ids.ytStudio].order,
      'YouTube lands AFTER YouTube Studio');
  }

  // 2. Drag YouTube (now depth 2, last child under X) DOWN into tail and pull LEFT ->
  //    must outdent to depth 1 (sibling AFTER X, parent = Facebook) and then depth 0 (root AFTER Facebook).
  {
    const ytBox = await waitRow(ids.youtube);
    const startX = Math.floor(ytBox.left + 90);
    const startY = Math.floor(ytBox.top + ytBox.height / 2);
    await mouse('mousePressed', startX, startY);
    await mouse('mouseMoved', startX, startY + 10);
    await until(() => panel.run(() => !!document.querySelector('.tab-drop-indicator')), 'tail slot at depth 1');
    // Pull left 25px inside the open slot -> step from depth 1 (after X) to depth 0 (after Facebook).
    await mouse('mouseMoved', startX - 25, startY + 10);
    await until(() => panel.run(() => !!document.querySelector('.tree-list > .tab-drop-indicator')), 'slot stepped out to root');
    await mouse('mouseReleased', startX - 25, startY + 10);
    await waitSettled();

    await until(async () => {
      const state = await getState();
      return state.tabs[ids.youtube]?.parentTabId === null;
    }, 'YouTube promoted to root sibling of Facebook');
    const state = await getState();
    const ws = state.workspaces.find(w => w.id === setup.wsId);
    const rootIds = ws.rootOrder.filter(e => e.kind === 'tab').map(e => e.tabId);
    assert.ok(rootIds.indexOf(ids.youtube) > rootIds.indexOf(ids.fb),
      `YouTube lands AFTER Facebook at root: ${JSON.stringify(rootIds)}`);
  }

  // 3. Drag Google (now ONLY child of YouTube Studio, depth 3) straight DOWN ->
  //    must outdent to depth 2 (sibling AFTER YouTube Studio, parent = X).
  {
    const gBox = await waitRow(ids.google);
    const startX = Math.floor(gBox.left + 90);
    const startY = Math.floor(gBox.top + gBox.height / 2);
    await mouse('mousePressed', startX, startY);
    await mouse('mouseMoved', startX, startY + 10);
    // Note: YouTube (root) sits right below Google now, so pulling left on Google's row or bottom edge
    // steps cleanly out of YouTube Studio to depth 2 (after YouTube Studio)!
    await mouse('mouseMoved', startX - 24, startY);
    await until(() => panel.run(() => !!document.querySelector('.tab-drop-indicator')), 'horizontal outdent slot');
    await mouse('mouseReleased', startX - 24, startY);
    await waitSettled();

    await until(async () => {
      const state = await getState();
      return state.tabs[ids.google]?.parentTabId === ids.x;
    }, 'Google promoted to sibling of YouTube Studio via leftward pull');
    const state = await getState();
    assert.ok(state.tabs[ids.google].order > state.tabs[ids.ytStudio].order,
      'Google lands AFTER YouTube Studio');
  }

  // 4. Drag Matthew (depth 1, first child of Facebook, with Threads right below it) straight LEFT ->
  //    must outdent to root (sibling AFTER Facebook), NOT nest inside Threads!
  {
    const mBox = await waitRow(ids.matthew);
    const startX = Math.floor(mBox.left + 90);
    const startY = Math.floor(mBox.top + mBox.height / 2);
    await mouse('mousePressed', startX, startY);
    await mouse('mouseMoved', startX - 26, startY);
    await until(() => panel.run(() => !!document.querySelector('.tree-list > .tab-drop-indicator')), 'Matthew root drop slot');
    await mouse('mouseReleased', startX - 26, startY);
    await waitSettled();

    await until(async () => {
      const state = await getState();
      return state.tabs[ids.matthew]?.parentTabId === null;
    }, 'Matthew promoted to root sibling of Facebook');
    const state = await getState();
    const ws = state.workspaces.find(w => w.id === setup.wsId);
    const rootIds = ws.rootOrder.filter(e => e.kind === 'tab').map(e => e.tabId);
    assert.equal(rootIds[rootIds.indexOf(ids.fb) + 1], ids.matthew,
      `Matthew lands directly AFTER Facebook at root: ${JSON.stringify(rootIds)}`);
  }

  // 5. Drag Threads (depth 1, under Facebook) onto bottom edge of Google (depth 2, under X)
  //    and then pull LEFT inside the open drop slot -> outdent from depth 2 -> depth 1 (after X).
  {
    const tBox = await waitRow(ids.threads);
    const startX = Math.floor(tBox.left + 90);
    const startY = Math.floor(tBox.top + tBox.height / 2);
    await mouse('mousePressed', startX, startY);
    // Lift Threads first, then read Google's settled drop-area coordinates.
    await mouse('mouseMoved', startX + 8, startY);
    await until(() => panel.run(() => !!document.querySelector('.tab-drag-preview')), 'Threads lifted');
    await until(() => panel.run(() => !document.querySelector('.tree-list.is-removing')), 'lift slide settled');
    const gBox = await waitRow(ids.google);
    const targetX = Math.floor(gBox.left + 90);
    const targetBottomY = Math.floor(gBox.top + gBox.height * 0.85);
    await mouse('mouseMoved', targetX, targetBottomY);
    const initialSlot = await until(() => panel.run(() => {
      const r = document.querySelector('.tab-drop-indicator')?.getBoundingClientRect();
      return r ? { left: r.left, top: r.top, height: r.height } : null;
    }), 'slot below Google');
    const slotY = Math.floor(initialSlot.top + initialSlot.height / 2);
    await mouse('mouseMoved', targetX, slotY);
    await mouse('mouseMoved', targetX - 24, slotY);
    await until(() => panel.run((prevLeft) => {
      const r = document.querySelector('.tab-drop-indicator')?.getBoundingClientRect();
      return r && r.left < prevLeft - 5;
    }, initialSlot.left), 'open slot stepped left to shallower ancestor');
    await mouse('mouseReleased', targetX - 24, slotY);
    await waitSettled();

    await until(async () => {
      const state = await getState();
      return state.tabs[ids.threads]?.parentTabId === ids.fb &&
        state.tabs[ids.threads].order > state.tabs[ids.x].order;
    }, 'Threads outdented inside open slot to sibling AFTER X');
  }

  console.log('PASS all 4 semantic drop colors/labels + 5 real-pointer child-outdent drag scenarios');
} finally {
  await browser?.close();
  server.close();
  await rm(profile, { recursive: true, force: true });
}
