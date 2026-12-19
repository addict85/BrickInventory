/**
 * Reading a large CSV import and unpacking the streams of a voucher PDF must not hold the event loop: the
 * CSV is parsed in pieces, the PDF streams are inflated in libuv's thread pool. Measured by a setImmediate
 * loop that counts its turns while the parse runs; a synchronous parse lets it turn only once.
 *
 * Counter-checks (18.12.2026, each alone):
 *   A  csvReadIn() back to `parse` from csv-parse/sync → red: “a large CSV …” (one turn)
 *   B  streamContent() back to zlib.inflateSync → red: “the streams of a PDF …” (one turn)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

const _req = require('../helpers/sources').buildAndRequire();
const { csvReadIn } = _req('src/contract/csvFormat.js');
const { pdfText } = _req('src/vouchers/pdfParsing.js');

/**
 * Runs `work` and counts how often a setImmediate loop got a turn meanwhile.
 * @template T
 * @param {() => Promise<T>} work
 * @returns {Promise<{ result: T, turns: number }>}
 */
async function turnsDuring(work) {
  let turns = 0,
    running = true;
  const spin = () => {
    if (!running) return;
    turns++;
    setImmediate(spin);
  };
  spin();
  try {
    return { result: await work(), turns };
  } finally {
    running = false;
  }
}

test('a large CSV is parsed in pieces, the event loop answers in between', async () => {
  const rows = 60_000;
  const text = `set_number,quantity\n${Array.from({ length: rows }, (_, i) => `${10_000 + i}-1,1`).join('\n')}\n`;
  const { result, turns } = await turnsDuring(() => csvReadIn(text));
  assert.equal(result.records.length, rows);
  assert.equal(result.records.at(-1).set_number, `${10_000 + rows - 1}-1`);
  assert.ok(turns > 2, `${turns} turn(s) of the event loop while parsing`);
});

test('the streams of a PDF are inflated beside the event loop', async () => {
  const content = zlib.deflateSync(Buffer.from('BT (Karte) Tj ET'));
  const parts = [Buffer.from('%PDF-1.4\n')];
  for (let i = 0; i < 20; i++)
    parts.push(
      Buffer.from(`${i + 1} 0 obj\n<< /Filter /FlateDecode >>\nstream\n`),
      content,
      Buffer.from('\nendstream\n'),
    );
  const { result, turns } = await turnsDuring(() => pdfText(Buffer.concat(parts)));
  assert.equal(String(result).split('\n').length, 20);
  assert.ok(turns > 2, `${turns} turn(s) of the event loop while unpacking`);
});
