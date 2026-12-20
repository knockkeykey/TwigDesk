import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import gateway, { Report, validReport, issueStatus } from '../feedback-worker/index.mjs';

const { outputFiles } = await build({
  stdin: { contents: "export * from './src/shared/diagnostics'; export * from './src/options/feedback'; export * from './src/background/operationLog';",
    resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, platform: 'node', format: 'esm'
});
const { failureCode, locationOf, tabPlacementDetail, summary, diagnosticText, diagnosticExport, contextRows } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const data = {kind:'问题反馈', text:'synthetic test', images:[], contact:'test@example.com', environment:'', logs:''};
const endpoint = 'https://example.test/submit';

test('logs contain structural references and numeric stack frames only', () => {
  const n = {workspaceId:'private', order:2, parentTabId:null, title:'title', url:'internal'};
  assert.match(locationOf({tabs:{23456:n}},23456),/^T\d+ · W\d+ · 父级 — · 位置 2$/);
  const e = new TypeError('SECRET');
  e.stack = 'SECRET at chrome-extension://' + 'a'.repeat(32) + '/assets/test.js:45:6\nhttps://private/secret';
  assert.equal(failureCode(e),'TypeError ← 45:6');
  assert.equal(failureCode('private API KEY'), '操作未完成');
  const rows = Array.from({length:100}, (_, time) => ({action:'保存',failed:false,detail:'行'+time,time}));
  const preview = summary(rows.reverse()).split('\n');
  assert.equal(preview.length, 80);
  assert.match(preview[0], /行20$/);
  assert.match(preview[79], /行99$/);
});

test('placement logs distinguish the chosen parent from a candidate without exposing browser data', () => {
  const tab = { id: 876541, windowId: 876542, groupId: 876543, active: true,
    url: 'https://secret.test/', pendingUrl: 'https://secret.test/key', title: 'private title' };
  const node = { ...tab, workspaceId: 'private workspace', parentTabId: 876544, order: 1 };
  const state = { tabs: { [tab.id]: node } };
  const info = { event: '地址补齐', wake: false, previousActiveId: node.parentTabId, usedPrevious: true };
  const detail = tabPlacementDetail(state, tab, info);
  assert.match(detail, /父级 (T\d+) .*地址补齐 · 前台 · 采用上一页 · 上一页 \1 · 原生组 G\d+/);
  node.parentTabId = null;
  const blocked = tabPlacementDetail(state, { ...tab, openerTabId: 876545 }, { ...info, usedPrevious: false });
  assert.match(blocked, /父级 — .*浏览器来源 T\d+ · 上一页 T\d+/);
  const navigation = tabPlacementDetail(state, tab, { ...info, event: '导航', sourceTabId: 876546, usedPrevious: false });
  assert.match(navigation, /导航来源 T\d+/);
  assert.doesNotMatch(detail + blocked + navigation, /87654|private|secret|https?:/);
});

test('rejects malformed submissions and oversized attachments before storage', () => {
  assert.ok(validReport(data));
  for (const field of [{kind:'unknown'},{text:' '},{text:'x'.repeat(3001)},{contact:42},
    {logs:'x'.repeat(24001)},{images:['data:image/svg+xml;base64,AAA']},{images:Array(4).fill('')}]){
    assert.equal(validReport({...data,...field}),false);
  }
});

test('feedback statuses never expose issue text or private notes', () => {
  assert.equal(issueStatus({state:'open',labels:[]}), '已收到');
  assert.equal(issueStatus({state:'open',labels:[{name:'处理中'}]}),'处理中');
  assert.equal(issueStatus({state:'closed',state_reason:'completed'}),'已解决');
  assert.equal(issueStatus({state:'closed',state_reason:'not_planned'}),'已关闭');
});

test('gateway rejects guessing by issue number and enforces rate limits',async()=>{
  const env = {GH_ISSUES_TOKEN:'mock',READS:{limit:async()=>({success:true})},SUBMISSIONS:{limit:async()=>({success:false})}};
  const request = path => new Request('https://example.test/'+path,{method:'POST',headers:{'X-Feedback-Key':'1'}});
  assert.equal((await gateway.fetch(request('status'),env)).status,400);
  assert.equal((await gateway.fetch(request('submit'),env)).status,429);
  assert.equal((await gateway.fetch(request('issues/1'),env)).status,404);
});

test('private repository required, retry returns existing ticket and only its status',async t=>{
  const storage = new Map();
  storage.put = storage.set;
  const report = new Report({storage,blockConcurrencyWhile: fn => fn()}, {GH_ISSUES_TOKEN:'mock'});
  const request = () => new Request(endpoint,{method:'POST',body:JSON.stringify(data)});
  let hidden = false, posts = 0;
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    if (!url.includes('/issues')) return Response.json({private:hidden});
    if (init.method === 'POST') {
      posts++;
      assert.match(JSON.parse(init.body).body,/test@example\.com/);
    }
    return Response.json({number:33,labels:[],state:'open',body:'SECRET'});
  });
  assert.equal((await report.fetch(request())).status,503);
  assert.equal(posts,0);
  hidden = true;
  for(let i=0;i<2;i++) assert.deepEqual(await (await report.fetch(request())).json(),{number:33,status:'已收到'});
  assert.equal(posts,1);
});

