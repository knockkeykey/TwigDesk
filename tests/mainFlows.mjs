// npm run test:main -- "/path/to/Chrome for Testing"
import { suites as standardSuites, separate } from './helpers/releaseMatrix.mjs';
import { stripVTControlCharacters } from 'node:util';
import { spawnSync } from 'node:child_process';
import { access, constants, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const chrome = process.argv[2] || process.env.CHROME_BIN;
if (!chrome) throw new Error('Pass the Chrome for Testing executable or set CHROME_BIN');
await access(chrome, constants.X_OK);
const started = new Date();
const dir = resolve('outputs/main-flows', started.toISOString().replaceAll(':', '-'));
await mkdir(dir, { recursive: true });
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const git = (...args) => spawnSync('git', args, { encoding: 'utf8' }).stdout?.trim();
const revision = git('rev-parse', '--short', 'HEAD') || '未知';
const changes = git('status', '--porcelain', '--', 'src', 'public', 'tests', 'package*.json', 'vite*.ts');
const suites = [...standardSuites];
if (process.env.TABSPACE_PREVIOUS_DIST) {
  suites.push(['旧构建升级与历史快照', 'test:browser:persistence', '--upgrade', '--restart-only']);
}
const ego = process.env.TABSPACE_EGO_BIN;
if (ego) suites.push(['ego 休眠换号与扩展重载', 'test:browser:daily', '--ego-discard']);
const evidence = [];
const reportPath = join(dir, 'report.md');
const results = [];
const header = ['# TabSpace 主流程回归', '',
  `${started.toISOString()} · v${version} · ${revision}${changes ? '（含工作区改动）' : ''} · ${process.platform} · Node ${process.version}`,
  '', '| 项目 | 结果 | 耗时 | 日志 |', '| --- | --- | --- | --- |'];
async function report() {
  const passed = results.filter(r => r.ok).length;
  const verdict = results.length < suites.length ? '尚未完成' : passed === suites.length ? '自动化通过' : '自动化未通过';
  await writeFile(reportPath, [...header, ...results.map(r => r.row), '',
    `**${verdict}** · ${passed}/${suites.length} 项通过（含构建和逻辑测试）`, '',
    ...evidence,
    ...(process.env.TABSPACE_PREVIOUS_DIST ? [] : ['未提供 TABSPACE_PREVIOUS_DIST，尚未验证从上一个发布包升级。', '']),
    ...(ego ? [] : ['未提供 TABSPACE_EGO_BIN，未单跑 ego 休眠换号。']),
    '', '使用临时浏览器配置、本地测试页和模拟模型响应。真实站点、在线反馈和模型质量未验证。',
    '发版前请对照 [人工验收清单](../../../docs/tab-operation-tests.md#发版验收) 记录结果。以下专项未随本轮运行。', '',
    ...Object.entries(separate).map(([scope, files]) => '- ' + scope + ' · ' + files.join('、')), '',
  ].join('\n'));
}
console.log(dir);
await report();
let buildFailed = false;
for (const [name, script, ...extra] of suites) {
  if (buildFailed) {
    results.push({ ok: false, row: `| ${name} | 构建失败，未执行 | — | — |` });
    continue;
  }
  const args = ['run', script];
  const discard = extra.includes('--ego-discard');
  const daily = discard ? 'ego-discard.json' : 'daily.json';
  if (script.startsWith('test:browser:')) args.push('--', discard ? ego : chrome, ...extra);
  const log = script.split(':').at(-1) + extra.join('') + '.log';
  const start = Date.now();
  console.log(`Running ${name} …`);
  const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
    encoding: 'utf8', maxBuffer: 8_000_000,
    env: { ...process.env, TABSPACE_REPORT: join(dir, daily), TABSPACE_SNAPSHOT_DIR: dir,
      TABSPACE_ALLOW_RECOVERY_FALLBACK: '0', TABSPACE_BROWSER_ARGS: '[]', TABSPACE_HEADED: '0',
      STICKY_SCREENSHOTS: dir, FAVICON_SCREENSHOTS: dir, EMOJI_SCREENSHOT: join(dir, 'emoji.png') },
  });
  let output = result.stdout + result.stderr + (result.error?.stack ?? '');
  let ok = result.status === 0 && !result.error;
  let count = '';
  if (script === 'test' || script === 'test:browser:history') {
    // node:test exits successfully even when every case is skipped.
    const plain = stripVTControlCharacters(result.stdout);
    const total = Number(plain.match(/^(?:ℹ|#) tests (\d+)/m)?.[1]);
    const pass = Number(plain.match(/^(?:ℹ|#) pass (\d+)/m)?.[1]);
    if (total > 0) count = ` ${pass}/${total}`;
    if (!total || total !== pass) {
      ok = false;
      output += '\n未取得完整通过的 node:test 统计，请检查失败、跳过或待办用例。\n';
    }
  }
  if (ok && script === 'test:browser:daily') {
    try {
      const data = JSON.parse(await readFile(join(dir, daily), 'utf8'));
      const d20 = data.cases.find(c => c.id === 'D20');
      const complete = data.status === 'passed' && data.cases.every(c => c.status === 'passed') &&
        (discard ? d20?.idChanged && d20.extensionReloaded : !data.notRun.length && d20);
      if (!complete) throw new Error('日常操作或休眠换号证据不完整');
      const browser = data.environment.browser.product;
      evidence.push(`- [${discard ? 'ego' : 'Chrome'} · ${browser} · ${data.cases.length} 项](${daily}) · D20 ${d20.idChanged ? '已换号' : '未换号'}`);
    } catch (error) {
      ok = false;
      output += '\n' + error.message + '\n';
    }
  }
  await writeFile(join(dir, log), output);
  const status = (ok ? '通过' : '失败') + count;
  if (!ok) {
    process.exitCode = 1;
    buildFailed = script === 'build';
    console.error(output.slice(-1800));
  }
  console.log(`${name} ${status}`);
  results.push({ ok, row: `| ${name} | ${status} | ${((Date.now() - start) / 1000).toFixed(1)} s | [${log}](${log}) |` });
  await report();
}
await report();
console.log('Report:', reportPath);
