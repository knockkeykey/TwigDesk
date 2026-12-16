import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clickElement, launchExtension, until } from './helpers/chromeExtension.mjs';

const profile = await mkdtemp(join(tmpdir(), 'tabspace-tone-'));
let browser;
try {
  browser = await launchExtension(process.argv[2] || process.env.CHROME_BIN, profile);
  const page = await browser.page('options.html#auto-tags');
  const click = selector => clickElement(page, '#auto-tags ' + selector);
  const other = '.rule-row-card.is-disabled:not(.is-editing) .tone-preview-trigger';
  const current = '.is-editing .tone-preview-trigger';

  await click('.rule-filter-btn:nth-child(2)');
  await click('.rule-row-card [role=switch][aria-checked=true]');
  await click('.opt-toolbar-left .btn-secondary');
  await click(other + ' .tag-pill');
  assert.equal(await page.run(() => !!document.querySelector('.tone-popover')), false);
  assert.equal(await page.run(sel => document.querySelector(sel).disabled, other), true);

  await click(current);
  await click('.tone-option-card:first-child');
  assert.equal(await page.run(sel => document.querySelector(sel).dataset.tone, current + ' .tag-pill'), 'deep');
  await click('.rule-editor-foot .btn-secondary');

  await click(other);
  await until(() => page.run(() => !!document.querySelector('.tone-popover')), 'tone picker');
  assert.equal(await page.run(() => {
    for (let el = document.querySelector('.tone-popover'); el; el = el.parentElement) {
      if (getComputedStyle(el).opacity !== '1') return false;
    }
    return true;
  }), true, 'disabled rule must not dim the picker');
  await click('.tone-option-card:last-child');
  assert.equal(await page.run(sel => document.querySelector(sel).dataset.tone, other + ' .tag-pill'), 'subtle');
  console.log('Verified tone picker isolation, opacity and selection');
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true });
}
