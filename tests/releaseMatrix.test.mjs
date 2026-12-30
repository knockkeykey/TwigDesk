import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import test from 'node:test';
import { suites, separate } from './helpers/releaseMatrix.mjs';

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const { scripts, version } = await json('package.json');

test('every browser suite runs in the release matrix or has a documented external prerequisite', async () => {
  const files = (await readdir('tests')).filter(file => file.endsWith('.browser.mjs')).sort();
  assert.deepEqual(suites.slice(0, 2).map(row => row[1]), ['build', 'test']);
  const automated = suites.slice(2).map(([, script]) => {
    const match = scripts[script]?.match(/^node tests\/([\w.-]+\.browser\.mjs)$/);
    assert.ok(match, 'missing browser script: ' + script);
    return match[1];
  });
  const external = Object.values(separate).flat().map(name => name + '.browser.mjs');
  assert.deepEqual([...new Set(automated), ...external].sort(), files, 'update tests/helpers/releaseMatrix.mjs');
  assert.equal(new Set(suites.map(([, script, ...args]) => script + args.join(''))).size, suites.length);
  for (const script of ['test:browser:virtual', 'test:browser:persistence']) {
    assert.deepEqual(suites.filter(row => row[1] === script).map(row => row.slice(2)), [[], ['--extension-recovery']]);
  }
});

test('built MV3 manifest, versions and extension entry assets match the candidate', async () => {
  const manifest = await json('dist/manifest.json');
  assert.deepEqual(manifest, await json('public/manifest.json'));
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.version, version);
  assert.equal((await json('package-lock.json')).packages[''].version, version);
  const entries = [manifest.background.service_worker, ...manifest.content_scripts.flatMap(c => c.js),
    ...Object.values(manifest.icons), manifest.side_panel.default_path, manifest.options_page, 'welcome.html'];
  for (const file of entries.filter(file => file.endsWith('.html'))) {
    const html = await readFile('dist/' + file, 'utf8');
    assert.match(html, /<script[^>]+src="\/assets\/.+\.js"/);
    for (const [, asset] of html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)) entries.push(asset);
  }
  for (const entry of new Set(entries)) {
    const file = await stat('dist/' + entry);
    assert.ok(file.isFile() && file.size > 0, entry);
  }
});

// Exercise the real runner without recursively running npm test or launching a browser.
async function simulateRelease(t, npm) {
  const cwd = await mkdtemp(join(tmpdir(), 'tabspace-runner-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const stub = join(cwd, 'npm.mjs');
  await writeFile(stub, npm);
  await writeFile(join(cwd, 'package.json'), JSON.stringify({ version }));
  const result = spawnSync(process.execPath, [resolve('tests/mainFlows.mjs'), process.execPath], {
    cwd, encoding: 'utf8', timeout: 20_000,
    env: { ...process.env, npm_execpath: stub, TABSPACE_PREVIOUS_DIST: '', TABSPACE_EGO_BIN: '' },
  });
  assert.equal(result.status, 1, result.error?.message ?? result.stderr);
  const reports = join(cwd, 'outputs/main-flows');
  const [run] = await readdir(reports);
  const dir = join(reports, run);
  return { report: await readFile(join(dir, 'report.md'), 'utf8'), files: await readdir(dir) };
}

test('a failed build stops all tests and reports every skipped suite instead of using stale dist', async t => {
  const { report, files } = await simulateRelease(t, 'process.exitCode = 1;');
  assert.deepEqual(files.sort(), ['build.log', 'report.md']);
  assert.equal(report.match(/构建失败，未执行/g).length, suites.length - 1);
  assert.match(report, /自动化未通过/);
});

test('a zero exit with skipped cases or missing daily evidence fails the release and preserves later results', async t => {
  const { report, files } = await simulateRelease(t, `
    if (process.argv[3] === 'test') console.log('# tests 2\\n# pass 1\\n# skipped 1');
    if (process.argv[3] === 'test:browser:history') console.log('ℹ tests 2\\nℹ pass 2');
  `);
  assert.match(report, /逻辑回归 \| 失败 1\/2/);
  assert.match(report, /历史缺陷与停靠侧栏 \| 通过 2\/2/);
  assert.match(report, /日常操作 \| 失败/);
  assert.match(report, /自动化未通过/);
  assert.ok(files.includes('virtual--extension-recovery.log'));
  assert.ok(files.includes('persistence--extension-recovery.log'));
});

test('each historical and daily scenario has one unique ID with a release checklist entry', async () => {
  const checklist = await readFile('docs/tab-operation-tests.md', 'utf8');
  for (const [file, prefix] of [['historyFlows', 'R'], ['dailyTabs', 'D']]) {
    const source = await readFile('tests/' + file + '.browser.mjs', 'utf8');
    const cases = [...source.matchAll(/(?:test|scenario)\(\s*['"]([RD]\d+)\b/g)].map(m => m[1]);
    const documented = [...checklist.matchAll(/^\| ([RD]\d+) \|/gm)].map(m => m[1]).filter(id => id.startsWith(prefix));
    assert.ok(cases.length);
    assert.equal(new Set(cases).size, cases.length, file + ' duplicate ID');
    assert.deepEqual(cases.sort(), documented.sort(), file + ' checklist drift');
  }
});
