/**
 * Dates from CSV files (csvDate in src/contract/csvFormat.ts): day before month, ISO unchanged,
 * two-digit years, impossible dates rejected.
 *
 * Counter-checks (08.12.2026):
 *   A  day and month swapped in csvDate() → red: “day first, not month”, “two-digit years”,
 *      “impossible dates are rejected”, “every CSV import normalizes the date”
 *   B  the check against a real date removed → red: “impossible dates are rejected” and
 *      “every CSV import normalizes the date”
 *   C  every two-digit year as 20xx → red: “two-digit years”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
// src/contract/csvFormat is TypeScript; since the conversion the loadable .js lives
// in dist/ and no longer next to the source. buildAndRequire() builds when needed
// and resolves to there.
const { csvDate } = require('../helpers/sources').buildAndRequire()('src/contract/csvFormat.js');

test('day first, not month', () => {
  assert.equal(csvDate('05.03.2026'), '2026-03-05', '5 March, not 3 May');
  assert.equal(csvDate('25.12.2025'), '2025-12-25');
  assert.equal(csvDate('05/03/2026'), '2026-03-05', 'with a slash too');
  // Exactly the case that used to lead to an error: day > 12
  assert.equal(csvDate('31.12.2025'), '2025-12-31');
});

test('ISO stays ISO', () => {
  // The own export format — it must not be reinterpreted as day-first.
  assert.equal(csvDate('2026-03-05'), '2026-03-05');
  assert.equal(csvDate('2026-03-05T10:20:30.000Z'), '2026-03-05', 'a time stamp counts by its day');
  assert.equal(csvDate('2026-02-31'), null, 'an impossible ISO date too');
});

test('two-digit years', () => {
  assert.equal(csvDate('05.03.26'), '2026-03-05');
  assert.equal(csvDate('05.03.99'), '1999-03-05');
});

test('impossible dates are rejected', () => {
  // A check for 1–31 alone would let 31 February through; Date silently rolls it
  // into March.
  assert.equal(csvDate('31.02.2026'), null);
  assert.equal(csvDate('29.02.2025'), null, '2025 is not a leap year');
  assert.equal(csvDate('29.02.2024'), '2024-02-29', '2024 is');
  assert.equal(csvDate('00.03.2026'), null);
  assert.equal(csvDate('05.13.2026'), null);
});

test('empty and unusable inputs yield null', () => {
  for (const v of ['', '   ', 'abc', null, undefined]) {
    assert.equal(csvDate(v), null, `${JSON.stringify(v)} must result in null`);
  }
});

// Every import is checked, not an enumerated list: an import that is in
// no list is otherwise checked by nobody.

/**
 * Every CSV import runs through csvDate — not only the ones someone thought of.
 *
 * Counter-check (29.10.2026): csvDate omitted in setCsvRows → red.
 */
test('every CSV import normalizes the date', async () => {
  const _req = require('../helpers/sources').buildAndRequire();
  const { setCsvRows } = _req('src/sets/csvImport/csvImport.js');
  const { csvSharedInput, amountReader } = _req('src/contract/csvValues.js');
  const price = amountReader([]);
  const { rows } = await setCsvRows('set_number;acquired_at\n10001-1;01.02.2026\n', new Date());
  assert.equal(rows[0].acquiredAt, '2026-02-01', 'Sets: 01.02.2026 is 1 February');
  assert.equal(
    csvSharedInput({ acquired_at: '01.02.2026' }, price, new Date()).acquired_at,
    '2026-02-01',
    'Parts and minifigs: 01.02.2026 is 1 February',
  );
  assert.throws(
    () => csvSharedInput({ erfassungsdatum: '31.02.2026' }, price, new Date()),
    { code: 'csv_date_invalid' },
    'an impossible date is refused, not booked as today and not passed to the database',
  );
});
