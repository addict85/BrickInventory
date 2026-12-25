/**
 * The set detail in real Chrome, in the household (patternHousehold): one quantity row per account, all accounts in the subtitle, the chart follows a
 * change, the toast names the right purchase, and the field confirms the save.
 *
 * Counter-checks (measured 12.11.2026, each on its own, bundle rebuilt):
 *   A  in quantityBlock() `if (!inHousehold(set))` to `if (true)` → red:
 *      “set detail in the household” (no row per account)
 *   B  in untertitel() again only the foreign accounts → red: same place
 *      („Konto: …_kind“ instead of „Konten: r19_… (ich), …_kind“)
 *   C  loadSetFollowups(sn) removed in refreshDetail() → red: same place
 *      (chart still names 205,00 €)
 *   D  owner_user_id left out in quantityPerAccount() → red: same place (toast
 *      names the own purchase of 01.06.)
 *   E  reportAtField() removed in refreshDetail() → red: same place (no
 *      „Gespeichert ✓“)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function setDetailInHousehold(_t, a) {
  const { b, until, settle } = a;
  const kind = `r19_${process.pid}_kind`;
  await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click();
    document.querySelector('#gallery [data-click="openModal"][data-arg="21318-1"]').click(); true`);
  await until(`document.querySelectorAll('#m-quantity .quantity-account').length === 2`, 'Regler je Konto');
  await until(`/205,00/.test(${text('#m-sparkline-content')})`, 'Diagramm mit dem Mischpreis');
  assert.equal(await b.evaluate(text('#m-subtitle')), `21318-1 · Konten: r19_${process.pid} (ich), ${kind}`);
  const lines = `[...document.querySelectorAll('#m-quantity .quantity-account')].map(z => z.querySelector('.quantity-name').textContent + ' ' + z.querySelector('.quantity-number').textContent)`;
  assert.deepEqual(await b.evaluate(lines), [`r19_${process.pid} (ich) 1`, `${kind} 1`]);

  await b.evaluate(
    `document.querySelector('#m-quantity .quantity-account:nth-child(2) [data-arg2="-1"]').click(); true`,
  );
  await until(`/Kauf vom 02\\.06\\.2026/.test(document.getElementById('toasts').textContent)`, 'Toast nennt den Kauf');
  await settle();
  assert.match(
    await b.evaluate(text('#toasts')),
    new RegExp(`Kauf vom 02\\.06\\.2026 \\(210,00 €\\) entfernt · ${kind}`),
  );
  assert.ok(await b.evaluate(`!!document.querySelector('#toasts .toast-action')`), 'no undo');
  // Without the child the set only belongs to the account: the one field again, the header without accounts.
  assert.deepEqual(await b.evaluate(lines), []);
  assert.equal(await b.evaluate(`document.getElementById('m-qty')?.value`), '1');
  assert.equal(await b.evaluate(text('#m-subtitle')), '21318-1');
  assert.equal(await b.evaluate(text('#m-quantity .field-status')), 'Gespeichert ✓');
  assert.equal(await b.evaluate(`document.querySelector('#m-quantity .field-status').getAttribute('role')`), 'status');
  await until(`/199,99/.test(${text('#m-sparkline-content')})`, 'Diagramm mit dem verbliebenen Kaufpreis', 50);

  await b.evaluate(`[...document.querySelectorAll('#toasts .toast-action')].at(-1).click(); true`);
  await until(
    `JSON.stringify(${lines}) === ${JSON.stringify(JSON.stringify([`r19_${process.pid} (ich) 1`, `${kind} 1`]))}`,
    'Rückgängig bringt den Kauf zurück',
  );
  await until(`/205,00/.test(${text('#m-sparkline-content')})`, 'Diagramm wieder mit dem Mischpreis', 50);
}

test('set detail in the household', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r19_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['set detail in the household', setDetailInHousehold]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
