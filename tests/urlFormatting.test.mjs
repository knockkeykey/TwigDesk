import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

const { outputFiles } = await build({
  stdin: {
    contents: `
      import { formatReadableUrl } from './url.ts';
      globalThis.exports = { formatReadableUrl };
    `,
    resolveDir: path.join(rootDir, 'src/shared'),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2022',
});

const sandbox = { URL, decodeURI };
vm.runInNewContext(outputFiles[0].text, sandbox);
const formatReadableUrl = (url) => ({ ...sandbox.exports.formatReadableUrl(url) });

test('formatReadableUrl decodes Chinese query parameters and strips www.', () => {
  const url = 'https://www.google.com/search?q=%E9%95%9C%E5%A4%B4%E8%BF%90%E5%8A%A8%E6%A0%87%E6%B3%A8&ie=UTF-8';
  assert.deepEqual(formatReadableUrl(url), {
    host: 'google.com',
    rest: '/search?q=镜头运动标注&ie=UTF-8',
  });
});

test('formatReadableUrl trims bare trailing slash and preserves port', () => {
  assert.deepEqual(formatReadableUrl('https://github.com/'), {
    host: 'github.com',
    rest: '',
  });
  assert.deepEqual(formatReadableUrl('http://localhost:5173/dashboard'), {
    host: 'localhost:5173',
    rest: '/dashboard',
  });
});

test('formatReadableUrl handles non-http and malformed percent-encoding gracefully', () => {
  assert.deepEqual(formatReadableUrl('chrome://extensions/?id=abc'), {
    host: 'chrome://extensions',
    rest: '/?id=abc',
  });
  assert.deepEqual(formatReadableUrl('https://example.com/%E0%A4%A'), {
    host: 'example.com',
    rest: '/%E0%A4%A',
  });
});
