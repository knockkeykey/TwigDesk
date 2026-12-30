import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';
import ts from 'typescript';

const json = async path => JSON.parse(await readFile(path, 'utf8'));
const english = await json('public/locales/en.json');
const { outputFiles } = await build({ entryPoints: ['src/shared/i18n.ts'], bundle: true, write: false, format: 'esm' });
const { languages, tr, matchLocale } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
const slots = text => (text.match(/\{\d+\}/g) ?? []).sort();

test('all locales have the same messages and preserve the source placeholders', async () => {
  for (const code of Object.keys(languages)) {
    assert.equal(matchLocale(code), code);
    const manifest = await json('public/_locales/' + code.replace('-', '_') + '/messages.json');
    assert.ok(manifest.description.message && manifest.actionTitle.message, code);
    if (code === 'zh-CN') continue;
    const messages = await json('public/locales/' + code + '.json');
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(english).sort());
    for (const [source, text] of Object.entries(messages)) {
      assert.ok(text, code + ' ' + source);
      assert.deepEqual(slots(text), slots(source), code + ' ' + source);
      if (code !== 'zh-TW' && code !== 'ja') assert.doesNotMatch(text, /\p{Script=Han}/u, code + ' ' + source);
      assert.doesNotMatch(text, /▁|⁇|&(?:amp|quot);/u, code + ' ' + source);
    }
  }
});

test('welcome page labels use translated messages', async () => {
  const html = await readFile('welcome.html', 'utf8');
  for (const [, key] of html.matchAll(/data-text="([^"]+)"/g)) {
    assert.ok(Object.hasOwn(english, key), key);
  }
});

test('every literal UI message has a translation and supplies its arguments', async () => {
  for (const file of await readdir('src', { recursive: true })) {
    if (!/\.tsx?$/.test(file)) continue;
    const source = await readFile('src/' + file, 'utf8');
    if (!source.includes('tr(')) continue;
    const visit = node => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'tr') {
        const [key, ...values] = node.arguments;
        if (ts.isStringLiteral(key)) {
          assert.ok(Object.hasOwn(english, key.text), file + ' ' + key.text);
          assert.equal(slots(key.text).length, values.length, file + ' ' + key.text);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
  }
});

test('browser locales match regional variants and honor an explicit Chinese script', () => {
  for (const [tag, code] of Object.entries({
    'zh': 'zh-CN', 'zh-SG': 'zh-CN', 'zh-Hans-HK': 'zh-CN',
    'zh-HK': 'zh-TW', 'zh_MO': 'zh-TW', 'zh-Hant-CN': 'zh-TW',
    'pt': 'pt-BR', 'pt-PT': 'pt-BR', 'es-419': 'es', 'FR-ca': 'fr', 'en-GB': 'en',
  })) assert.equal(matchLocale(tag), code, tag);
  for (const tag of ['toString', '', 'xx-XX', 'it-IT', '!!']) assert.equal(matchLocale(tag), undefined);
});

test('interpolated user text is never translated', () => {
  assert.equal(tr('{0} · {1}', '设置{1}', '标题'), '设置{1} · 标题');
});
