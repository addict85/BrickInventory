/**
 * The wanted item detail in real Chrome, in the household (patternHousehold): delete sits under „Weitere Aktionen“, and the subtitle names the set
 * besides its number.
 *
 * Counter-checks (measured 13.11.2026 in three runs, at most one change per check, bundle rebuilt):
 *   A  #mk-m-del again free in the footer instead of under „Weitere Aktionen“ → red: “wanted item detail”
 *   B  mk-m-sub again with the number without a name → red: same place
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
/** @param {string} tab
 * @param {import('../helpers/app-browser').App['b']} b
 */
const switchTab = (b, tab) =>
  b.evaluate(`document.querySelector('.ntab[data-tab="${tab}"]').click(); scrollTo(0, 0); true`);

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function wantedItemDetail(_t, a) {
  const { b, until, settle } = a;
  await switchTab(b, 'wanted');
  await until(`!!document.querySelector('#mk-list .mk-row[data-arg^="10276-1|"]')`, 'Merkposten');
  await b.evaluate(`document.querySelector('#mk-list .mk-row[data-arg^="10276-1|"]').click(); true`);
  await until(`document.getElementById('mk-detail-modal').classList.contains('open')`, 'Detail');
  await settle();
  const d = await b.evaluate(`(() => { const f = document.querySelector('#mk-detail-modal .mfooter');
    const visible = [...f.querySelectorAll('button, a, summary')].filter(e => e.checkVisibility());
    const remove = document.getElementById('mk-m-del');
    return { first: visible[0]?.className, deleteVisible: remove.checkVisibility(),
      inMenu: !!remove.closest('details.more-menu'), title: ${text('#mk-m-tit')}, sub: ${text('#mk-m-sub')} }; })()`);
  assert.doesNotMatch(d.first || '', /\bbd\b/, 'red button as the first action');
  assert.equal(d.deleteVisible, false, '„Löschen“ visible without „Weitere Aktionen“');
  assert.equal(d.inMenu, true, '„Löschen“ not under „Weitere Aktionen“');
  assert.equal(d.title, '10276-1', 'test setup: wanted items without catalogue names');
  assert.equal(d.sub, 'Neuware', 'number twice in the header');
  await b.evaluate(`document.querySelector('#mk-detail-modal .more-menu summary').click(); true`);
  await until(`document.getElementById('mk-m-del').checkVisibility()`, 'Löschen im Menü');
  await b.evaluate(CLOSE);
}

test('wanted item detail', { concurrency: 1, timeout: 400_000 }, async t => {
  const a = await startApp(t, { name: `r21_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['wanted item detail', wantedItemDetail]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
