/**
 * The app theme chosen in the settings applies and saves at once, in real Chrome, in the household (patternHousehold).
 *
 * Counter-checks (measured 13.11.2026 in three runs, at most one change per check, bundle rebuilt):
 *   A  #mon-app-theme without data-change → red: “theme at once”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} tab
 * @param {import('../helpers/app-browser').App['b']} b
 */
const switchTab = (b, tab) =>
  b.evaluate(`document.querySelector('.ntab[data-tab="${tab}"]').click(); scrollTo(0, 0); true`);

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function designImmediately(_t, a) {
  const { b, until, db } = a;
  await switchTab(b, 'settings');
  await until(`!!document.getElementById('mon-app-theme')?.value`, 'Design-Auswahl');
  assert.equal(await b.evaluate(`!!document.getElementById('btn-save-theme')`), false, 'Speichern-Knopf');
  await b.evaluate(`(() => { const s = document.getElementById('mon-app-theme'); s.value = 'brick';
    s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until(
    `/Gespeichert/.test(document.getElementById('mon-app-theme').nextElementSibling?.textContent || '')`,
    'Bestätigung am Feld',
  );
  const w = await db.get(`SELECT value FROM global_settings WHERE key = 'app_theme'`);
  assert.equal(w?.value, 'brick');
  await b.evaluate(`(() => { const s = document.getElementById('mon-app-theme'); s.value = 'classic';
    s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until(`document.documentElement.dataset.theme !== 'brick'`, 'zurück auf Klassisch');
}

test('theme at once', { concurrency: 1, timeout: 400_000 }, async t => {
  const a = await startApp(t, { name: `r21_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['theme at once', designImmediately]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
