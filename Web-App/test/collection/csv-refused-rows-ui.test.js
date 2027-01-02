/**
 * The CSV imports of parts, minifigures, wanted list and price alerts say which lines they refused and why, in a
 * dialog that stays until it is closed; the undo is offered after it. On the real bundle in jsdom.
 *
 * Counter-checks (02.01.2027, each alone, bundle rebuilt):
 *   A  uploadCsv() calling report() in every case → red: all four “… names every refused line”
 *   B  showRefusedRows() without closed() → red: the same (no undo after the dialog)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, view, waitFor } = require('../helpers/ui');

const ok = { success: true };
/** @type {[string, string, string, string, string][]} view, path, file field, field of the number, number */
const IMPORTS = [
  ['parts', '/v2/parts/import/csv', 'part-csv-file', 'part_number', '3001'],
  ['minifigs', '/v2/minifigs/import/csv', 'fig-csv-file', 'fig_number', 'fig-000001'],
  ['wanted', '/v2/wanted/import/csv', 'mk-csv-file', 'set_number', '10294-1'],
  ['alerts', '/v2/alerts/import/csv', 'alerts-csv-file', 'set_number', '10294-1'],
];

for (const [name, path, field, key, number] of IMPORTS)
  test(`${name}: the import names every refused line`, async () => {
    const answer = {
      success: true,
      total: 3,
      added: 1,
      updated: 0,
      errors: 2,
      import_id: '77',
      results: [
        { [key]: number, action: 'added' },
        { [key]: number, row: 3, action: 'error', error: 'Preis «abc» ist keine Zahl.' },
        { [key]: 'zz-9', action: 'error', error: 'Diese Nummer gibt es nicht.' },
      ],
    };
    const { w, d } = await openUi({
      [path]: (/** @type {string} */ _u, /** @type {any} */ r) => (r?.method === 'POST' ? answer : ok),
    });
    try {
      await (name === 'alerts' ? view(w, name) : switchTab(w, name));
      assert.ok(await waitFor(() => d.getElementById(field)), 'the file field');
      Object.defineProperty(d.getElementById(field), 'files', {
        configurable: true,
        value: [new w.File(['x\n'], 'liste.csv')],
      });
      d.getElementById(field).dispatchEvent(new w.Event('change', { bubbles: true }));
      const open = () => d.getElementById('csv-result-modal')?.classList.contains('open');
      assert.ok(await waitFor(open), 'no dialog');
      const lines = [...d.querySelectorAll('#csvr-errors li')].map(li => li.textContent.trim());
      assert.deepEqual(lines, [
        `Zeile 3 · ${number}: Preis «abc» ist keine Zahl.`,
        'zz-9: Diese Nummer gibt es nicht.',
      ]);
      assert.match(d.getElementById('csvr-summary').textContent, /1 hinzugefügt, 0 aktualisiert, 2 Fehler/);
      const undo = () => d.querySelector('#toasts .toast-action');
      assert.equal(undo(), null, 'the undo would run out behind the dialog');
      d.getElementById('csvr-ok').click();
      assert.equal(open(), false, 'closed');
      assert.ok(await waitFor(undo), 'the undo is offered afterwards');
    } finally {
      w.close();
    }
  });
