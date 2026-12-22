/**
 * The CSV progress in real Chrome: after choosing the file the focus lies in the overlay, ten times Tab does not
 * leave it, and the progress stands in role=status.
 *
 * Counter-checks (planned, verify in test phase):
 *   A  the CSV overlay without moving the focus into it → red: “CSV progress”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { AXE_RUN } = require('../helpers/layout-measurement');
const TAB = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 };
/** @param {import('../helpers/app-browser').App['b']} b @param {{ key: string; code: string; windowsVirtualKeyCode: number; }} t */
const taste = async (b, t) => {
  await b.tab('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...t });
  await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...t });
};
/** @param {string} sel @param {string} name @param {string} kind @param {string} content */
const file = (sel, name, kind, content) => `(() => { const f = document.querySelector(${JSON.stringify(sel)});
  const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(kind)} }));
  f.files = dt.files; f.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

/** @param {import('node:test').TestContext} _t @param {import('../helpers/app-browser').App} a */
async function csvProgress(_t, a) {
  const { b, until } = a;
  await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click(); true`);
  await b.evaluate(file('#csv-file', 'sets.csv', 'text/csv', 'set_number,quantity\n75192-1,1\n99999-1,abc\n'));
  // The preview comes first; if a set is already in the stock, the UI asks as well.
  await until(`document.getElementById('csv-preview-modal').classList.contains('open')`, 'CSV preview open');
  await b.evaluate(`document.getElementById('csvp-start').click(); true`);
  await b.evaluate(`new Promise(r => { const t0 = Date.now(); (function w() { const c = document.getElementById('confirm-modal');
      if (c && c.classList.contains('open')) { document.getElementById('cd-confirm').click(); r(true); }
      else if (document.getElementById('progress-overlay').classList.contains('open') || Date.now() - t0 > 5000) r(true); else setTimeout(w, 100); })(); })`);
  await until(`document.getElementById('progress-overlay').classList.contains('open')`, 'Overlay open');
  await until(
    `document.getElementById('progress-overlay').contains(document.activeElement)`,
    'Focus in the overlay',
  ).catch(() => {});
  assert.ok(
    await b.evaluate(`document.getElementById('progress-overlay').contains(document.activeElement)`),
    `Focus on ${await b.evaluate('document.activeElement?.outerHTML?.slice(0, 80)')}`,
  );
  for (let i = 0; i < 10; i++) {
    await taste(b, TAB);
    assert.ok(
      await b.evaluate(`document.getElementById('progress-overlay').contains(document.activeElement)`),
      `Tab ${i + 1} leaves the overlay: focus on ${await b.evaluate('document.activeElement?.outerHTML?.slice(0, 120)')}, overlay ${await b.evaluate(`document.getElementById('progress-overlay').className`)}`,
    );
  }
  assert.ok(
    await b.evaluate(`!!document.getElementById('prog-footer').closest('[role="status"],[aria-live]')`),
    'Progress not announced',
  );
  assert.deepEqual(await b.evaluate(AXE_RUN), []);
}

test('CSV progress', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r17_${process.pid}`, holding: patternHousehold, allDesigns: true });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  // The PDF viewer uploads an instruction; otherwise it would stay for the next account with the same number.
  t.after(() =>
    require('node:fs').rmSync(require('node:path').join(__dirname, '..', '..', 'data', 'uploads', String(a.uid)), {
      recursive: true,
      force: true,
    }),
  );
  await a.settle();
  await a.b.evaluate(`document.querySelector('#setup-modal.open [data-click="setupLater"]')?.click(); true`);
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['CSV progress', csvProgress]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
