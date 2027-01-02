/**
 * Purchases of a set in real Chrome, in the household (patternHousehold, sub-account with a long name): the purchase price dialog shows each field error in its own row below the
 * row, rejects a negative amount and keeps its selections readable; the tile names several purchases.
 *
 * Counter-checks (measured 13.11.2026, each alone, bundle rebuilt):
 *   A  fieldError() again with insertAdjacentElement at the field instead of its own row → red: “purchase price dialog”
 *      (no message row below the row)
 *   B  amountFromField() without the check for a minus → red: same place (““-5” is not an amount …”)
 *   C  styles.css without the rules for .acq-table select and the wider .acq-wide → red: same place
 *      (selection shortened)
 *   F  (02.01.2027) dialogsChanged() in js/generic/dialogs.js without handing on the trigger → red: “back from
 *      the purchase prices …” (the focus ends on the heading)
 *   D  tile again with bare text “2 Käufe, zuletzt” → red: “tile with several purchases”
 *   E  (measured 24.12.2026) applySetAggregate() patching the tile in the household view as well → red:
 *      “tile with several purchases” in two of three runs (“Gekauft 02.06.2026”: the saving account's
 *      aggregate overwrote the household's, unless the list's reload landed last)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

/** @param {number} width
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, height = 900) {
  const mobileView = width <= 640;
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: height,
    deviceScaleFactor: 1,
    mobile: mobileView,
  });
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function purchasePriceDialog(_t, a) {
  const { b, until, settle } = a;
  await size(b, 1280);
  await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click(); true`);
  await until(`!!document.querySelector('#gallery [data-click="openModal"][data-arg="21318-1"]')`, 'Tile');
  await b.evaluate(`document.querySelector('#gallery [data-click="openModal"][data-arg="21318-1"]').click(); true`);
  await until(`!!document.querySelector('[data-click="openAcqModal"]')`, 'Button purchase prices');
  await settle();
  await b.evaluate(`document.querySelector('[data-click="openAcqModal"]').click(); true`);
  await until(`document.querySelectorAll('.acq-table tbody tr').length === 2`, 'Kaufpreis-Tabelle');
  await settle();
  // N8: every select shows its chosen entry fully (measured by the select's font).
  const gekuerzt = await b.evaluate(`(() => { const c = document.createElement('canvas').getContext('2d');
    return [...document.querySelectorAll('.acq-table select')].filter(s => {
      const st = getComputedStyle(s); c.font = st.font;
      const needed = c.measureText(s.selectedOptions[0].text).width + parseFloat(st.paddingLeft) + 16;
      return s.getBoundingClientRect().width < needed; }).map(s => s.selectedOptions[0].text); })()`);
  assert.deepEqual(gekuerzt, [], 'Selection shortened');

  const field = `document.querySelector('.acq-table tbody tr:first-child .acq-price')`;
  /** @param {string} value */
  const enter = value =>
    b.evaluate(`(() => { const f = ${field}; f.focus(); f.value = ${JSON.stringify(value)};
    f.dispatchEvent(new Event('input', { bubbles: true })); f.value = ${JSON.stringify(value)}; f.blur(); return true; })()`);
  await enter('-5');
  await until(`!!document.querySelector('.acq-table .field-error:not([hidden])')`, 'Message at the price');
  const m = await b.evaluate(`(() => { const t = document.querySelector('.acq-table'), w = t.closest('.tw');
    const line = t.querySelector('tbody tr:first-child'), afterwards = line.nextElementSibling;
    const message = t.querySelector('.field-error');
    return { text: message.textContent, ownRow: !!afterwards?.classList.contains('field-error-row') && afterwards.contains(message),
      columns: afterwards?.cells[0]?.colSpan, cells: line.cells.length, rollt: w.scrollWidth > w.clientWidth + 1,
      headers: [...t.querySelectorAll('thead th')].filter(th => th.getBoundingClientRect().right > w.getBoundingClientRect().right + 1).map(th => th.textContent.trim()),
      zustand: t.querySelector('tbody tr:first-child select').getBoundingClientRect().width }; })()`);
  assert.equal(m.text, 'Der Kaufpreis kann nicht negativ sein.');
  assert.equal(m.ownRow, true, 'no message line below the row');
  assert.equal(m.columns, m.cells, 'Message across all columns');
  assert.equal(m.rollt, false, 'Table scrolls sideways');
  assert.deepEqual(m.headers, [], 'Columns slide out of view');
  assert.ok(m.zustand >= 80, `„Zustand“ nur ${m.zustand} px breit`);
  await enter('12,x');
  await until(
    `/«12,x» ist kein Betrag/.test(${text('.acq-table .field-error')})`,
    'Unreadable still means „kein Betrag“',
  );
  await enter('199,99');
  await until(`document.querySelector('.field-error-row')?.hidden === true`, 'Meldungszeile verschwindet');
  await b.evaluate(CLOSE);
}

/** Tile → set → purchase prices → set → closed: the two dialogs take each other's place, and the way back
 * still ends where it began.
 * @param {import('node:test').TestContext} _t @param {import('../helpers/app-browser').App} a */
async function focusBackToTile(_t, a) {
  const { b, until } = a;
  const TILE = '#gallery .sc[data-arg="21318-1"] .tile-open';
  const isOpen = (/** @type {string} */ id) => `document.getElementById('${id}').classList.contains('open')`;
  await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click(); true`);
  await until(`!!document.querySelector('${TILE}')`, 'tile');
  await b.evaluate(`document.querySelector('${TILE}').focus(); document.activeElement.click(); true`);
  await until(
    `${isOpen('set-modal')} && !!document.querySelector('#m-acq-summary [data-click="openAcqModal"]')`,
    'set',
  );
  await b.evaluate(
    `(() => { const k = document.querySelector('#m-acq-summary [data-click="openAcqModal"]'); k.focus(); k.click(); return true; })()`,
  );
  await until(`${isOpen('acq-modal')} && !!document.querySelector('.acq-table')`, 'purchase prices');
  await b.tab('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until(`${isOpen('set-modal')} && !${isOpen('acq-modal')}`, 'back in the set');
  await until(`document.activeElement?.matches('[data-click="openAcqModal"]')`, 'focus on the button again');
  await b.tab('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await until(`!${isOpen('set-modal')}`, 'closed');
  await until(`document.activeElement?.matches('${TILE}')`, 'focus on the tile', 50);
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function tilePurchases(_t, a) {
  const { b, until } = a;
  await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click(); true`);
  await until(`!!document.querySelector('#gallery [data-arg="21318-1"] .tile-date')`, 'Tile Tree House');
  const k = await b.evaluate(`(() => { const d = document.querySelector('#gallery [data-arg="21318-1"] .tile-date');
    return { text: d.textContent.replace(/\\s+/g, ' ').trim(), label: d.querySelector(':scope > span')?.textContent,
      lose: [...d.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim() && !/^\\d{2}\\.\\d{2}\\.\\d{4}$/.test(n.textContent.trim())).map(n => n.textContent) }; })()`);
  assert.equal(k.text, '2 Käufe, zuletzt 02.06.2026');
  assert.equal(k.label, '2 Käufe, zuletzt', 'Label without its own element');
  assert.deepEqual(k.lose, [], 'loose text next to the date');
}

test('purchases', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r20_pruefer_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [
    ['purchase price dialog', purchasePriceDialog],
    ['tile with several purchases', tilePurchases],
    ['back from the purchase prices the focus returns to the tile', focusBackToTile],
  ];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
