import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import { build } from 'esbuild';

async function load(entry) {
  const result = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false, platform: 'node' });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const { retainedSections, groupedPages, planBatches, mergeSections } = await load('src/shared/combinedPlan.ts');
const { previewCombined, clearCombinedPlans } = await load('src/background/combinedPreview.ts');

test('closing a proposed parent or hiding the entire group leaves the editable draft intact', () => {
  const draft = [{ title:'手动改名', tabIds:[1,2], parents:{2:1},wrapVirtual:true }];
  const copy = structuredClone(draft);
  assert.deepEqual(retainedSections(draft,new Set([1]))[0],{ title:'手动改名',tabIds:[2],parents:{},wrapVirtual:false });
  assert.equal(retainedSections(draft,new Set([1,2]))[0].tabIds.length,0);
  assert.deepEqual(retainedSections(draft,new Set()),copy);
  assert.deepEqual(draft,copy);
  const tabs = [{tabId:1,parentTabId:null},{tabId:3,parentTabId:1},{tabId:4,parentTabId:3},{tabId:5,parentTabId:1}];
  assert.deepEqual([...groupedPages(tabs,draft,new Set([5]))],[1,2,3,4]);
});

test('batch bounds account for long titles, merge compatible labels but preserve different destinations', () => {
  assert.equal(planBatches(['a'.repeat(400),'b'.repeat(400)],700).length,2);
  const groups = mergeSections([{title:'AI 工具',tabIds:[1]},{title:'ai工具',tabIds:[2]},
    {title:'AI 工具',tabIds:[3],destination:'project'}]);
  assert.deepEqual(groups.map(g => g.tabIds),[[1,2],[3]]);
});

function area() {
  const db = {};
  return {
    get: async keys => Object.fromEntries([keys].flat().filter(k => k in db).map(k => [k,db[k]])),
    getKeys: async () => Object.keys(db),
    set: async obj => Object.assign(db,structuredClone(obj)),
    remove: async keys => [keys].flat().forEach(k => delete db[k]),
  };
}

test('300 tabs need batch consent, send aliases only, merge in order and respect cache expiry and site exclusions', async t => {
  const now = Date.now();
  const tabs = Array.from({length:301},(_,i) => ({
    tabId:5000+i,title:'Page' + i,url:'https://' + (i === 300 ? 'excluded' : 'work') + '.test/' + i + '?token=private',
    order:i,workspaceId:'w',parentTabId:null,windowId:1,discarded:true,
  }));
  const state = {
    settings:{organizeUseAi:true,cleanupUseAi:true,aiProvider:'deepseek',deepseekApiKey:'mock-only',aiReading:'standard',
      aiReadPageHeading:false,aiExcludedSites:'excluded.test',tagRules:[],smartGroupRules:[]},
    tabs:Object.fromEntries(tabs.map(tab => [tab.tabId,tab])),
    workspaces:[{id:'w',windowId:1,chromeGroupId:2,dividers:[],rootOrder:[],name:'Group',todos:[]}],
  };
  const calls = [];
  globalThis.chrome = {storage:{session:area(),local:area()},runtime:{sendMessage: async () => {}},
    tabs:{query:async () => tabs.map(t => ({...t,id:t.tabId,groupId:2}))}};
  t.after(() => { delete globalThis.chrome; });
  if (!globalThis.crypto) globalThis.crypto = webcrypto;
  t.mock.method(globalThis,'fetch',async (_,init) => {
    const input = JSON.parse(JSON.parse(init.body).messages[1].content);
    calls.push(input);
    return Response.json({choices:[{message:{content:JSON.stringify({
      sections:[{title:'项目资料',tabIds:[...input.tabs.map(t => t.tabId),999999]}],
      suggestions:[{tabId:input.tabs[0].tabId,action:'close',reason:'已完成搜索'}],
    })}}]});
  });
  const preview = args => previewCombined(state,{type:'PREVIEW_COMBINED',requestId:'req',workspaceId:'w',...args},{step(){},warn(){}});
  assert.equal((await preview({})).needsConsent,'standard');
  const {batchCount} = await preview({consent:'standard'});
  assert.equal(batchCount,3);
  assert.equal(calls.length,0);
  const plan = await preview({batchCount});
  assert.equal(plan.sections.length,1);
  assert.deepEqual(plan.sections[0].tabIds,tabs.slice(0,300).map(t => t.tabId));
  assert.equal(plan.suggestions.length,3);
  assert.equal(calls.length,3);
  assert.doesNotMatch(JSON.stringify(calls),/excluded\.test|private|mock-only|Page300/);
  assert.equal(calls[1].topics[0],'项目资料');
  assert.ok((await preview({})).cachedAt);
  t.mock.method(Date,'now',() => now + 301000);
  assert.equal((await preview({})).batchCount,3);
  await clearCombinedPlans();
  assert.equal((await chrome.storage.session.getKeys()).filter(k => k.startsWith('combinedPreview:')).length,0);
});
