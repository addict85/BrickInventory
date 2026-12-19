/**
 * The parts-list PDF speaks the language of the request that ordered it: English for an English
 * client, German otherwise and for a job queued before the language field existed. That the route puts
 * the language into the job is checked in pdf-jobs-db.test.js.
 *
 * Counter-checks (measured 12.12.2026, each alone):
 *   A  pdfTexts() always German → red: “an English request gets an English PDF”
 *   B  the thread drops `language` from workerData → red: “an English request gets an English PDF”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const _req = require('../helpers/sources').buildAndRequire();
const { drawPdfInThread } = _req('src/instructions/pdf/pdfDrawing.js');

/** The text pdfkit wrote: hex strings of the inflated content streams, decoded as WinAnsi. */
function pdfText(/** @type {Buffer} */ pdf) {
  const raw = pdf.toString('latin1');
  let out = '';
  for (const m of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let body;
    try {
      body = zlib.inflateSync(Buffer.from(m[1] ?? '', 'latin1')).toString('latin1');
    } catch {
      // Image streams are not deflated text; they hold no words to look for.
      continue;
    }
    for (const tj of body.matchAll(/\[([^\]]*)\]\s*TJ/g))
      out += `${[...(tj[1] ?? '').matchAll(/<([0-9a-fA-F]*)>/g)].map(h => Buffer.from(h[1] ?? '', 'hex').toString('latin1')).join('')} `;
  }
  return out;
}

const parts = [
  {
    part_number: '3001',
    part_name: 'Brick 2 x 4',
    color_id: 5,
    color_name: 'Red',
    color_hex: 'C91A09',
    quantity: 1200,
  },
  {
    part_number: '3003',
    part_name: 'Brick 2 x 2',
    color_id: /** @type {null} */ (null),
    color_name: /** @type {null} */ (null),
    quantity: 3,
  },
];

async function draw(/** @type {any} */ t, /** @type {string | undefined} */ language) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdf-language-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'list.pdf');
  await drawPdfInThread([{ set_number: '10333-1' }], parts, target, language);
  return pdfText(fs.readFileSync(target));
}

test('an English request gets an English PDF', async t => {
  const text = await draw(t, 'en');
  for (const word of ['Build list', '2 part types', '1,203 parts in total', '(No colour)', 'Number', 'Qty', 'Page 1'])
    assert.ok(text.includes(word), `“${word}” missing in: ${text}`);
  assert.doesNotMatch(text, /Bauliste|Seite/);
});

test('without a language (a job from before) the PDF stays German', async t => {
  const text = await draw(t, undefined);
  for (const word of ['Bauliste', '2 Teiletypen', '203 Teile total', '(Keine Farbe)', 'Bezeichnung', 'Seite 1'])
    assert.ok(text.includes(word), `“${word}” missing in: ${text}`);
});
