/**
 * The CSV layer of every import and export (src/contract/csvFormat.ts): defused formulas and quoting on the
 * way out, the apostrophe removed on the way back, dates in three notations, the separator guessed from the
 * header, blank rows counted as skipped, and the report the UIs show. Without a server.
 *
 * Counter-checks (19.12.2026, each alone):
 *   A  defuse() without the plain-number exception → red “export: formulas defused …” ('-5 quoted)
 *   B  csvDate without the real-date probe → red “dates: ISO …” (31.02. accepted)
 *   C  the delimiter always ',' → red “read in: BOM, semicolon …”
 *   D  rowsList without the bound of ten → red “skipped rows …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const C = _req('src/contract/csvFormat.js');
const { csvSharedInput, amountReader } = _req('src/contract/csvValues.js');

test('export: formulas defused, separators and quotes quoted', () => {
  const csv = C.toCsv(
    ['a', 'b'],
    [
      { a: '=1+2', b: 'x,y' },
      { a: null, b: '-5' },
      { a: 'say "hi"', b: '\tTab' },
      { a: '＝SUM(A1)', b: 'a;b' },
    ],
  );
  assert.equal(csv, 'a,b\r\n\'=1+2,"x,y"\r\n,-5\r\n"say ""hi""","\'\tTab"\r\n\'＝SUM(A1),"a;b"\r\n');
  assert.equal(C.defusingUndo(5), 5);
  assert.equal(C.defusingUndo("'=x"), '=x');
  assert.equal(C.defusingUndo("'abc"), "'abc", 'an apostrophe before plain text belongs to it');
  assert.equal(C.defusingUndo("'"), "'");
});

test('dates: ISO, dd.mm.yyyy, dd/mm/yy, and nothing that does not exist', () => {
  for (const [raw, want] of /** @type {[unknown, string | null][]} */ ([
    ['', null],
    [null, null],
    ['2024-02-03', '2024-02-03'],
    ['3.2.2024', '2024-02-03'],
    ['03/02/24', '2024-02-03'],
    ['1.1.85', '1985-01-01'],
    ['31.02.2024', null],
    ['32.1.2024', null],
    ['0.1.2024', null],
    ['1.13.2024', null],
    ['gestern', null],
  ]))
    assert.equal(C.csvDate(raw), want, String(raw));
});

test('read in: BOM, semicolon, a dangerous column, blank rows as skipped', async () => {
  const r = await C.csvReadIn('\uFEFFname;__proto__;qty\nA;x;1\n;;\nB;y;2\n');
  assert.equal(r.delimiter, ';');
  assert.deepEqual(r.records, [
    { name: 'A', qty: '1' },
    { name: 'B', qty: '2' },
  ]);
  assert.deepEqual(r.rows, [2, 4]);
  assert.deepEqual(r.skipped, [3]);
  assert.equal(Object.getPrototypeOf(r.records[0]), Object.prototype, 'no column writes the prototype');
  const comma = await C.csvReadIn('a,b\n1,2\n');
  assert.equal(comma.delimiter, ',');
  assert.deepEqual(comma.records, [{ a: '1', b: '2' }]);
  assert.deepEqual(await C.csvReadIn(''), {
    header: [],
    records: [],
    delimiter: ',',
    skipped: [],
    rows: [],
    overlong: new Map(),
  });
  const own = await C.csvRowsFromRequest("name\n'=SUM(A1)\n", 'parts');
  assert.deepEqual(own.records, [{ name: "'=SUM(A1)" }]);
  assert.deepEqual(own.cleaned, [{ name: '=SUM(A1)' }], 'the own export reads back unchanged');
});

test('skipped rows, German headers and the import report', () => {
  assert.equal(C.rowsList([1, 2]), '1, 2');
  assert.equal(C.rowsList([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), '1, 2, 3, 4, 5, 6, 7, 8, 9, 10, …');
  assert.equal(C.skippedHint([]), null);
  assert.equal(C.skippedHint([3, 5], 'en'), '2 row(s) skipped (row 3, 5)');
  assert.equal(C.csvAny({ a: '', b: 'x' }, 'a', 'b'), '');
  assert.equal(C.csvFirst({ a: '', b: 'x' }, 'a', 'b'), 'x');
  assert.equal(C.csvAny({}, 'a'), undefined);
  assert.deepEqual(
    csvSharedInput(
      { Anzahl: '2', Preis: '1.5', erfassungsdatum: '3.2.2024', zustand: ' u ' },
      amountReader([]),
      new Date(),
    ),
    {
      quantity: 2,
      unit_price: 1.5,
      acquired_at: '2024-02-03',
      condition: 'U',
    },
  );
  assert.deepEqual(csvSharedInput({}, amountReader([]), new Date()), {
    quantity: 1,
    unit_price: null,
    acquired_at: null,
    condition: null,
  });
  const base = { added: 1, updated: 0, errors: 0, records: [{}, {}], results: /** @type {unknown[]} */ ([]) };
  assert.deepEqual(C.csvImportReport({ ...base, skipped: [] }), {
    added: 1,
    updated: 0,
    errors: 0,
    total: 2,
    results: [],
    skipped: undefined,
    skipped_hint: undefined,
  });
  const withSkipped = C.csvImportReport({ ...base, skipped: [4], hint: C.skippedHint([4]) });
  assert.equal(withSkipped.skipped, 1);
  assert.match(withSkipped.skipped_hint, /\b4\b/);
});
