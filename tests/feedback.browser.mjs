import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { launchExtension, until } from './helpers/chromeExtension.mjs';

// Default run stays offline. --live creates and closes a synthetic private Issue.
const live = process.argv.includes('--live');
const failover = process.argv.includes('--failover');
const networkArgs = process.argv.includes('--direct') ? ['--no-proxy-server'] : [];
// Simulate loss of Netlify's success receipt, optionally taking Pages offline as well.
const skipPages = process.argv.includes('--pages-down');
if (skipPages && !failover) throw new Error('--pages-down requires --failover');
const profile = await mkdtemp(join(tmpdir(), 'tabspace-feedback-'));
const browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile, networkArgs);
try {
  const panel = await browser.page('sidepanel.html');
  await until(() => panel.run(() => !!document.querySelector('.sp-feedback')), 'feedback shortcut');
  await panel.run(() => chrome.runtime.sendMessage({type:'CREATE_WORKSPACE',name:'synthetic-SENSITIVE-123'}));
  await panel.run(() => document.querySelector('.sp-feedback').click());
  const target = await until(async () => (await browser.targets()).find(t => t.url.endsWith('options.html#feedback')), 'feedback page');
  const page = await browser.attach(target.targetId);
  const wait = (s, timeout) => until(() => page.run(sel => !!document.querySelector(sel), s), s, timeout);
  const click = s => page.run(sel => document.querySelector(sel).click(), s);
  await wait('.fb-field textarea');
  const checkbox = 'form.fb-card input[type=checkbox]';
  await wait(checkbox + ':checked');
  await wait('.fb-card pre');
  assert.doesNotMatch(await page.run(() => document.querySelector('form.fb-card').textContent), /Cloudflare|截图仅凭链接/);
  await page.run(async () => {
    await chrome.runtime.sendMessage({type:'CREATE_WORKSPACE',name:'synthetic-SECOND'});
    const input = document.querySelector('textarea.fb-input');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, '[联调自测] Chrome 端到端反馈、附件和处理进度');
    input.dispatchEvent(new Event('input', {bubbles:true}));
    const upload = document.querySelector('.fb-upload input');
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle='#266cf3';
    ctx.fillRect(0,0,300,150);
    ctx.fillStyle='white';
    ctx.font='bold 28px sans-serif';
    ctx.fillText('TwigDesk TEST',30,80);
    const image = await new Promise(resolve => canvas.toBlob(resolve));
    const data = new DataTransfer();
    data.items.add(new File([image], 'SENSITIVE-123.png', {type:image.type}));
    upload.files = data.files;
    upload.dispatchEvent(new Event('change',{bubbles:true}));
  });
  await wait('.fb-images img');
  const dragFiles = async (selector, paths) => {
    const point = await page.run(sel => {
      const element = document.querySelector(sel);
      element.scrollIntoView({block:'center'});
      const {x,y,width,height} = element.getBoundingClientRect();
      return {x:x+width/2, y:y+height/2};
    }, selector);
    const files = paths.map(path => fileURLToPath(new URL('../' + path, import.meta.url)));
    const drag = type => page.cdp('Input.dispatchDragEvent', {
      type, ...point, data:{items:[], files, dragOperationsMask:1}
    });
    await drag('dragEnter');
    await drag('dragOver');
    await wait('form[data-dragging=true]');
    await drag('drop');
    await wait('form[data-dragging=false]');
  };
  await dragFiles('textarea.fb-input', ['public/icons/icon-48.png', 'public/icons/icon-128.png']);
  await wait('.fb-images img[alt="截图 3"]');
  await dragFiles('.fb-upload', ['public/icons/icon-16.png']);
  await wait('.fb-card [role=alert]');
  assert.match(await page.run(() => document.querySelector('.fb-card [role=alert]').textContent), /最多添加 3 张/);
  await click('[aria-label="移除截图 3"]');
  await click('[aria-label="移除截图 2"]');
  await dragFiles('.fb-upload', ['public/manifest.json']);
  await until(() => page.run(() => document.querySelector('.fb-card [role=alert]')?.textContent.includes('PNG')), 'unsupported file');
  await dragFiles('.fb-upload', ['public/icons/icon-16.png']);
  await wait('.fb-images img[alt="截图 2"]');
  const attachments = await page.run(() => [...document.querySelectorAll('.fb-images img')].map(img => img.src));
  assert.equal(attachments.length, 2);
  assert.ok(attachments.every(src => src.startsWith('data:image/jpeg;base64,')));
  console.log('Verified screenshot uploads, multi-file drops, invalid files and the 3-image limit');
  if (process.env.TABSPACE_FEEDBACK_SCREEN) {
    const { data } = await page.cdp('Page.captureScreenshot', { captureBeyondViewport:true });
    await writeFile(process.env.TABSPACE_FEEDBACK_SCREEN, Buffer.from(data, 'base64'));
  }
  if (!live) {
    const worker = await browser.attach(browser.worker.targetId);
    // Inject failures only in this isolated profile. Never post the fixture to the server.
    await worker.run(() => {
      const set = chrome.storage.local.set.bind(chrome.storage.local);
      chrome.storage.local.set = (data, ...args) => {
        if (globalThis.rejectKey && data[globalThis.rejectKey]) {
          return Promise.reject(new Error('QUOTA_BYTES https://SENSITIVE.invalid/?token=SECRET'));
        }
        return set(data, ...args);
      };
    });
    const send = (type, payload) => panel.run(msg => chrome.runtime.sendMessage(msg), {type,...payload});
    await send('PREVIEW_AI_CLEANUP', {workspaceId:null,windowId:1});
    await send('PREVIEW_AI_ORGANIZE_WORKSPACE', {workspaceId:null,windowId:1});
    await send('TABSPACE_AI_TITLES', { action: {kind:'batch'} });
    const created = await send('CREATE_WORKSPACE_TAB', {workspaceId:null});
    const tabId = created.tabId;
    assert.equal(created.ok, true);
    await worker.run(() => { globalThis.rejectKey = 'tabspace_snapshots_v1'; });
    // Force a new safety snapshot even when the previous one matches the layout.
    const blocked = await send('CLOSE_TAB', {tabId});
    assert.equal(blocked.snapshotBlocked,true);
    await worker.run(() => { globalThis.rejectKey = 'tabspace_state_v1'; });
    assert.equal((await send('RETRY_SAVE')).ok,false);
    await worker.run(() => { globalThis.rejectKey = ''; });
    assert.equal((await send('RETRY_SAVE')).ok,true);
    assert.ok((await send('GET_STATE')).state.tabs[tabId]);
    await page.run(() => {
      // Intercept copy and download in memory to avoid modifying the system clipboard.
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedText=text;}}});
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = blob => {window.downloadedLog = blob; return create(blob);};
      HTMLAnchorElement.prototype.click = () => {};
    });
    await click('.fb-nav button:last-child');
    await wait('.fb-log-row');
    const clickButton = label => page.run(label => [...document.querySelectorAll('button')].find(b => b.innerText.includes(label)).click(),label);
    for (const label of ['AI 标题', 'AI 整理', 'AI 清扫']) {
      await clickButton(label);
      await until(() => page.run(name => {
        const names = [...document.querySelectorAll('.fb-log-row strong')].map(b => b.innerText);
        return names.some(n => n.includes('失败')) && names.every(n => n.includes(name));
      }, label), label + ' filter');
      await clickButton(label);
    }
    console.log('Verified three AI diagnostic filters');
    await clickButton('导出 ');
    const report = await page.run(async()=> JSON.parse(await window.downloadedLog.text()));
    assert.equal(report.format,'tabspace-diagnostics');
    assert.equal(report.filtered,false);
    assert.ok(report.environment.includes('TwigDesk'));
    assert.doesNotMatch(JSON.stringify(report),/SENSITIVE|SECRET|synthetic|https?:|chrome-extension:/);
    assert.ok(report.rows.every(row=>Buffer.byteLength(JSON.stringify(row)) <= 500));
    for (const [action,phase,reason] of [['关闭标签页','安全快照','存储空间不足'],['重新保存','保存','保存失败']]) {
      const row = report.rows.find(r => r.failed && r.action===action && r.phase===phase);
      assert.ok(row, JSON.stringify(report.overview));
      assert.equal(row.source,'侧栏');
      assert.equal(row.reason,reason);
      assert.ok(row.durationMs>=row.queueMs && row.version);
      assert.ok(report.rows.some(r=>r.phase==='收到' && r.run===row.run && r.trace===row.trace && r.action===action));
    }
    const error = report.rows.find(r=>r.action==='保存工作区' && r.failed && r.trace);
    assert.equal(error.reason, '存储空间不足');
    assert.equal(error.phase, '保存');
    assert.match(error.detail, /^S\d+ · 手动重试 · 本地写入/);
    const recovered = report.rows.find(r=>r.action==='保存已恢复');
    assert.ok(recovered && !recovered.failed);
    assert.ok(recovered.detail.includes('上次失败 S'));
    console.log('Verified safety snapshot, failed save, recovery and correlated diagnostics');

    // Drive the real diagnostics transaction in this disposable profile.
    // Avoid adding test-only runtime messages to the shipped worker.
    const fixture = await build({ stdin: { contents: `
      import { diagnostics, logEvent } from './src/shared/diagnostics';
      import { logGroupMatch } from './src/background/operationLog';
      globalThis.exerciseDiagnostics = async () => {
        const a = {id:'SENSITIVE-A'}, b = {id:'SENSITIVE-B'};
        const url = i => ({url: 'https://SENSITIVE.invalid/' + i});
        const saved = new Map([[a.id, [url(0), url(1), url(2)]], [b.id, [url(0), url(3)]]]);
        const live = [url(0),url(1),url(4)];
        for (let i = 0; i < 184; i++) {
          logGroupMatch(98765432, live, [a,b], saved);
          if (i === 80) logEvent('浏览器启动');
          logEvent('同步并恢复布局', '分组歧义 2', false, {warning:true});
        }
        logGroupMatch(98765432, live, [a,b], saved, a);
        logEvent('同步并恢复布局', '分组歧义 0');
        logEvent('同步并恢复布局', '分组歧义 2', false, {warning:true});
        return (await diagnostics('read')).rows.filter(r => r.action === '分组匹配' || r.detail.startsWith('分组歧义'));
      };
    `, resolveDir: process.cwd() }, bundle: true, write: false, format: 'iife' });
    await page.cdp('Runtime.evaluate',{expression:fixture.outputFiles[0].text});
    const burst = await page.run(() => globalThis.exerciseDiagnostics());
    assert.equal(burst.length, 5);
    assert.equal(burst[0].count, undefined, 'a resolved incident breaks the series');
    assert.match(burst[2].detail, /网址匹配 2\/3 · 已关联/);
    assert.match(burst[4].detail, /候选工作区 2 .*网址匹配 2\/3 .*网址匹配 1\/2 .*暂停补开/);
    for (const row of burst.slice(-2)) {
      assert.equal(row.count, 184);
      assert.ok(row.firstTime <= row.time);
    }
    assert.ok(burst.every(row=>Buffer.byteLength(JSON.stringify(row))<=500));
    assert.doesNotMatch(JSON.stringify(burst), /SENSITIVE|https?:|98765432/);
    console.log('Verified group decisions and 184 repeated warnings with recovery boundary');
    const temporaryWindow = await panel.run(async () => (await chrome.windows.create({url:'about:blank',focused:false})).id);
    await until(async () => (await send('GET_STATE')).state.windows.some(w=>w.windowId===temporaryWindow),'temporary window tracked');
    await worker.run(() => { globalThis.rejectKey = 'tabspace_state_v1'; });
    await panel.run(id => chrome.windows.remove(id), temporaryWindow);
    const closeFailure = await until(() => panel.run(async () => {
      const get = request => new Promise(resolve => { request.onsuccess = () => resolve(request.result); });
      const db = await get(indexedDB.open('tabspace-diagnostics'));
      const rows = await get(db.transaction('events').objectStore('events').getAll());
      db.close();
      return rows.find(r => r.action==='保存工作区' && r.failed && r.detail.includes('关闭窗口'));
    }), 'failed write on closing a window');
    assert.match(closeFailure.detail, /关闭窗口 · 本地写入 · 近期关窗标签 [1-9]/);
    assert.equal(closeFailure.reason, '存储空间不足');
    assert.doesNotMatch(JSON.stringify(closeFailure), /SENSITIVE|SECRET|https?:/);
    await worker.run(() => { globalThis.rejectKey = ''; });
    assert.ok((await send('RETRY_SAVE')).ok);
    console.log('Verified injected window-close write failure and successful retry');
    await click('.fb-nav button:first-child');
    await wait('textarea.fb-input');
  }
  const initialLogs = await page.run(() => document.querySelector('.fb-card pre').textContent);
  assert.match(initialLogs,/新建工作区/);
  await page.run(() => {
    window.realFetch = window.fetch;
    window.fetch = async (_url, options) => {
      const report = JSON.parse(options.body);
      window.submittedLogs = report.logs;
      window.submittedImages = report.images;
      return new Response(null,{status:429});
    };
  });
  await click('.fb-submit .btn-primary');
  await wait('.fb-card [role=alert]');
  assert.equal(await page.run(()=>window.submittedLogs),initialLogs);
  assert.deepEqual(await page.run(()=>window.submittedImages), attachments);
  await click(checkbox);
  assert.equal(await page.run(() => document.querySelector('.fb-card pre')),null);
  await click('.fb-submit .btn-primary');
  await wait('.fb-card [role=alert]');
  assert.equal(await page.run(()=>window.submittedLogs),'');
  await click(checkbox);
  await wait('.fb-card pre');
  const logs = await page.run(() => document.querySelector('.fb-card pre').textContent);
  assert.match(logs,/新建工作区/);
  assert.match(logs,/设置页 · [a-f0-9]{8}#\d+/);
  assert.doesNotMatch(logs,/SENSITIVE|synthetic|https?:|chrome-extension:|github_pat/);
  await click('.fb-submit .btn-primary');
  await wait('.fb-card [role=alert]');
  assert.equal(await page.run(()=>window.submittedLogs),logs);
  assert.ok(await page.run(() => !!document.querySelector('.fb-images img') && document.querySelector('textarea.fb-input').value.includes('联调')));
  await page.run(({live, failover, skipPages}) => {
    const send = live ? window.realFetch : async () => Response.json({number: 33, status:'已收到'});
    window.routeLog = [];
    window.fetch = async (url, init) => {
      const primary = url.startsWith('https://twigdesk-feedback.netlify.app/');
      const submit = url.endsWith('/submit');
      window.routeLog.push(url);
      if (skipPages && url.startsWith('https://twigdesk-feedback.pages.dev/')) throw new TypeError('simulate Pages outage');
      if (failover && primary && !submit) throw new TypeError('simulate gateway outage');
      const response = await send(url, init);
      if (failover && primary && submit && response.ok) {
        window.lostNumber = (await response.json()).number;
        throw new TypeError('simulate lost receipt after creation');
      }
      return response;
    };
  }, {live, failover, skipPages});
  await click('.fb-submit .btn-primary');
  await wait('.fb-success, .fb-card [role=alert]',50000);
  const message = await page.run(() => document.querySelector('.fb-success h2, .fb-card [role=alert]').textContent);
  console.log(message);
  assert.match(message, /已收到/);
  const number = message.match(/#(\d+)/)[1];
  await click('.fb-success .btn-primary');
  await wait('.fb-record');
  const checkStatus = status => until(() => page.run(value => document.querySelector('.fb-badge')?.textContent === value &&
    !document.querySelector('.fb-card .btn-secondary').disabled, status),status,35000);
  await checkStatus('已收到');
  if (failover) {
    const log = await page.run(() => ({ calls: window.routeLog, number: window.lostNumber }));
    assert.equal(log.number, Number(number));
    assert.deepEqual(log.calls, ['submit','status'].flatMap(path => [
      'https://twigdesk-feedback.netlify.app/' + path,
      'https://twigdesk-feedback.pages.dev/' + path,
      ...(skipPages ? ['https://tabspace-feedback.knockkeykey.workers.dev/' + path] : []),
    ]));
    console.log('Verified same issue after lost receipt and status fallback', log.calls);
  } else {
    console.log('Feedback requests:', await page.run(() => window.routeLog));
  }
  if (live) {
    const gh = (...args) => execFileSync('gh',['issue', ...args,'--repo','knockkeykey/tabspace-feedback'],{encoding:'utf8'});
    const issue = JSON.parse(gh('view',number,'--json','title,body,labels'));
    assert.match(issue.title,/联调自测/);
    assert.ok(issue.labels.some(l=>l.name==='bug'));
    assert.doesNotMatch(issue.body,/SENSITIVE|synthetic/);
    assert.match(issue.body,/新建工作区/);
    const photo = issue.body.match(/https:\/\/tabspace-feedback\.knockkeykey\.workers\.dev\/image\/[^)]+/)[0];
    const res = await fetch(photo);
    assert.equal(res.headers.get('content-type'),'image/jpeg');
    assert.ok((await res.arrayBuffer()).byteLength > 100);
    assert.equal((await fetch(photo.replace(/\/[a-f0-9]{32}\//, '/'+'0'.repeat(32)+'/'))).status,404);
    console.log('Private issue #' + number + ': verified label, redaction, screenshot and invalid link denial');
    gh('edit',number,'--add-label','处理中');
    await click('.fb-card .btn-secondary');
    await checkStatus('处理中');
    gh('close',number,'--reason','completed');
    await click('.fb-card .btn-secondary');
    await checkStatus('已解决');
    console.log('Verified received → processing → resolved');
  }
  // Simulate a broken settings backend on reload. The feedback receipt,
  // form and independent diagnostic store must remain usable.
  await page.cdp('Page.enable');
  await page.cdp('Page.addScriptToEvaluateOnNewDocument', {source: `
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = (msg,...args) => msg.type === 'GET_STATE'
      ? Promise.reject(new Error('Could not establish connection. SENSITIVE')) : send(msg,...args);
  `});
  await click('.fb-nav button:first-child');
  await page.cdp('Page.reload');
  await until(() => page.run(() => document.body.textContent.includes('未能加载设置')).catch(() => false), 'settings failure');
  await wait('textarea.fb-input');
  await wait(checkbox + ':checked');
  await wait('.fb-card pre');
  const disconnected = await page.run(() => document.querySelector('.fb-card pre').textContent);
  assert.match(disconnected,/读取状态 .*通信 · 后台未连接/);
  assert.doesNotMatch(disconnected,/SENSITIVE/);
  await page.run(() => { window.fetch = async () => new Response(null,{status:503}); });
  await click('#fb-subtab-history');
  await wait('.fb-record');
  await page.run(async () => {
    const db = await new Promise((resolve,reject) => {
      const req = indexedDB.open('tabspace-diagnostics');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve,reject) => {
      const tx = db.transaction('events','readwrite');
      const events = tx.objectStore('events');
      events.clear();
      const now = Date.now();
      for (let i = 0; i < 10000; i++) events.add({ time:now, action:'操作', detail:'', failed:false });
      events.add({time:now - 8 * 86400000,action:'过期',detail:'',failed:false});
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    db.close();
    await chrome.runtime.sendMessage({type:'CREATE_WORKSPACE',name:'cap'});
  });
  await click('.fb-nav button:last-child');
  await wait('.fb-log-row');
  await until(() => page.run(() => document.querySelector('.fb-card').innerText.includes('导出 10000 条')), 'log cap');
  assert.equal(await page.run(async () => {
    const req = indexedDB.open('tabspace-diagnostics');
    const db = await new Promise(resolve => { req.onsuccess = () => resolve(req.result); });
    const query = db.transaction('events').objectStore('events').index('time').count(IDBKeyRange.upperBound(Date.now()-7*86400000));
    return new Promise(resolve => { query.onsuccess = () => { db.close(); resolve(query.result); }; });
  }),0);
  console.log('Verified unavailable settings fallback, receipt persistence, log retention and 10k cap');
  await click('.fb-card input[type=checkbox]');
  await until(()=>page.run(()=> !document.querySelector('.fb-card input[type=checkbox]').checked),'disable logging');
  await page.run(()=>{ window.confirm=()=>true; document.querySelector('.fb-row .fb-link').click(); });
  await wait('.fb-log .fb-empty');
  await page.run(()=>chrome.runtime.sendMessage({type:'CREATE_WORKSPACE',name:'do-not-log'}));
  const count = await page.run(async () => {
    const req = indexedDB.open('tabspace-diagnostics');
    const db = await new Promise(resolve => { req.onsuccess = () => resolve(req.result); });
    const query = db.transaction('events').objectStore('events').count();
    return new Promise(resolve => { query.onsuccess = () => { db.close(); resolve(query.result); }; });
  });
  assert.equal(count,0);
  console.log('Verified summary consent, retry, history, diagnostics, clear and disable');
} finally {
  await browser.close();
  await rm(profile,{recursive:true,force:true});
}
