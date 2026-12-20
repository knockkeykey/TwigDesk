import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';

const bundle = await build({
  entryPoints: ['src/shared/excludedSites.ts'],
  bundle: true,
  format: 'esm',
  write: false,
  platform: 'node',
});
const {
  parseExcludedSites,
  normalizeExcludedSiteInput,
  mergeExcludedSites,
  formatExcludedSites,
} = await import(
  'data:text/javascript;base64,' +
    Buffer.from(bundle.outputFiles[0].text).toString('base64')
);

test('parseExcludedSites splits mixed separators and deduplicates case-insensitively', () => {
  assert.deepEqual(
    parseExcludedSites('mail.example.com, BANK.example.com；internal.corp\nmail.example.com，docs.corp'),
    ['mail.example.com', 'BANK.example.com', 'internal.corp', 'docs.corp']
  );
  assert.deepEqual(parseExcludedSites('   '), []);
});

test('normalizeExcludedSiteInput extracts hostnames from URLs, wildcards, ports and rejects invalid tokens', () => {
  assert.equal(normalizeExcludedSiteInput('https://Mail.Google.com/mail/u/0/#inbox'), 'mail.google.com');
  assert.equal(normalizeExcludedSiteInput('*.corp.example.com:8443/path'), 'corp.example.com');
  assert.equal(normalizeExcludedSiteInput('http://localhost:3000/admin'), 'localhost');
  assert.equal(normalizeExcludedSiteInput('bank.example.com.'), 'bank.example.com');
  assert.equal(normalizeExcludedSiteInput('not-a-domain'), '');
  assert.equal(normalizeExcludedSiteInput('中文'), '');
  assert.equal(normalizeExcludedSiteInput(''), '');
});

test('mergeExcludedSites supports batch paste with deduplication and invalid reporting', () => {
  const result = mergeExcludedSites(
    ['mail.example.com'],
    'https://mail.example.com/inbox, bank.example.com\n*.oa.company.cn; badtoken，hr.company.cn'
  );
  assert.deepEqual(result.next, ['mail.example.com', 'bank.example.com', 'oa.company.cn', 'hr.company.cn']);
  assert.deepEqual(result.added, ['bank.example.com', 'oa.company.cn', 'hr.company.cn']);
  assert.deepEqual(result.duplicates, ['mail.example.com']);
  assert.deepEqual(result.invalid, ['badtoken']);
  assert.equal(
    formatExcludedSites(result.next),
    'mail.example.com, bank.example.com, oa.company.cn, hr.company.cn'
  );
});