test('screenshot capability expires even if the cleanup alarm runs late',async()=>{
  const storage = new Map([['photos',{key:'test',expires:Date.now()-1}],['photo0',new Uint8Array([1])]]);
  const report = new Report({storage},{});
  const response = await report.fetch(new Request('https://example.test/image/opaque/test/0'));
  assert.equal(response.status,404);
});

test('distinguishes common failure reasons without echoing URLs, keys or object contents', () => {
  for (const [message, code] of [
    ['工作区已不存在', '对象不存在'],
    ['浏览器未能移动工作区', '浏览器移动失败'],
    ['快照保存失败：QUOTA_BYTES', '存储空间不足'],
    ['快照记录无法读取', '快照不可用'],
    ['Could not establish connection. Receiving end does not exist.', '后台未连接'],
    ['Extension context invalidated', '扩展上下文失效'],
    ['Tabs cannot be edited right now', '浏览器标签暂不可编辑'],
    ['DeepSeek 接口返回 500', 'AI 接口异常'],
  ]) assert.equal(failureCode(new Error(message + ' https://secret.example/?key=PRIVATE')), code);
  assert.equal(failureCode({toString(){throw new Error('must not stringify');}}),'操作未完成');
});

test('copying an older failure includes neighboring successes and respects the gateway limit', () => {
  const rows = Array.from({length:200}, (_, i) => ({ time:200-i, action:'操作'+i, failed:i===120,
    detail:'详情'.repeat(100), source:'侧栏', trace:1, run:i<100?'abcd1234':'def45678',
    phase:'执行', version:'1.0.5', reason:i===120?'对象不存在':undefined, durationMs:2000, queueMs:1500 }));
  assert.equal(contextRows(rows,120).length,80);
  assert.equal(contextRows(rows,199).at(-1), rows[199]);
  const logs = diagnosticText(rows,false,'TwigDesk 1.0.5',120);
  assert.ok(validReport({...data, logs}));
  assert.match(logs,/已停用记录/);
  assert.match(logs,/失败 1/);
  assert.match(logs,/耗时 ≥1.5s 80/);
  assert.match(logs,/def45678#1/);
  assert.match(logs,/含排队 1500ms/);
  assert.ok(logs.indexOf('正常 操作121') < logs.indexOf('失败 操作120'));
  assert.match(logs,/正常 操作119/);
  assert.doesNotMatch(logs,/abcd1234/);
  assert.match(diagnosticText(rows,true,'env'),/对象不存在/);
  assert.equal(diagnosticText([],true,'env'),'');
});

test('export explicitly marks filters, separates runs and retains legacy rows in insertion order', () => {
  const legacy = {time:10,action:'旧记录',detail:'',failed:false};
  const first = {time:11,action:'移动',detail:'',failed:true,trace:1,run:'aa',reason:'对象不存在'};
  const last = {...first,failed:false,warning:true,run:'bb',reason:'部分完成'};
  const rows = [last,first,legacy];
  const report = diagnosticExport(rows,true,'environment',true);
  assert.deepEqual(report.rows,[legacy,first,last]);
  assert.equal(rows[0],last);
  assert.equal(report.filtered,true);
  assert.equal(report.overview.failures,1);
  assert.equal(report.overview.warnings,1);
  assert.match(report.overview.latestFailureOrWarning,/aa#1/);
  assert.doesNotMatch(diagnosticText(rows,true,'env'),/undefined|null/);
});

test('an unmatched request is inconclusive and a reused request number in another run cannot complete it', () => {
  const start = {time:1, action:'关闭标签页', detail:'', failed:false, trace:5, run:'aa', phase:'收到'};
  const end = {...start,time:2,phase:'安全快照',failed:true,reason:'存储空间不足',durationMs:30};
  assert.match(diagnosticText([end,start],true,'env'),/在快照阶段被拦截/);
  assert.doesNotMatch(diagnosticText([end,start],true,'env'),/未见结果/);
  assert.match(diagnosticText([{...end,run:'bb'},start],true,'env'),/1 个请求未见结果/);
});

test('automatic feedback retains a save failure and restart evidence even after hundreds of events', () => {
  const rows = Array.from({ length: 600 }, (_, i) => ({ time: 1000000-i, action: '普通操作'+i, detail: '', failed: false, run: 'new' }));
  Object.assign(rows[450], { action: '保存工作区', phase: '保存', failed: true, trace: 7, run: 'old', reason: '存储写入中断' });
  Object.assign(rows[480], { action: '重新保存', phase: '收到', run: 'old', trace: 7 });
  Object.assign(rows[445], { action: '浏览器启动' });
  Object.assign(rows[444], { action: '分组匹配', detail: 'W1 · 网址匹配 18/26', warning: true });
  Object.assign(rows[443], { action: '同步并恢复布局', detail: '分组歧义 2', warning: true, firstTime: 999000, count: 184 });
  Object.assign(rows[320], { action: '启动恢复检查', detail: '第 2 次' });
  Object.assign(rows[125], { action: '同步并恢复布局', detail: '分组歧义 0', run: 'next' });
  const logs = diagnosticText(rows,true,'env');
  assert.ok(validReport({...data,logs}));
  for (const phrase of ['普通操作0','普通操作449','普通操作451','存储写入中断','old#7','重新保存','浏览器启动',
    '网址匹配 18/26','分组歧义 2','184 次','首次','分组歧义 0','启动恢复检查']) assert.ok((logs+'\n').includes(phrase), phrase);
  assert.equal(contextRows(rows).length,80);
  assert.equal(new Set(contextRows(rows)).size,80);
  assert.ok(logs.indexOf('保存工作区') < logs.lastIndexOf('分组歧义 0'));
});

test('feedback keeps a failed AI request and its stages across unrelated events and worker restarts', () => {
  const rows = Array.from({length: 250}, (_, i) => ({time: 1000-i, action:'普通操作', detail:'', failed:false}));
  const ai = { action:'AI 清扫预览', run:'old', trace:5 };
  Object.assign(rows[20], { action:'关闭标签', failed:true });
  Object.assign(rows[101], ai, { phase:'模型请求', reason:'HTTP 429 · 请求限流', failed:true, durationMs:1200 });
  Object.assign(rows[158], ai, { phase:'读取页面', detail:'待分析 3' });
  Object.assign(rows[160], ai, { run:'new', phase:'读取页面', detail:'另一批' });
  Object.assign(rows[200], ai, { phase:'收到' });
  const logs = diagnosticText(rows,true,'env');
  assert.match(logs,/old#5 · 收到[\s\S]+待分析 3[\s\S]+请求限流/);
  assert.doesNotMatch(logs,/另一批/);
  assert.ok(validReport({...data,logs}));
});

test('storage failures are classified without storing error payloads', () => {
  for (const [message, code] of [
    ['IO error: private/file', '存储读写错误'],
    ['Browser is shutting down.', '浏览器正在退出'],
    ['An unexpected error occurred.', '浏览器未提供错误详情'],
    ['Converting circular structure to JSON', '数据序列化失败'],
  ]) assert.equal(failureCode(new Error(message + ' https://private.invalid/?token=secret')),code);
});
