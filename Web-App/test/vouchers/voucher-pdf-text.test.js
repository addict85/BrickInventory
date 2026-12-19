/**
 * The voucher reader (src/vouchers/pdfParsing.ts) turns the text operators of a PDF into number, PIN,
 * amount and currency. Covered here: the escapes of literal strings, hex strings, TJ arrays, the
 * operators ' and ", broken operands, streams without a line break, and every notation of the amount.
 *
 * Counter-checks (19.12.2026, each alone):
 *   A  readLiteral without the `case 'n'` → “literal strings: escapes …” red
 *   B  readHex without padding an odd length → “hex strings …” red ('A' instead of 'A@')
 *   C  arrayOperand: `[` inside an array no longer breaks off → “TJ arrays …” red
 *   D  nextStream without the `skip` for `stream` inside a word → “a stream after the word …” red
 *   E  parseNumber treats three digits after one separator as decimals → “amount notations …” red
 *   F  the currency-first fallback removed → “the currency before the amount …” red
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { textOperators, pdfText, valuesFromPdf } = _req('src/vouchers/pdfParsing.js');

/** A PDF body with one uncompressed stream per content; the reader needs no xref. @param {string[]} contents */
const pdf = (...contents) =>
  Buffer.from(contents.map((c, i) => `${i + 1} 0 obj\nstream\n${c}\nendstream\nendobj\n`).join(''), 'latin1');

/** @param {string} s @returns {string[]} */
const texts = s => textOperators(s).map((/** @type {{ text: string }} */ o) => o.text);

test('literal strings: escapes, octal and line continuation', () => {
  const s = '(a\\nb\\r\\tc\\bd\\fe\\(x\\)\\\\ \\101\\\nz) Tj';
  assert.deepEqual(texts(s), ['a\nb\r\tc\bd\fe(x)\\ Az']);
  assert.deepEqual(texts('(nested (pair) inside) Tj'), ['nested (pair) inside']);
});

test('hex strings: pairs, blanks, odd length; a broken one is skipped', () => {
  assert.deepEqual(texts('<48656C6C6F> Tj'), ['Hello']);
  assert.deepEqual(texts('<41 42> Tj'), ['AB']);
  assert.deepEqual(texts('<414> Tj'), ['A@'], 'an odd length is padded with 0');
  assert.deepEqual(texts('<4G> Tj'), []);
  assert.deepEqual(texts('<</Length 5>> (x) Tj'), ['x'], 'a dictionary is no hex string');
});

test('TJ arrays: literals and hex in a row, spacing numbers dropped', () => {
  assert.deepEqual(textOperators('[(Hel) -20 <6C6F> (!)] TJ'), [{ from: 0, to: 25, op: 'TJ', text: 'Hello!' }]);
  assert.deepEqual(texts('[[(x)] TJ'), ['x'], 'an array inside an array starts over');
  assert.deepEqual(texts('[<4G>] TJ'), [], 'a broken hex string ends the array without text');
});

test('the operators \' and ", and operands without a text operator', () => {
  assert.deepEqual(
    textOperators(`(a) ' (b) " (c) Td`).map((/** @type {{ op: string, text: string }} */ o) => [o.op, o.text]),
    [
      ["'", 'a'],
      ['"', 'b'],
    ],
  );
});

test('a literal without end stops the lexer, the text before it stays', () => {
  assert.deepEqual(texts('(ok) Tj (abc'), ['ok']);
  assert.deepEqual(texts('(ok) Tj [(abc'), ['ok']);
});

test('a stream after the word "stream" without a line break; deflated and endless streams', async () => {
  const raw = Buffer.from('xstreamy\nstream\r\n(Hi) Tj\nendstream\n', 'latin1');
  assert.equal(await pdfText(raw), 'Hi');
  const packed = Buffer.concat([
    Buffer.from('stream\n', 'latin1'),
    zlib.deflateSync(Buffer.from('(Zip) Tj', 'latin1')),
    Buffer.from('\nendstream\n', 'latin1'),
  ]);
  assert.equal(await pdfText(packed), 'Zip');
  assert.equal(await pdfText(Buffer.from('stream\n(lost) Tj', 'latin1')), '', 'without endstream nothing is read');
});

test('amount notations: apostrophe, thousands, mixed separators, English phrasing', async () => {
  /** @param {string} line */
  const amountOf = async line => {
    const v = await valuesFromPdf(pdf(`(${line}) Tj`));
    return [v.amount, v.currency];
  };
  assert.deepEqual(await amountOf("Gutschein im Wert von 1'234.50 CHF"), [1234.5, 'CHF']);
  assert.deepEqual(await amountOf('value of 50,00 eur'), [50, 'EUR']);
  assert.deepEqual(await amountOf('1.234 CHF'), [1234, 'CHF'], 'three digits after one separator: thousands');
  assert.deepEqual(await amountOf('1.234,5 CHF'), [1234.5, 'CHF']);
  assert.deepEqual(
    await amountOf('1.234.567 CHF'),
    [1234567, 'CHF'],
    'several separators, three digits: all thousands',
  );
  assert.deepEqual(await amountOf('50 USD'), [50, 'USD']);
});

test('the currency before the amount, and no amount at all', async () => {
  assert.deepEqual(await valuesFromPdf(pdf('(Guthaben: CHF 25.00) Tj')), {
    number: null,
    pin: null,
    amount: 25,
    currency: 'CHF',
  });
  assert.deepEqual(
    await valuesFromPdf(pdf('(im Wert von , CHF) Tj')),
    { number: null, pin: null, amount: null, currency: 'CHF' },
    'a phrase without a readable number keeps its currency, the amount stays null',
  );
  assert.deepEqual(await valuesFromPdf(pdf('(Kein Betrag) Tj')), {
    number: null,
    pin: null,
    amount: null,
    currency: null,
  });
});

test('PIN by its word, number as the longest run of at least 13 digits', async () => {
  const v = await valuesFromPdf(
    pdf('(Karte 1234567890123) Tj', '(Nummer 12345678901234567) Tj', '(pin-98765) Tj', '(Hotline 0800123456) Tj'),
  );
  assert.equal(v.number, '12345678901234567');
  assert.equal(v.pin, '98765');
  assert.equal((await valuesFromPdf(pdf('(PIN: 1234) Tj'))).pin, '1234');
});
