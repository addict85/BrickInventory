/**
 * A 401 without success ends the session at once, in the real browser, in a household (sub-account with the same set).
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  in api() the early report on 401 removed → red: “401 without success”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

test('401 ends the session', { timeout: 280_000 }, async t => {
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

  await t.test('401 without success ends the session', async () => {
    // Like an upstream proxy: 401 without a JSON field success.
    await b.evaluate(`(() => { const f = window.fetch; window.fetch = (u, o) => String(u).includes('/api/v2/wanted')
      ? Promise.resolve(new Response('{"message":"Unauthorized"}', { status: 401, headers: { 'Content-Type': 'application/json' } })) : f(u, o); return true; })()`);
    await geh('merkliste');
    await until(
      `getComputedStyle(document.getElementById('login-screen')).display !== 'none' && !document.getElementById('login-hint').hidden`,
      'Sign-in with a hint',
    );
    assert.match(await b.evaluate(text('#login-hint')), /Sitzung abgelaufen/);
  });
});
