// Real Chrome tabs and MV3 background. Only the model endpoint is simulated.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twig-combined-'));
const server = createServer((req,res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<title>' + req.url.slice(1) + '</title>');
}).listen(0, '127.0.0.1');
await once(server, 'listening');
let browser, panel;
const capture = async name => {
  if (panel) await panel.run(async () => {
    const target = document.querySelector('dialog[open]');
    if (target) await Promise.all(target.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(()=>{})));
  });
  if (panel && process.env.TABSPACE_SNAPSHOT_DIR) await writeFile(join(process.env.TABSPACE_SNAPSHOT_DIR, name + '.png'),
    Buffer.from((await panel.cdp('Page.captureScreenshot')).data,'base64'));
};
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, ['--no-proxy-server',
    '--host-resolver-rules=MAP *.test 127.0.0.1, MAP api.deepseek.com ~NOTFOUND']);
  const options = await browser.page('options.html');
  const worker = await browser.attach(browser.worker.targetId);
  await worker.run(() => {
    globalThis.calls = [];
    globalThis.fetch = async (url, init) => {
      if (!url.includes('chat/completions')) return Response.json({});
      const body = JSON.parse(init.body);
      const input = JSON.parse(body.messages[1].content);
      calls.push(input);
      if (globalThis.timeoutPlan) return { ok: true, async json() { throw new DOMException('private', 'AbortError'); } };
      if (globalThis.hold) await new Promise((_,reject) => init.signal.addEventListener('abort', () => {
        globalThis.aborted = true;
        reject(new DOMException('cancel','AbortError'));
      }));
      const answer = {
        sections: globalThis.bad ? undefined : ['开发资料','设计参考'].map((title,i) => ({
          title, tabIds: input.tabs.filter(t => t.organize && Number(t.title === 'Design') === i).map(t => t.tabId),
        })),
        suggestions: input.tabs.filter(t => t.cleanup && t.title === 'Search').map(t => ({
          tabId: t.tabId, action: 'close', reason: '临时搜索页面',
        })),
      };
      return Response.json({ choices: [{message:{content: JSON.stringify(answer)}}],usage: { total_tokens: 36 } });
    };
  });
  const count = () => worker.run(() => calls.length);
  const send = (type, rest = {}) => options.run(msg => chrome.runtime.sendMessage(msg), { type, ...rest });
  const ok = async (...args) => {
    const r = await send(...args);
    assert.ok(r.ok, JSON.stringify(r));
    return r;
  };
  const state = async () => (await ok('GET_STATE')).state;
  const settings = async patch => ok('UPDATE_SETTINGS', { settings: { ...(await state()).settings, ...patch } });
  await ok('TABSPACE_AI_TITLES', { action: { kind: 'settings', config: { enabled: false } } });
  await settings({ deepseekApiKey:'stub', dedupEnabled:false, aiReading:'standard', newWorkspaceTabFirst:false,
    organizeUseAi: false, cleanupUseAi: false });
  panel = await browser.page('sidepanel.html');
  const workspaceId = (await ok('CREATE_WORKSPACE', { name:'研发' })).workspace.id;
  const url = name => 'http://plan.test:' + server.address().port + '/' + name;
  const add = async (name, ws = workspaceId) => {
    const { tabId } = await ok('CREATE_WORKSPACE_TAB', { workspaceId: ws });
    await options.run((id,url) => chrome.tabs.update(id, { url }), tabId, url(name));
    await until(async () => (await state()).tabs[tabId]?.title === name,name);
    return tabId;
  };
  await add('Docs');
  await add('Docs');
  const search = await add('Search');
  const design = await add('Design');
  await panel.cdp('Emulation.setDeviceMetricsOverride',{ width:360,height:780,deviceScaleFactor:1,mobile:false });
  const click = sel => clickElement(panel, sel);
  const has = sel => panel.run(s => !!document.querySelector(s),sel);
  const present = sel => until(() => has(sel),sel);
  const waitClose = () => until(async () => !await has('dialog[open]'),'dialog closed');
  const trigger = '#ws-card-' + workspaceId + ' [aria-label="整理工作区"]';
  const open = async (selector=trigger) => {
    await panel.cdp('Page.bringToFront');
    await present(selector);
    await panel.run(async s => {
      document.querySelector(s).scrollIntoView({ block:'center' });
      await Promise.all(document.querySelector(s).getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(()=>{})));
    },selector);
    await click(selector);
    await present('.ws-organize-menu[data-presence="open"] .combined-entry button');
    await click('.combined-entry button');
  };
  const close = () => click('.combined-dialog [aria-label="关闭"]');
  const ready = () => present('.combined-dialog .combined-summary');
  const visible = id => '[data-ai-tab="' + id + '"]';
  const choice = id => '[data-close-tab="' + id + '"]';
  const pages = async () => Object.values((await state()).tabs).filter(t => t.workspaceId === workspaceId);
  for (const [organizeUseAi, cleanupUseAi] of [[false,false],[true,false],[false,true],[true,true]]) {
    await settings({ organizeUseAi, cleanupUseAi });
    const start = await count();
    await open();
    if (start === 0 && organizeUseAi) {
      await present('.ai-consent');
      assert.equal(await count(),0);
      await click('.ai-plan-dialog .smart-dialog-confirm');
    }
    await ready();
    assert.equal(await count() - start, Number(organizeUseAi || cleanupUseAi));
    assert.equal(await panel.run(() => document.querySelectorAll('[data-close-tab]:checked').length),1);
    assert.equal(await has(choice(search)),cleanupUseAi);
    assert.ok(await has(visible(search)));
    if (organizeUseAi && cleanupUseAi) break;
    await close(); await waitClose();
  }
  await panel.cdp('Emulation.setEmulatedMedia',{ features:[{name:'prefers-color-scheme',value:'light'}] });
  await capture('combined-preview');
  const callsBefore = await count();
  const dup = await panel.run(() => Number(document.querySelector('[data-close-tab]:checked').dataset.closeTab));
  assert.ok(!await has(visible(dup)));
  await click(choice(dup));
  await present(visible(dup));
  await click(choice(search));
  assert.ok(!await has(visible(search)));
  await click(choice(search));
  await present(visible(search));
  await click('.combined-heading input');
  assert.ok(await has(visible(dup)));
  await click('.combined-heading input');
  await click('.combined-organize input');
  assert.ok(!await has(visible(search)));
  await click('.combined-organize input');
  await close(); await waitClose();
  await open(); await ready();
  assert.equal(await count(),callsBefore);
  assert.match(await panel.run(() => document.querySelector('.combined-summary').textContent),/预览/);
  assert.equal((await ok('GET_AI_USAGE')).usage.byFeature.combined.requests,3);
  await click('.combined-dialog .ws-dialog-btn-secondary');
  await ready();
  await until(async () => (await count()) === callsBefore + 1,'explicit refresh');
  await panel.run(id => document.querySelector('[data-ai-tab="'+id+'"]').dispatchEvent(
    new KeyboardEvent('keydown',{key:'ArrowDown',altKey:true,bubbles:true})),search);
  const group = () => panel.run(id => document.querySelector('[data-ai-tab="'+id+'"]').closest('.ai-section-card').querySelector('input').value,search);
  assert.equal(await group(),'设计参考');
  await click(choice(search)); await click(choice(search));
  assert.equal(await group(),'设计参考');
  assert.equal(await count(),callsBefore+1);
  console.log('PASS four combinations, consent, one call, local interactions, usage, cache, refresh, edited group restoration');
  await panel.cdp('Emulation.setEmulatedMedia',{ features:[{name:'prefers-color-scheme',value:'dark'}] });
  await capture('combined-dark');
  const snaps = (await ok('LIST_SNAPSHOTS')).snapshots;
  await click('.combined-dialog .smart-dialog-button');
  await present('.combined-toast button');
  assert.equal((await pages()).length,3);
  assert.ok((await state()).tabs[search]);
  assert.equal((await state()).history.undoLabel,'清扫并整理');
  const updated = (await ok('LIST_SNAPSHOTS')).snapshots;
  assert.equal(updated.filter(s => !snaps.some(t => s.id === t.id)).length,1);
  assert.ok(updated.some(s => s.label.includes('清扫并整理前')));
  await click('.combined-toast button');
  await until(async () => (await pages()).length === 4,'single undo');
  assert.equal((await state()).workspaces.find(w => w.id === workspaceId).dividers.length,0);
  assert.equal((await pages()).filter(t => t.url === url('Docs')).length,2);
  console.log('PASS one click apply, snapshot, single undo and page restoration');
  await panel.cdp('Page.bringToFront');
  const preview = (params={}) => ok('PREVIEW_COMBINED',{workspaceId,requestId:crypto.randomUUID(),refresh:true,...params});
  const apply = (plan,tabIds,sections) => send('APPLY_COMBINED',{workspaceId,planId:plan.planId,tabIds,sections});
  const stale = await preview();
  await ok('ADD_DIVIDER',{workspaceId,label:'手动'});
  const blocked = await apply(stale,[search],stale.sections.filter(s => s.tabIds.includes(design)));
  assert.equal(blocked.ok,false);
  assert.ok((await state()).tabs[search]);
  await ok('UNDO');
  const changed = await preview();
  await options.run((id,url) => chrome.tabs.update(id,{url}),search,url('NewPage'));
  await until(async () => (await state()).tabs[search]?.title === 'NewPage','navigated');
  assert.equal((await apply(changed,[search],[])).ok,false);
  assert.ok((await state()).tabs[search]);
  await worker.run(() => { globalThis.bad=true; });
  const partial = await preview();
  assert.ok(partial.organizeError);
  const fallback = await preview({fallbackId:partial.planId});
  assert.ok(fallback.sections.length && !fallback.aiOrganize && fallback.aiCleanup);
  await worker.run(() => { globalThis.bad=false; globalThis.hold=true; });
  const wait = preview({requestId:'stop'}).catch(()=>null);
  await until(async () => (await count()) >= callsBefore + 5,'request sent');
  await ok('CANCEL_COMBINED',{requestId:'stop'});
  await until(() => worker.run(() => globalThis.aborted),'request aborted');
  await wait;
  await worker.run(() => { globalThis.hold=false; });
  console.log('PASS changed structure and navigation protection, local fallback, cancellation');
  await worker.run(() => { globalThis.timeoutPlan = true; });
  const beforeTimeout = (await pages()).map(t => t.tabId);
  await open();
  await present('.combined-dialog [role="alert"]');
  assert.ok(await has('.combined-dialog [data-scene="failure"]'));
  assert.ok(!await has('.combined-summary, .combined-dialog .smart-dialog-button'));
  const message = await panel.run(() => document.querySelector('.combined-dialog [role="alert"]').textContent);
  assert.equal(message.match(/超时/g)?.length, 1);
  assert.match(message, /未关闭/);
  await capture('combined-timeout-dark');
  await panel.cdp('Emulation.setEmulatedMedia',{ features:[{name:'prefers-color-scheme',value:'light'}] });
  await capture('combined-timeout');
  await until(() => options.run(async () => {
    const get = req => new Promise(resolve => { req.onsuccess = () => resolve(req.result); });
    const db = await get(indexedDB.open('tabspace-diagnostics'));
    const rows = await get(db.transaction('events').objectStore('events').getAll());
    db.close();
    return rows.some(r => r.action === '清扫并整理预览' && r.phase === '模型请求' && r.failed &&
      r.reason === '请求超时' && r.detail.includes('读取响应正文超时'));
  }), 'combined timeout diagnostic');
  await click('.combined-dialog .combined-link');
  await ready();
  assert.deepEqual((await pages()).map(t => t.tabId), beforeTimeout);
  await close(); await waitClose();
  await worker.run(() => { globalThis.timeoutPlan = false; });
  console.log('PASS illustrated timeout, local preview without changing tabs');
  await settings({organizeUseAi:false,cleanupUseAi:false});
  const a = await add('Loose',null);
  const b = await add('Loose',null);
  await open('[aria-label="智能整理未分组标签"]'); await ready();
  const toClose = await panel.run(() => Number(document.querySelector('[data-close-tab]:checked').dataset.closeTab));
  assert.ok([a,b].includes(toClose));
  await click('.combined-dialog .smart-dialog-button');
  await present('.combined-toast button');
  assert.ok(!(await state()).tabs[toClose]);
  assert.equal((await state()).workspaces.length,1);
  await click('.combined-toast button');
  await until(async () => Object.values((await state()).tabs).filter(t => t.url === url('Loose')).length === 2,'loose undo');
  console.log('PASS ungrouped local combined apply and undo without creating workspaces');
  // Enabling organizeMoveToWorkspaces via Organize settings applies to combined preview too.
  await settings({ organizeUseAi: true, cleanupUseAi: true, organizeMoveToWorkspaces: false });
  await panel.cdp('Page.bringToFront');
  await click(trigger);
  await present('.ws-organize-menu[data-presence="open"] [aria-label="整理更多设置"]');
  await click('.ws-organize-menu [aria-label="整理更多设置"]');
  await present('.ws-organize-menu [aria-label="移入已有或新建工作区"]');
  await click('.ws-organize-menu [aria-label="移入已有或新建工作区"]');
  await until(async () => (await state()).settings.organizeMoveToWorkspaces === true, 'moveToWorkspaces persisted');
  await click('.ws-organize-menu .ws-organize-back');
  await present('.ws-organize-menu .combined-entry button');
  await click('.ws-organize-menu .combined-entry button');
  await ready();
  await present('.combined-dialog .ai-target');
  assert.equal(await has('.combined-dialog .ai-scope-switch'), false, 'scope switch moved out of combined dialog');
  await close(); await waitClose();
  await settings({ organizeUseAi: false, cleanupUseAi: false, organizeMoveToWorkspaces: false });
  console.log('PASS organizeMoveToWorkspaces setting controls combined workspace destinations without in-dialog scope switch');
  // A rejected snapshot must never be bypassed, even if the caller supplied the flag.
  await panel.cdp('Page.bringToFront');
  await add('Docs');
  await panel.cdp('Page.bringToFront');
  const local = await preview();
  const closing = local.suggestions.filter(s => s.checked).map(s => s.tabId);
  assert.equal(closing.length,2);
  const rest = local.sections.map(s => ({...s,tabIds:s.tabIds.filter(id => !closing.includes(id))})).filter(s => s.tabIds.length);
  await worker.run(() => {
    const set = chrome.storage.local.set.bind(chrome.storage.local);
    chrome.storage.local.set = async value => {
      if (value.tabspace_snapshots_v1) {
        chrome.storage.local.set = set;
        throw new Error('QUOTA_BYTES');
      }
      return set(value);
    };
  });
  const rejected = await send('APPLY_COMBINED',{workspaceId,planId:local.planId,tabIds:closing,sections:rest,skipSafetySnapshot:true});
  assert.equal(rejected.ok,false);
  assert.match(rejected.error,/安全快照/);
  assert.equal((await pages()).length,5);
  await worker.run(() => {
    const remove = chrome.tabs.remove.bind(chrome.tabs);
    chrome.tabs.remove = async ids => {
      chrome.tabs.remove = remove;
      await remove(ids[0]);
      throw new Error('Partial');
    };
  });
  const half = await apply(local,closing,rest);
  assert.equal(half.ok,false);
  assert.equal(half.closedCount,1);
  assert.equal(half.organizedCount,0);
  assert.ok(half.actionId);
  assert.equal((await state()).workspaces.find(w => w.id === workspaceId).dividers.length,0);
  await ok('UNDO',{expectedAction:half.actionId});
  await until(async () => (await pages()).length === 5,'partial undo');
  console.log('PASS snapshot failure blocks bypass, partial close pauses organize and supports undo');
  const dest = (await ok('CREATE_WORKSPACE',{name:'归档'})).workspace.id;
  await panel.cdp('Page.bringToFront');
  const moving = await preview({moveToWorkspaces:true});
  assert.ok(moving.targets.some(t => t.id === dest));
  const docs = moving.suggestions.filter(s => s.checked).map(s => s.tabId);
  const moved = await apply(moving,docs,[{title:'归档',destination:dest,tabIds:[design]}]);
  assert.equal(moved.ok,true,JSON.stringify(moved));
  assert.equal((await state()).tabs[design].workspaceId,dest);
  await ok('UNDO',{expectedAction:moved.actionId});
  await until(async () => (await pages()).length === 5,'cross undo');
  assert.equal((await state()).tabs[design].workspaceId,workspaceId);
  console.log('PASS opt-in cross-workspace move and close undo together');
} catch (err) {
  if (panel) console.error(await panel.run(() => document.body.innerText.slice(-500)).catch(()=>null));
  await capture('combined-failure');
  throw err;
} finally {
  await browser?.close();
  server.close();
  await rm(profile,{recursive:true,force:true});
}
