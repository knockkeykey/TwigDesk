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

const { rebuildScope, rebuildSections, rebuildLayout, describeRebuild } = await load('src/shared/rebuildTree.ts');

function rebuildFixture() {
  const tabs = [
    {tabId:-10,virtual:true,title:'Project',manualTag:{label:'Important'}},
    {tabId:-11,virtual:true,title:'Obsolete'},
    {tabId:-12,virtual:true,title:'Personal',tagEmoji:'star'},
    {tabId:-13,virtual:true,title:'Recovery'},
    {tabId:1,parentTabId:-10,manualTag:{label:'Keep'},tagEmoji:'book'},
    {tabId:2,parentTabId:-11}, {tabId:3,parentTabId:1},
    {tabId:4,parentTabId:5,url:'https://hidden.test/secret'}, {tabId:5,parentTabId:-13},
    {tabId:6,parentTabId:5}, {tabId:7,url:'chrome://newtab/'}, {tabId:8,url:'https://assets.test/image.gif'},
    {tabId:9}, {tabId:10},
  ].map((t,order)=>({title:'Tab',url:'https://site.test/'+order,parentTabId:null,order,...t}));
  const state = { tabs:Object.fromEntries(tabs.map(t=>[t.tabId,t])), settings:{aiExcludedSites:'hidden.test',aiOrganizeVirtualFolder:true},
    workspaces:[],ungroupedRecoveryTabs:[{tabId:22,parentTabId:-13}] };
  const scope = rebuildScope(state,tabs,{rootOrder:[],dividers:[{id:'divider',label:'Old'}]},'organize',t=>t.tabId!==10);
  return {state,tabs,scope};
}

test('rebuild keeps private paths, recovery references, custom metadata and review reasons without duplicating pages', () => {
  const {state,tabs,scope} = rebuildFixture();
  assert.deepEqual(scope.frozen,[-13,4,5,10]);
  scope.reasons[9]='insufficient';
  const sections = rebuildSections(scope,tabs,[
    {title:'Project',tabIds:[1,2],parents:{2:1}}, {title:'project',tabIds:[6]}, {title:'Solo',tabIds:[3]},
    {title:'其他页面',tabIds:[9]},
  ]);
  assert.deepEqual(sections.map(s=>s.tabIds),[[1,2,6],[3],[7,8,9]]);
  const preview = describeRebuild(scope,tabs,sections,false);
  assert.deepEqual(preview.removed.map(t=>t.tabId),[-11]);
  assert.deepEqual(preview.preserved.map(t=>t.tabId),[-12]);
  const layout = rebuildLayout(state,scope,tabs,sections,()=> 'new',()=>assert.fail('should reuse Project'));
  const t = state.tabs;
  assert.equal(t[-10].manualTag.label,'Important');
  assert.equal(t[-12].tagEmoji,'star');
  assert.equal(t[1].tagEmoji,'book');
  assert.equal(t[1].manualTag.label,'Keep');
  assert.equal(t[2].parentTabId,1);
  assert.equal(t[3].parentTabId,null);
  assert.equal(t[4].parentTabId,5);
  assert.equal(t[5].parentTabId,-13);
  assert.equal(t[6].parentTabId,-10);
  assert.deepEqual([7,8,9].map(id=>t[id].reviewReason),['blank','resource','insufficient']);
  assert.deepEqual(layout.dividers.map(d=>d.label),['待确认']);
  assert.deepEqual(layout.rootOrder.slice(-3).map(r=>r.tabId),[7,8,9]);
  assert.equal(Object.values(t).filter(t=>!t.virtual).length,10);
});

test('rebuild keeps a recovery parent even when it has no live children, and honors divider-only mode', () => {
  const {state,tabs} = rebuildFixture();
  state.settings.aiOrganizeVirtualFolder=false;
  state.ungroupedRecoveryTabs[0].parentTabId=-11;
  state.tabs[2].parentTabId=null;
  const scope = rebuildScope(state,tabs,{rootOrder:[],dividers:[]},'combined',()=>true);
  assert.ok(scope.frozen.includes(-11));
  const sections = rebuildSections(scope,tabs,[{title:'Project',tabIds:[1,2,3],wrapVirtual:true}]);
  const result = rebuildLayout(state,scope,tabs,sections,()=> 'new',()=>assert.fail('folders disabled'));
  assert.ok(state.tabs[-11]);
  assert.deepEqual(result.dividers.map(d=>d.label),['Project','待确认']);
  assert.equal(state.tabs[1].parentTabId,null);
  assert.equal(state.tabs[3].parentTabId,null);
});
