/**
 * At 200 % font the ResizeObserver neither loops nor reports an error toast, in real Chrome, in the household (patternHousehold).
 *
 * Counter-checks (measured 13.11.2026 in three runs, at most one change per check, bundle rebuilt):
 *   A  error-capture.js again reports every event without an error object → red: „200 % Schrift“ (red toast)
 *   B  value-curve.js redraws itself again in the ResizeObserver → red: „200 % Schrift“ (loop)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

/** @param {number} width
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height = 900) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: width <= 640,
  });
}
/** @param {string} tab
 * @param {import('../helpers/app-browser').App['b']} b
 */
const switchTab = (b, tab) =>
  b.evaluate(`document.querySelector('.ntab[data-tab="${tab}"]').click(); scrollTo(0, 0); true`);

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function schrift200(_t, a) {
  const { b, until, settle } = a;
  await b.evaluate(
    `window.__ro = 0; addEventListener('error', e => { if (/ResizeObserver/.test(e.message)) window.__ro++; }); true`,
  );
  const errorToasts = `[...document.querySelectorAll('#toasts .toast.error')].filter(t => /Etwas ist schiefgelaufen/.test(t.textContent)).length`;
  // The event as Chrome sends it: without an error object.
  await b.evaluate(
    `dispatchEvent(new ErrorEvent('error', { message: 'ResizeObserver loop completed with undelivered notifications.' })); true`,
  );
  assert.equal(await b.evaluate(errorToasts), 0, 'red toast for the ResizeObserver message');
  await b.evaluate(`window.__ro = 0; true`);
  await b.evaluate(`document.documentElement.style.setProperty('font-size', '200%', 'important'); true`);
  try {
    for (const width of [320, 390])
      for (const tab of ['settings', 'gallery', 'finance']) {
        await size(b, width, 760);
        await switchTab(b, tab);
        await until(`document.querySelector('.ntab[data-tab="${tab}"]').classList.contains('active')`, tab);
        await settle();
        await b.evaluate(`(async () => { for (let y = 0; y < document.body.scrollHeight; y += 300) {
          scrollTo(0, y); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); } return true; })()`);
      }
    const row = await b.evaluate(`({ ro: window.__ro, toasts: ${errorToasts} })`);
    assert.equal(row.toasts, 0, 'roter Toast „Unerwarteter Fehler“');
    assert.equal(row.ro, 0, 'ResizeObserver-Schleife');
  } finally {
    await b.evaluate(`document.documentElement.style.removeProperty('font-size'); scrollTo(0, 0); true`);
    await size(b, 1280);
  }
}

test('200 % font', { concurrency: 1, timeout: 400_000 }, async t => {
  const a = await startApp(t, { name: `r21_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['200 % Schrift', schrift200]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
