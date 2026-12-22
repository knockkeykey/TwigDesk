import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/shared/aiPlan.ts'], bundle: true, format: 'esm', write: false, platform: 'node',
});
const { allowedPage, parseSections, parseCleanup, aiRoots, applyWorkspacePlan, planWorkspaceLayout, destinations } =
  await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));

const dividersBundle = await build({
  entryPoints: ['src/shared/ungroupedDividers.ts'], bundle: true, format: 'esm', write: false, platform: 'node',
});
const { ungroupedLayout, saveUngroupedLayout, removeMovedRoots, editUngroupedDividers } =
  await import('data:text/javascript;base64,' + Buffer.from(dividersBundle.outputFiles[0].text).toString('base64'));

const tab = (tabId, extra) => ({ tabId, order: tabId, windowId: 1, workspaceId: 'work', parentTabId: null,
  url: 'https://site.test/' + tabId, ...extra });
const settings = { aiExcludedSites: 'hidden.test, *.skip.test' };

test('excluded domains include subdomains but not similar names or unrelated destinations', () => {
  for (const url of ['https://hidden.test/', 'https://A.Hidden.test./', 'https://skip.test', 'file:///tmp/sample',
    'chrome://settings', 'https://username:secret@demo.test']) assert.equal(allowedPage(url, settings), false, url);
  assert.equal(allowedPage('https://not-hidden.test', settings), true);
  assert.deepEqual(destinations({ workspaces: [{ windowId: 2 }, { windowId: 1 }, { windowId: 1, recoveryTabs: [tab(5)] }] }, 1),
    [{ windowId: 1 }]);
});

test('manual subtrees stay in the request and can become movable roots', () => {
  const nodes = [tab(1), tab(2,{ parentTabId: 1, url: 'https://hidden.test' }), tab(3),
    tab(4, { parentTabId: 3 }), tab(5), tab(6,{ parentTabId: 5 })];
  const state = { tabs: Object.fromEntries(nodes.map(n => [n.tabId,n])), settings };
  assert.deepEqual(aiRoots(state, nodes).map(s => [s.node.tabId, ...s.descendants.map(n => n.tabId)]), [[3,4],[5,6]]);
});

test('unknown ids, duplicate assignments, invalid actions and parent cycles are discarded', () => {
  const sections = parseSections({ sections: [
    { title: 'bad', destination: 'missing', tabIds: [1] },
    { title: '其他', tabIds: [3] },
    { title: 'ok', tabIds: [1,1,2,99], parents: { 1: 2, 2: 1 } },
    { title: 'also', tabIds: [2] },
  ] }, [1,2,3], [], true);
  assert.equal(sections.length, 1);
  assert.deepEqual(sections[0].tabIds, [1,2]);
  assert.deepEqual(sections[0].parents, {});
  const suggestion = { tabId: 1, action: 'close', reason: 'finished search' };
  assert.deepEqual(parseCleanup({ suggestions: [null, { ...suggestion, action: 'delete' },
    { ...suggestion, action: 'archive' }, { ...suggestion, action: 'later' }, suggestion, suggestion, { ...suggestion, tabId: 3 }] }, [1]), [suggestion]);
});

test('AI reasons distinguish suspected duplicates and hide request-local tab references', () => {
  const reasons = [
    'SSO 登录检查中转页，已完成跳转', '与标签17重复的 SSO 登录检查中转页',
    '与标签页 #１７ 内容相同', '重复页面 · 保留最近访问', '疑似重复 · 登录中转页',
    'Duplicate of tabId: 17', '与第 17 个标签页相似', '登录中转页，未完成跳转',
    '已完成搜索', '已闲置 17 天', '已跳转至 tabId=17', '见标签页【17】',
  ];
  const suggestions = reasons.map((reason, i) => ({ tabId: i + 1, action: 'close', reason }));
  assert.deepEqual(parseCleanup({ suggestions }, suggestions.map(s => s.tabId)).map(s => s.reason), [
    '登录中转页 · 已完成跳转', '疑似重复 · 登录中转页',
    '疑似重复', '疑似重复', '疑似重复 · 登录中转页',
    '疑似重复', '疑似重复', '登录中转页，未完成跳转',
    '已完成搜索', '已闲置 17 天',
  ]);
});

