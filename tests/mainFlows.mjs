// npm run test:main -- "/path/to/Chrome for Testing"
import { spawnSync } from 'node:child_process';
import { access, constants, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const chrome = process.argv[2] || process.env.CHROME_BIN;
if (!chrome) throw new Error('Pass the Chrome for Testing executable or set CHROME_BIN');
await access(chrome, constants.X_OK);
const started = new Date();
const dir = resolve('outputs/main-flows', started.toISOString().replaceAll(':', '-'));
await mkdir(dir, { recursive: true });
const suites = [
  ['构建与类型检查', 'build'],
  ['逻辑回归', 'test'],
  ['AI 标题与缓存（模拟响应）', 'test:browser:titles'],
  ['标签颜色', 'test:browser:tag-tone'],
  ['树卡片颜色与浓度', 'test:browser:tree-colors'],
  ['顶部工具栏自定义', 'test:browser:toolbar'],
  ['窄侧栏可读性', 'test:browser:readability'],
  ['最近访问轨迹', 'test:browser:visits'],
  ['反馈与诊断（离线）', 'test:browser:feedback'],
  ['历史缺陷与停靠侧栏', 'test:browser:history'],
  ['虚拟标签页与重启恢复', 'test:browser:virtual'],
  ['日常操作', 'test:browser:daily'],
  ['树、跨窗口与解散', 'test:browser:tabs'],
  ['拖出新窗口与焦点', 'test:browser:drag'],
  ['快照与备份', 'test:browser:snapshots'],
  ['浏览器原生会话恢复与持久化', 'test:browser:persistence'],
  ['浏览器未恢复时扩展补回', 'test:browser:persistence', '--extension-recovery'],
];
const report = ['# TabSpace 主流程回归', '', `${started.toISOString()} · ${process.platform} · Node ${process.version}`,
  '', '| 项目 | 结果 | 耗时 | 日志 |', '| --- | --- | --- | --- |'];
console.log(dir);
let buildFailed = false;
for (const [name, script, ...extra] of suites) {
  if (buildFailed) {
    report.push(`| ${name} | 构建失败，未执行 | — | — |`);
    continue;
  }
  const args = ['run', script];
  if (script.startsWith('test:browser:')) args.push('--', chrome, ...extra);
  const log = script.split(':').at(-1) + extra.join('') + '.log';
  const start = Date.now();
  console.log(`Running ${name} …`);
  const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], {
    encoding: 'utf8', maxBuffer: 8_000_000,
    env: { ...process.env, TABSPACE_REPORT: join(dir, 'daily.json'), TABSPACE_SNAPSHOT_DIR: dir },
  });
  const output = result.stdout + result.stderr + (result.error?.stack ?? '');
  await writeFile(join(dir, log), output);
  const status = result.status === 0 ? '通过' : '失败';
  if (result.status !== 0) {
    process.exitCode = 1;
    buildFailed = script === 'build';
    console.error(output.slice(-1800));
  }
  console.log(`${name} ${status}`);
  report.push(`| ${name} | ${status} | ${((Date.now() - start) / 1000).toFixed(1)} s | [${log}](${log}) |`);
}
report.push('', '仅覆盖隔离 Chrome 和本地测试页。未操作日常浏览器、系统快捷键、真实业务站点或 ego。');
await writeFile(join(dir, 'report.md'), report.join('\n') + '\n');
console.log('Report:', join(dir, 'report.md'));
