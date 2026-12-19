/**
 * iOS Safari zooms into every focused field whose font is below 16 px. At 390 px
 * each visible input, select and textarea of the main views and the common
 * dialogs therefore has a computed font-size of at least 16 px.
 *
 * Counter-check: the mobile.css rule for `input, select, textarea` without
 * `!important` → red in every view but “mehr” (e.g. “view sammlung”:
 * input#gs 14px, “view konto”: select#lang-select 14px).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

/** Visible fields under `root` whose font is below 16 px, as “tag#id 14px”.
 * @param {string} root
 */
const SMALL_FIELDS = root => `(() => {
  const root = document.querySelector(${JSON.stringify(root)});
  if (!root) return ['nicht offen: ' + ${JSON.stringify(root)}];
  const fields = [...root.querySelectorAll('input, select, textarea')].filter(e => {
    if (/^(checkbox|radio|hidden|range|color|file)$/.test(e.type)) return false;
    const r = e.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== 'hidden';
  });
  return fields
    .filter(e => parseFloat(getComputedStyle(e).fontSize) < 16)
    .map(e => e.tagName.toLowerCase() + (e.id ? '#' + e.id : '.' + e.className) + ' ' + getComputedStyle(e).fontSize);
})()`;

const VIEWS = [
  'sammlung',
  'teile',
  'minifiguren',
  'bauliste',
  'finanzen',
  'merkliste',
  'katalog',
  'mehr',
  'verwaltung',
  'konto',
  'gutscheine',
  'alarme',
  'lagerorte',
  'daten',
  'papierkorb',
];

test('fields at 390 px are at least 16 px (no iOS zoom)', { timeout: 240_000 }, async t => {
  const app = await startApp(t, { name: `fs16_${process.pid}`, holding: patternCollection, phone: true });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();
  const closed = () =>
    b.evaluate(`document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); true`);

  for (const path of VIEWS) {
    await t.test(`view ${path}`, async () => {
      await b.evaluate(`location.hash = '#/${path}'; true`);
      await settle();
      assert.deepEqual(await b.evaluate(SMALL_FIELDS('main:not([hidden])')), []);
    });
  }

  for (const kind of ['set', 'part', 'fig']) {
    await t.test(`capture ${kind}`, async () => {
      const view = { set: 'sammlung', part: 'teile', fig: 'minifiguren' }[kind];
      await b.evaluate(`location.hash = '#/${view}'; true`);
      await settle();
      await b.evaluate(`document.querySelector('[data-click="openCapture"][data-arg="${kind}"]').click(); true`);
      await until(`!!document.querySelector('.ovl.open .modal')`, 'Erfassen');
      await settle();
      assert.deepEqual(await b.evaluate(SMALL_FIELDS('.ovl.open .modal')), []);
      await closed();
    });
  }

  await t.test('set detail and purchase price', async () => {
    await b.evaluate(`location.hash = '#/sammlung'; true`);
    await until(`document.querySelectorAll('#gallery .sc').length >= 1`, 'Kacheln');
    await b.evaluate(`document.querySelector('#gallery [data-click="openModal"]').click(); true`);
    await until(`!!document.querySelector('#set-modal.open [data-click="openAcqModal"]')`, 'Set-Detail');
    await settle();
    // Every section open: a closed one hides its fields from the measurement.
    await b.evaluate(`document.querySelectorAll('#set-modal details').forEach(d => d.open = true); true`);
    assert.deepEqual(await b.evaluate(SMALL_FIELDS('#set-modal .modal')), []);
    await b.evaluate(`document.querySelector('#set-modal [data-click="openAcqModal"]').click(); true`);
    await until(`!!document.querySelector('#acq-modal .acq-price')`, 'Kaufpreis-Dialog');
    assert.deepEqual(await b.evaluate(SMALL_FIELDS('#acq-modal .modal')), []);
    await closed();
  });
});