test('preview and execution retain manual dividers, unselected slots and existing child relationships', () => {
  const tabs = [tab(1),tab(2),tab(3),tab(4),tab(5),tab(6,{ parentTabId: 4 })];
  const row = tabId => ({ kind: 'tab', tabId });
  const divider = { kind: 'divider', id: 'line' };
  const ws = { dividers: [{ id: 'line', label: 'My section' }], rootOrder: [row(1),divider,row(2),row(3),row(4),row(5)] };
  const plan = [{ title: 'Task', tabIds: [4,5,2,1], parents: { 2: 1, 5: 4 } }];
  let id = 0;
  const preview = planWorkspaceLayout(ws, tabs, plan, () => 'preview');
  assert.deepEqual(preview.groups.map(g => g.tabIds), [[1],[2],[4,5]]);
  assert.equal(preview.groups[1].anchor, 'My section');
  assert.equal(tabs[4].parentTabId, null);
  applyWorkspacePlan(ws, tabs, preview.groups, () => String(++id));
  assert.deepEqual(ws.rootOrder, [{ kind:'divider',id:'1' },row(1),divider,row(2),row(3),{ kind:'divider',id:'2' },row(4)]);
  assert.equal(tabs[1].parentTabId, null);
  assert.equal(tabs[4].parentTabId, 4);
  assert.equal(tabs[5].parentTabId, 4);
});

test('loose sections can be replaced, renamed, protected and then moved without losing manual dividers', async () => {
  const tabs = [1,2,3,4,5].map(id => tab(id, { workspaceId: null }));
  const state = { tabs: Object.fromEntries(tabs.map(t => [t.tabId,t])), settings };
  const [a,b,c,_formerlyPinned,d] = tabs;
  _formerlyPinned.order = 4.5;
  let id = 0;
  const apply = sections => {
    const layout = ungroupedLayout(tabs);
    applyWorkspacePlan(layout, tabs, sections, () => String(++id));
    saveUngroupedLayout(tabs, layout);
    return ungroupedLayout(tabs);
  };
  const first = apply([{ title: 'Topic', tabIds: [2,1] }, { title: 'Read', tabIds: [3,5] }]);
  assert.deepEqual(first.dividers.map(d => d.label), ['Topic','Read','Read']);
  assert.deepEqual(aiRoots(state,tabs).map(r => r.node.tabId), [2,1,3,4,5]);
  await editUngroupedDividers(state, { type: 'UPDATE_DIVIDER', windowId: 1, workspaceId: null,
    dividerId: first.dividers[1].id, label: 'Manual' });
  assert.deepEqual(aiRoots(state,tabs,ungroupedLayout(tabs)).map(r => r.node.tabId), [2,1,3,4,5]);
  const second = apply([{ title: 'Updated', tabIds: [3,1,2,5], parents: { 2: 1, 3: 1, 5: 1 } }]);
  assert.deepEqual(second.dividers.map(d => d.label), ['Updated','Manual','Updated']);
  assert.equal(_formerlyPinned.order, 4.5);
  assert.equal(b.parentTabId, a.tabId);
  assert.equal(b.ungroupedDividers, undefined);
  assert.equal(c.parentTabId, null);
  assert.equal(d.parentTabId, null);
  removeMovedRoots(tabs, new Set([d.tabId]));
  assert.deepEqual(ungroupedLayout(tabs.slice(0,-1)).dividers.map(d => d.label), ['Updated','Manual']);
  assert.equal(d.ungroupedDividers, undefined);
});
