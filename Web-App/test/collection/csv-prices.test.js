/**
 * Prices, conditions and dates of an imported CSV file: every notation the forms accept is read, and what is
 * not certain is refused with its line instead of being booked as something else or dropped. Run on the set
 * import's row reader and on the shared reader the parts, minifigure and alert imports use.
 *
 * Counter-checks (each alone):
 *   A  amountReader() back to parseFloat(raw.replace(',', '.')) → red: “every notation …” (1'299.00 → 1)
 *      and “what is not certain …”
 *   B  the 'unclear' case of decimalSign() removed → red: “what is not certain …” (1.299 read) and
 *      “the other prices of the file …”
 *   C  csvCondition() returning null for an unknown word → red: “what is not certain …” (line 8)
 *   D  byColumn() without `overlong` → red: “an unquoted comma amount …” (price 1 booked)
 *   E  amountForCsv() as String(n) → red: “an exported price …” (1.299 becomes ambiguous)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const _req = require('../helpers/sources').buildAndRequire();
const { amountReader, amountForCsv } = _req('src/contract/csvValues.js');
const { setCsvRows } = _req('src/sets/csvImport/csvImport.js');

/** @param {string} text */
const codes = async text =>
  (await setCsvRows(text, new Date(), 'CHF')).rows.map(
    (/** @type {{ row: number, error?: { code: string }, purchasePrice: number | null }} */ r) =>
      `${r.row}:${r.error?.code ?? r.purchasePrice}`,
  );

test('every notation of the forms is read', () => {
  const read = amountReader([], { currency: 'CHF' });
  for (const [raw, amount] of [
    ["1'299.00", 1299],
    ['1’299.00', 1299],
    ['1 299,50', 1299.5],
    ['1.299,00', 1299],
    ['1,299.00', 1299],
    ['1.234.567', NaN],
    ['12.345,6', 12345.6],
    ["1'299", 1299],
    ['149,95', 149.95],
    ['149.95', 149.95],
    ['0.125', 0.125],
    ['1299.125', 1299.125],
    ['CHF 99.90', 99.9],
    ['99.90 CHF', 99.9],
    ['Fr. 99.90', 99.9],
    ['99.–', 99],
    ['99.-', 99],
    ['0', 0],
    ['', null],
    ['  ', null],
    [undefined, null],
  ])
    if (Number.isNaN(amount)) assert.throws(() => read(raw), { code: 'csv_price_too_high' });
    else assert.equal(read(raw), amount, String(raw));
  assert.equal(amountReader([], { currency: 'EUR' })('€ 12,50'), 12.5);
  assert.equal(amountReader([], { currency: 'CAD' })('$12.50'), 12.5);
});

test('what is not certain is refused with its line', async () => {
  assert.deepEqual(
    await codes(
      'set_number;quantity;purchase_price;condition;acquired_at\n' +
        '1-1;1;1.299;N;\n2-1;1;1,299;N;\n3-1;1;-5;N;\n4-1;1;abc;N;\n5-1;1;12,3,4;N;\n6-1;1;€ 5.00;N;\n' +
        '7-1;1;5.00;sealed;\n8-1;1;5.00;N;31.02.2026\n9-1;1;2000000;N;\n10-1;1;5.00;used;05.03.2026\n',
    ),
    // The file's own "5.00" says that its decimal sign is the point: 1.299 and 1,299 are certain there.
    [
      '2:1.299',
      '3:1299',
      '4:csv_price_negative',
      '5:csv_price_invalid',
      '6:csv_price_invalid',
      '7:csv_price_currency',
      '8:csv_condition_unknown',
      '9:csv_date_invalid',
      '10:csv_price_too_high',
      '11:5',
    ],
  );
});

test('the other prices of the file settle an ambiguous one, otherwise it is refused', async () => {
  const file = (/** @type {string[]} */ ...prices) =>
    `set_number;purchase_price\n${prices.map((p, i) => `${i + 1}-1;${p}`).join('\n')}\n`;
  assert.deepEqual(await codes(file('1.299')), ['2:csv_price_ambiguous']);
  assert.deepEqual(await codes(file('1.299', '79')), ['2:csv_price_ambiguous', '3:79']);
  assert.deepEqual(await codes(file('1.299', '149,95')), ['2:1299', '3:149.95']);
  assert.deepEqual(await codes(file('1.299', '149,95', '5.50')), ['2:csv_price_ambiguous', '3:149.95', '4:5.5']);
});

test('an unquoted comma amount in a comma file is refused instead of read as two fields', async () => {
  assert.deepEqual(await codes('set_number,quantity,purchase_price\n1-1,1,1,299.00\n2-1,1,"1,299.00"\n3-1,1,5,\n'), [
    '2:csv_too_many_fields',
    '3:1299',
    '4:5',
  ]);
});

test('an exported price reads back as itself, alone in its file', () => {
  for (const price of [0, 12.5, 99.9, 1.299, 0.1234, 1299, 12.345])
    assert.equal(amountReader([])(amountForCsv(price)), price, amountForCsv(price));
  assert.equal(amountForCsv(null), '');
});
