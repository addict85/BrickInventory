/**
 * «Fehler als CSV» of the set import is there to be corrected and read in again: the file carries everything
 * the original said about the failed sets, so that only the fault needs touching. Round trip through the
 * import's reader, its job (with a stand-in for the database) and the page's download.
 *
 * Counter-checks (02.01.2027):
 *   A  importRow() without `source` (only number and reason, as before) → red: “the corrected file keeps …”
 *      (quantity 1, no price)
 *   B  sourceOf() with the price as written instead of the one read → red: the same test (“1.299” is ambiguous)
 *   C  importRowOf() dropping the fields left over → red: the same test (the price reads back as 1)
 *   D  csvCell() without the apostrophe → red: “a field that looks like a formula …”
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { openUi, waitFor } = require('../helpers/ui');
const { buildAndRequire, DIST } = require('../helpers/sources');
const req = buildAndRequire();

/** Runs the job as the worker would; booking itself fails, as with a database gone.
 * @param {string} text @returns {Promise<Record<string, unknown>[]>} the results the status reports */
async function importResults(text) {
  const { setCsvRows } = req('src/sets/csvImport/csvImport.js');
  // Past req(): it would hand the job the real database.
  const { runSetCsvImport } = require(path.join(DIST, 'src/sets/csvImport/csvImportRun.js'));
  const { rows } = await setCsvRows(text, new Date(), 'CHF');
  /** @type {Record<string, unknown>[]} */
  let results = [];
  const jobTracking = {
    setImportProgress: async () => ({ results: /** @type {unknown[]} */ ([]), current: /** @type {null} */ (null) }),
    jobUpdate: async (/** @type {number} */ _id, /** @type {{ results?: string }} */ f) => {
      if (f.results) results = JSON.parse(f.results);
      return true;
    },
    reportJobStatus: async () => {},
  };
  const job = { ended: false, heartbeat: async () => true };
  await runSetCsvImport({ jobTracking, config: { csvRowDeadlineMs: 1000 } }, { user_id: 1, run: 'r', rows }, job);
  return results;
}

/** What the button hands out for these results. @param {Record<string, unknown>[]} results */
async function downloaded(results) {
  const { w, d } = await openUi({
    '/v2/sets/import/csv/status': {
      ...{ success: true, status: 'done', total: results.length, done: results.length, current: null },
      ...{ ok: 0, warn: 0, err: results.length, results, finished_at: new Date().toISOString() },
    },
  });
  try {
    const last = d.getElementById('last-import');
    assert.ok(await waitFor(() => !last.hidden), 'the last import in the menu');
    last.click();
    /** @type {Blob[]} */
    const files = [];
    let name = '';
    w.URL.createObjectURL = (/** @type {Blob} */ blob) => {
      files.push(blob);
      return 'blob:x';
    };
    w.URL.revokeObjectURL = () => {};
    w.HTMLAnchorElement.prototype.click = function () {
      name = this.download;
    };
    const button = d.getElementById('btn-failed-rows');
    assert.equal(button.hidden, false, 'the button is there for the last import, too');
    button.click();
    return { text: await files[0].text(), name };
  } finally {
    w.close();
  }
}

test('the corrected file keeps quantity, price, condition, date and missing parts', async () => {
  const results = await importResults(
    'Setnummer;Anzahl;Zustand;Gekauft am;missing_parts;Kaufpreis\n' +
      '10305-1;3;kaputt;15.01.2024;3001/4:2;1.299\n' +
      "10312-1;2;U;24.12.2023;;CHF 1'050\n" +
      '10330-1;1;N;;;49,90\n' +
      '10320-1;1;U;24.12.2023;;1;299.00\n',
  );
  assert.deepEqual(
    results.map(r => r.code),
    ['csv_condition_unknown', 'internal_error', 'internal_error', 'csv_too_many_fields'],
  );
  // The one that settles “1.299” in the first file was booked: the second file has no neighbour to tell.
  const { text, name } = await downloaded(results.filter(r => r.set_number !== '10330-1'));
  assert.equal(name, 'nicht-importierte-sets.csv');
  assert.match(text, /"row","error"\n/);
  assert.match(text, /"2","Zustand «kaputt»/, 'line and reason');

  const { setCsvRows } = req('src/sets/csvImport/csvImport.js');
  const { rows } = await setCsvRows(text.replace('"kaputt"', '"U"'), new Date(), 'CHF');
  const read = rows.map((/** @type {Record<string, unknown>} */ r) => [
    ...[r.sn, r.qty, r.purchasePrice, r.condition, r.acquiredAt, r.missing],
    /** @type {{ code?: string } | undefined} */ (r.error)?.code,
  ]);
  assert.deepEqual(read.slice(0, 2), [
    ['10305-1', 3, 1299, 'U', '2024-01-15', '3001/4:2', undefined],
    ['10312-1', 2, 1050, 'U', '2023-12-24', undefined, undefined],
  ]);
  assert.equal(read[2][6], 'csv_price_invalid', 'a price torn in two is refused again, not read as 1');
});

test('a field that looks like a formula is defused and reads back as it was', async () => {
  const results = await importResults('set_number,quantity\n=1+1,x\n');
  const { text } = await downloaded(results);
  assert.match(text, /^"'=1\+1"/m);
  const { setCsvRows } = req('src/sets/csvImport/csvImport.js');
  assert.equal((await setCsvRows(text, new Date())).rows[0].sn, '=1+1');
});
