/**
 * On the phone a toast does not cover the title, in the real browser, in a household (sub-account with the same set).
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  #toasts at the top on the phone again → red: “toast does not cover the title”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

test('toast on the phone', { timeout: 280_000 }, async t => {
  const NAME = `r12_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };
  /** @param {boolean} an */
  const phone = an =>
    b.tab(
      'Emulation.setDeviceMetricsOverride',
      an
        ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }
        : { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
    );

  // ── Phone ─────────────────────────────────────────────────────────────────
  await phone(true);

  await t.test('toast does not cover the title', async () => {
    await geh('sammlung/set/99999-9');
    await until(
      `[...document.querySelectorAll('#toasts .toast')].some(x => /nicht in deiner Sammlung/.test(x.textContent))`,
      'Toast',
    );
    await b.evaluate(`scrollTo(0, 0); true`);
    await settle();
    const row = await b.evaluate(`(() => { const r = e => e.getBoundingClientRect();
      const toast = r(document.querySelector('#toasts .toast')), title = r(document.querySelector('#tab-gallery h1')), bar = r(document.querySelector('nav.tabs, nav:not(.settings-nav)'));
      return { viaTitle: toast.top < title.bottom && toast.bottom > title.top, viaBar: toast.bottom <= bar.top + 1, lower: toast.top > innerHeight / 2 }; })()`);
    assert.deepEqual(row, { viaTitle: false, viaBar: true, lower: true });
    await b.evaluate(`document.querySelectorAll('#toasts .toast').forEach(x => x.remove()); true`);
  });
});
