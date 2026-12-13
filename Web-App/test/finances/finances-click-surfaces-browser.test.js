/**
 * On the desktop every control of the finances view is at least 32 px high and wide (like .delbtn and
 * .acq-delete): sort buttons in the table header, row links and the account menu of the header. Measured in the
 * browser; the header keeps its height of 58 px.
 *
 * Counter-checks (measured 08.11.2026, each alone):
 *   A  .sort-button again min-height/min-width 24 px → red: “controls of the finances”
 *      (sort buttons 24 px high, “Name” 34 × 24)
 *   B  .row-open again min-height 24 px → red: “controls of the finances” (row link 24 px)
 *   C  --header-height back to 28 px → red: “controls of the finances” (btn-umenu 28 px)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { holdsSet } = require('../helpers/inventory');

const TO_SMALL = `[...document.querySelectorAll('a[href], button, [role=button], [role=tab], select, input:not([type=hidden])')]
  .filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden')
  .map(e => { const r = e.getBoundingClientRect(); return { k: e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + '.' + String(e.className).trim().split(/\\s+/).join('.'),
    w: Math.round(r.width), h: Math.round(r.height), t: (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 20) }; })
  .filter(x => x.h < 32 || x.w < 32).map(x => x.k + ' ' + x.w + '×' + x.h + ' „' + x.t + '“')`;

test('finances on the computer: controls at least 32 px', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `finklick_${process.pid}`,
    holding: async (db, uid) => {
      await holdsSet(db, uid, '10294-1', 2, { price: 100 });
      await holdsSet(db, uid, '75192-1', 1, { price: 50 });
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();
  await b.evaluate(`location.hash = '#/finanzen'; true`);
  await until(`document.querySelectorAll('[data-fin-kind="sets"] tbody tr').length === 2`, 'Sets in the finance table');
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await settle();

  await t.test('controls of the finances', async () => {
    assert.deepEqual(await b.evaluate(TO_SMALL), []);
    const m =
      await b.evaluate(`({ sort: document.querySelectorAll('.sort-button').length, line: document.querySelectorAll('.row-open').length,
      head: Math.round(document.querySelector('header').getBoundingClientRect().height) })`);
    assert.ok(m.sort >= 3 && m.line >= 1, `too little measured: ${JSON.stringify(m)}`);
    assert.equal(m.head, 58, 'Header bar is no longer 58 px high');
  });
});
