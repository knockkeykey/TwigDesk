// Real Chrome, local pages and a deterministic model response. No user profile or live API.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'twig-rebuild-'));
const server = createServer((req,res) => {
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<title>' + req.url.slice(1) + '</title>');
}).listen(0, '127.0.0.1');
await once(server, 'listening');
let browser, panel;
const capture = async name => {
  if (panel) await panel.run(async () => {
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    await Promise.all(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(()=>{})));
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
      const input = JSON.parse(JSON.parse(init.body).messages[1].content);
      calls.push(input);
      if (globalThis.fail) throw Error('offline');
      const answer = { review: Object.fromEntries(input.tabs.filter(t=>t.title==='Unclear').map(t=>[t.tabId,'ambiguous'])),
        sections: ['TwigDesk','ONES','Video'].map(title => ({
        title, tabIds: input.tabs.filter(t => t.organize && (t.title.startsWith(title) ||
          (globalThis.second && title === 'TwigDesk' && t.title === 'banner.gif'))).map(t => t.tabId),
      })), suggestions: [] };
      return Response.json({ choices: [{message:{content: JSON.stringify(answer)}}] });
    };
  });
  const send = (type, rest = {}) => options.run(msg => chrome.runtime.sendMessage(msg), { type, ...rest });
  const ok = async (...args) => {
    const r = await send(...args);
    assert.ok(r.ok, JSON.stringify(r));
    return r;
  };
  const state = async () => (await ok('GET_STATE')).state;
  const settings = async patch => ok('UPDATE_SETTINGS', { settings: { ...(await state()).settings, ...patch } });
  await ok('TABSPACE_AI_TITLES', { action: { kind: 'settings', config: { enabled: false } } });
  await settings({ deepseekApiKey:'stub', dedupEnabled:false, aiReading:'standard', aiExcludedSites:'private.test',
    organizeUseAi:true, cleanupUseAi:true, organizeMoveToWorkspaces:false, aiOrganizeVirtualFolder:true });
  const names = Array.from({length:72}, (_,i) => ['TwigDesk','ONES','Video'][i%3] + i);
  names.splice(67,5,'Secret','banner.gif','Unclear','Video2','Pinned');
  const ids = await options.run(async (names,port) => {
    const ids = [];
    for (const [i,name] of names.entries()) {
      const site = name === 'Secret' ? 'private' : i%2 ? 'git' : 'analytics';
      const t = await chrome.tabs.create({url:'http://' + site + '.test:' + port + '/' + name,active:false,pinned:name==='Pinned'});
      ids.push(t.id);
    }
    return ids;
  },names,server.address().port);
  await until(async () => {
    const s = await state();
    return ids.every((id,i) => s.tabs[id]?.title === names[i]);
  }, '72 loaded tabs', 60000);
  const windowId = (await state()).tabs[ids[0]].windowId;
  const target = {workspaceId:null,windowId};
  const move = (i,p) => ok('MOVE_TAB',{tabId:ids[i],targetParentTabId:ids[p],targetWorkspaceId:null});
  await move(67,1);
  await move(3,1);
  await move(5,0);
  const wrap = async (title, list) => (await ok('CREATE_VIRTUAL_TAB',{...target,title,placement:{mode:'wrap',tabIds:list.map(i=>ids[i])}})).tabId;
  const old = await wrap('TwigDesk',[0,2,4,6,7,8,9,10,11]);
  const obsolete = await wrap('Old',[12,13]);
  await ok('ADD_DIVIDER',{...target,label:'Old divider'});
  panel = await browser.page('sidepanel.html');
  await panel.cdp('Emulation.setDeviceMetricsOverride',{ width:350,height:850,deviceScaleFactor:1,mobile:false });
  const click = sel => clickElement(panel, sel);
  const present = sel => until(() => panel.run(s => !!document.querySelector(s),sel),sel,18000);
  const toggle = '[aria-label="允许 AI 拆开并重组现有树"]';
  const open = async (combined=false) => {
    await panel.cdp('Page.bringToFront');
    await present('[aria-label="智能整理未分组标签"]');
    await click('[aria-label="智能整理未分组标签"]');
    await present('.ws-organize-menu[data-presence="open"] [aria-label="整理更多设置"]');
    await click('[aria-label="整理更多设置"]');
    await present(toggle + '[aria-checked="false"]');
    await click(toggle);
    await present(toggle + '[aria-checked="true"]');
    await capture('rebuild-menu');
    await click('.ws-organize-back');
    await click(combined ? '.combined-entry button' : '.ws-organize-action');
  };
  await open();
  await present('.ai-consent');
  await click('.ai-plan-dialog .smart-dialog-confirm');
  await present('.ai-rebuild-details');
  await capture('rebuild-preview');
  const input = await worker.run(() => calls.at(-1).tabs);
  assert.ok(input.some(i=>i.title==='Video5' && i.oldParent));
  assert.ok(input.some(i=>i.title==='Video11' && i.oldFolder==='TwigDesk'));
  assert.ok(!input.some(i=>i.cleanup || ['Secret','ONES1','Pinned'].includes(i.title)));
  assert.equal(await panel.run(() => document.querySelectorAll('[data-close-tab]').length),0);
  const apply = async () => {
    await click('.combined-dialog .smart-dialog-button');
    await present('.combined-toast button');
  };
  await apply();
  let s = await state();
  assert.ok(ids.every(id=>s.tabs[id]));
  assert.equal(s.tabs[ids[67]].parentTabId,ids[1]);
  assert.equal(s.tabs[ids[3]].parentTabId,old);
  assert.equal(s.tabs[ids[68]].reviewReason,'resource');
  assert.equal(s.tabs[ids[69]].reviewReason,'ambiguous');
  assert.equal(s.tabs[obsolete],undefined);
  assert.equal(s.tabs[s.tabs[ids[5]].parentTabId].title,'Video');
  assert.equal(s.workspaces.length,0);
  await present('.ai-review-button');
  await capture('rebuild-result');
  await click('.combined-toast button');
  await until(async ()=>(await state()).tabs[obsolete],'undo');
  s = await state();
  assert.equal(s.tabs[ids[5]].parentTabId,ids[0]);
  assert.equal(s.tabs[ids[68]].reviewReason,undefined);
  console.log('PASS 72 tabs, menu, standalone, protected paths, reuse, pending, undo');
  await open(true);
  await present('.ai-rebuild-details');
  const closed = await panel.run(()=>Array.from(document.querySelectorAll('[data-close-tab]:checked'),el=>Number(el.dataset.closeTab)));
  assert.equal(closed.length,1);
  await apply();
  s = await state();
  assert.deepEqual(ids.filter(id=>!s.tabs[id]),closed);
  await capture('combined-result');
  await click('[data-tree-motion="tab:' + ids[68] + '"] .ai-review-button');
  await present('.tab-popover[aria-label="归类"]');
  await capture('rebuild-manual');
  const groupButton = await panel.run(()=>Array.from(document.querySelector('.tab-popover').children).findIndex(b=>b.textContent==='TwigDesk')+1);
  await click('.tab-popover button:nth-child(' + groupButton + ')');
  await until(async () => (await state()).tabs[ids[68]].parentTabId===old,'manual assignment');
  assert.equal((await state()).tabs[ids[68]].reviewReason,undefined);
  await ok('UNDO');
  await worker.run(()=>{globalThis.second=true;});
  const preview = () => ok('PREVIEW_COMBINED',{...target,requestId:crypto.randomUUID(),rebuild:'organize'});
  const plan = await preview();
  assert.ok(plan.sections.find(s=>s.title==='TwigDesk').tabIds.includes(ids[68]));
  console.log('PASS one checked duplicate removed, manual placement, next analysis rechecks pending');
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
  const rejected = await send('APPLY_COMBINED',{...target,planId:plan.planId,tabIds:[],sections:plan.sections,skipSafetySnapshot:true});
  assert.equal(rejected.ok,false);
  assert.match(rejected.error,/安全快照/);
  await worker.run(()=>{globalThis.fail=true;});
  const failed = await send('PREVIEW_COMBINED',{...target,requestId:crypto.randomUUID(),rebuild:'organize'});
  assert.equal(failed.ok,false);
  assert.equal((await state()).tabs[ids[68]].reviewReason,'resource');
  console.log('PASS mandatory backup and model failure prevent changes');

  await worker.run(()=>{globalThis.fail=false;});
  const source = (await ok('CREATE_WORKSPACE',{name:'Source'})).workspace.id;
  const dest = (await ok('CREATE_WORKSPACE',{name:'Target'})).workspace.id;
  const add = async (workspaceId,name) => {
    const {tabId} = await ok('CREATE_WORKSPACE_TAB',{workspaceId});
    await options.run((id,url)=>chrome.tabs.update(id,{url}), tabId,'http://site.test:'+server.address().port+'/'+name);
    await until(async ()=>(await state()).tabs[tabId]?.title===name,name);
    return tabId;
  };
  const a = await add(source,'TwigDeskA'), b = await add(source,'ONESB');
  const c = await add(source,'TwigDeskC'), d = await add(source,'Unknown');
  const x = await add(dest,'Existing'), y = await add(dest,'ExistingChild');
  await ok('MOVE_TAB',{tabId:y,targetParentTabId:x,targetWorkspaceId:dest});
  await ok('MOVE_TAB',{tabId:b,targetParentTabId:a,targetWorkspaceId:source});
  await ok('ADD_DIVIDER',{workspaceId:source,label:'Old source'});
  await settings({aiOrganizeVirtualFolder:false});
  const analyze = moving => ok('PREVIEW_COMBINED',{workspaceId:source,requestId:crypto.randomUUID(),rebuild:'organize',moveToWorkspaces:moving});
  const applyPlan = plan => ok('APPLY_COMBINED',{workspaceId:source,planId:plan.planId,sections:plan.sections,tabIds:[]});
  const flat = await analyze(false);
  const project = flat.sections.find(g=>g.title==='TwigDesk');
  project.title = 'Edited';
  project.parents = {[c]:a};
  const first = await applyPlan(flat);
  s = await state();
  assert.equal(s.tabs[b].parentTabId,null);
  assert.equal(s.tabs[c].parentTabId,a);
  const lines = s.workspaces.find(w=>w.id===source).dividers;
  assert.deepEqual(lines.map(l=>l.label),['Edited','待确认']);
  await ok('MOVE_TAB',{tabId:d,targetParentTabId:null,targetWorkspaceId:source,reviewPlacement:{dividerId:lines[0].id}});
  assert.deepEqual((await state()).workspaces.find(w=>w.id===source).dividers.map(l=>l.label),['Edited']);
  await ok('UNDO');
  await ok('UNDO',{expectedAction:first.actionId});
  assert.equal((await state()).tabs[b].parentTabId,a);
  console.log('PASS editable names and nested links, divider placement, final pending heading removed, undo');
  await settings({aiOrganizeVirtualFolder:true,organizeMoveToWorkspaces:true});
  const cross = await analyze(true);
  const toDest = cross.sections.find(g=>g.title==='TwigDesk');
  toDest.destination = dest;
  toDest.title = 'Target';
  const applied = await applyPlan(cross);
  s = await state();
  assert.equal(s.tabs[y].parentTabId,x);
  assert.equal(s.tabs[a].workspaceId,dest);
  assert.equal(s.tabs[c].workspaceId,dest);
  assert.ok(s.tabs[s.tabs[c].parentTabId].virtual);
  assert.equal(s.tabs[d].workspaceId,source);
  assert.equal(s.tabs[d].reviewReason,'uncertain');
  assert.equal(s.workspaces.find(w=>w.id===s.tabs[b].workspaceId).name,'ONES');
  await ok('UNDO',{expectedAction:applied.actionId});
  s = await state();
  assert.equal(s.tabs[b].parentTabId,a);
  assert.equal(s.tabs[a].workspaceId,source);
  assert.equal(s.tabs[y].parentTabId,x);
  console.log('PASS cross-workspace rebuild preserves target tree, pending remains local, undo');
} catch (err) {
  if (panel) console.error(await panel.run(()=>document.body.innerText.slice(-600)).catch(()=>null));
  await capture('rebuild-failure');
  throw err;
} finally {
  await browser?.close();
  server.close();
  await rm(profile,{recursive:true,force:true});
}
