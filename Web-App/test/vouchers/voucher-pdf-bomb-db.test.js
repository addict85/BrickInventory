/**
 * A voucher PDF must blow up neither memory nor computing time.
 *
 * Found at 8f4f9d3: 299 KB were unpacked to 300 MB (inflateSync without a
 * limit), and the lazy pattern `stream\r?\n([\s\S]*?)endstream` as well as the
 * text operator expression ran quadratically on open beginnings.
 *
 * ── Counter-checks (carried out, findings MEASURED) ────────────────────────────
 *
 *   a) without maxOutputLength → 1 red (15 MB unpacked, nothing thrown) and
 *      7 red (the bomb was stored with typed values, status 200)
 *   b) sum limit UNPACKED_MAX_BYTES switched off → 2 red
 *   c) stream count not counted → 3 red
 *   d) streams searched again via the lazy pattern → 4 red („stream ohne Ende: 7485 ms")
 *   e) text operators again via TEXT_OP_RE → 4 red („Literal ohne Ende:
 *      5850 ms") and 5 red (the nested parenthesis was missing)
 *   f) amount pattern again with `\s+`/`+?`/`\s*` → 4 red („Leerraum im Text: 2693 ms")
 *   g) font choice takes the first instead of the last Tf → 6 red
 *   h) route without the branch for PdfTooLarge → 7 red (status 200)
 *   i) upload limit again 20 MB → 8 red (2.5 MB were stored)
 *   J) limitDecoders() not called → red: “pdf-lib unpacks within the limit, whatever the filter or object”
 *   K) documentOf() without the replacement for an unreadable original → red: “a hostile original costs only itself”
 *   L) no memory limit in inPdfProcess() → red: “a document over its limits ends its process, not the server”
 *   M) fork() without the permission flags (`...SANDBOX`) → red: “code in the PDF process reaches no file and no
 *      network”
 *   N) (02.01.2027) asAccount() without its limit → red: “documents one account left behind …” (server_busy)
 *
 * Prerequisite for 7 and 8: test DB via TEST_DATABASE_URL. Without DB: skip,
 * unless REQUIRE_DB=1.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
// Before loading: appPaths computes DATA_DIR from APP_ROOT when reading in.
const SANDBOX = fs.mkdtempSync(path.join(os.tmpdir(), 'gutschein-bombe-'));
fs.mkdirSync(path.join(SANDBOX, 'data'), { recursive: true });
fs.writeFileSync(path.join(SANDBOX, 'package.json'), '{"name":"sandkasten"}');
process.env.APP_ROOT = SANDBOX;

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const db = testData();
const { pdfText, valuesFromPdf, PdfTooLarge, STREAM_MAX_BYTES, UNPACKED_MAX_BYTES, STREAMS_MAX } =
  _req('src/vouchers/pdfParsing.js');
const { testServer } = require('../helpers/server');

test.after(async () => {
  await db.pool.end().catch(() => {});
  fs.rmSync(SANDBOX, { recursive: true, force: true });
});

/** A PDF from raw stream contents — enough for pdfText.
 * @param {Buffer[]} streams
 */
function pdfFrom(streams) {
  /** @type {Buffer[]} */
  const parts = [Buffer.from('%PDF-1.4\n')];
  streams.forEach((s, i) => {
    parts.push(
      Buffer.from(`${i + 1} 0 obj\n<< /Length ${s.length} /Filter /FlateDecode >>\nstream\n`),
      s,
      Buffer.from('\nendstream\nendobj\n'),
    );
  });
  parts.push(Buffer.from('%%EOF\n'));
  return Buffer.concat(parts);
}

/** @param {() => unknown} f */
async function duration(f) {
  const t = process.hrtime.bigint();
  /** @type {unknown} */
  let error = null;
  try {
    await f();
  } catch (e) {
    error = e;
  }
  return { error, ms: Number(process.hrtime.bigint() - t) / 1e6 };
}

// Above the limit per stream, below the sum: case 1 checks the limit per stream.
const BOMBE = pdfFrom([zlib.deflateSync(Buffer.alloc(15 * 1024 * 1024))]);

test('1. a stream that unpacks beyond the limit is rejected', async () => {
  assert.ok(BOMBE.length < 100 * 1024, `Vorbedingung: Bombe wiegt ${BOMBE.length} Bytes`);
  const { error } = await duration(() => pdfText(BOMBE));
  assert.ok(error instanceof PdfTooLarge, `expected PdfTooLarge, got ${error}`);
});

test('2. many streams just below the limit add up', async () => {
  const fast = zlib.deflateSync(Buffer.alloc(STREAM_MAX_BYTES - 1024));
  const n = Math.ceil(UNPACKED_MAX_BYTES / STREAM_MAX_BYTES) + 1;
  const { error } = await duration(() => pdfText(pdfFrom(Array(n).fill(fast))));
  assert.ok(error instanceof PdfTooLarge, `${n} streams: expected PdfTooLarge, got ${error}`);
});

test('3. more streams than allowed are rejected', async () => {
  const small = zlib.deflateSync(Buffer.from('BT (x) Tj ET'));
  const { error } = await duration(() => pdfText(pdfFrom(Array(STREAMS_MAX + 1).fill(small))));
  assert.ok(error instanceof PdfTooLarge, `expected PdfTooLarge, got ${error}`);
  assert.equal(
    (await pdfText(pdfFrom(Array(10).fill(small)))).split('\n').length,
    10,
    'Ten small streams are allowed and are read',
  );
});

test('4. open beginnings cost no quadratic computing time', async () => {
  const n = 80000;
  const cases = {
    'stream ohne Ende': Buffer.from('%PDF-1.4\n' + 'stream\n'.repeat(n)),
    'Literal ohne Ende': Buffer.from('%PDF-1.4\nstream\n(' + '\\('.repeat(n) + '\nendstream'),
    'Feld ohne Ende': Buffer.from('%PDF-1.4\nstream\n[(' + '\\('.repeat(n) + ')\nendstream'),
    'Leerraum im Text': pdfFrom([Buffer.from('(im Wert von 1' + ' '.repeat(n) + ') Tj')]),
  };
  for (const [name, pdf] of Object.entries(cases)) {
    const { error, ms } = await duration(() => valuesFromPdf(pdf));
    assert.equal(error, null, `${name}: ${error}`);
    assert.ok(ms < 500, `${name}: ${ms.toFixed(0)} ms — reading is not linear`);
  }
});

/** A one-page PDF; `contents` is the page's /Contents, `extra` further objects.
 * @param {string} contents @param {[string, Buffer][]} extra dictionary and stream, objects 4 ff. */
function pagePdf(contents, extra) {
  /** @type {Buffer[]} */
  const parts = [
    Buffer.from(
      '%PDF-1.5\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
        `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contents} >>\nendobj\n`,
    ),
  ];
  extra.forEach(([dict, stream], i) => {
    parts.push(
      Buffer.from(`${i + 4} 0 obj\n<< ${dict} /Length ${stream.length} >>\nstream\n`),
      stream,
      Buffer.from('\nendstream\nendobj\n'),
    );
  });
  parts.push(Buffer.from('trailer << /Size 9 /Root 1 0 R >>\n%%EOF'));
  return Buffer.concat(parts);
}

const MB = 1024 * 1024;
const spaces = (/** @type {number} */ mb) => zlib.deflateSync(Buffer.alloc(mb * MB, 0x20), { level: 9 });
const CARD = Buffer.from('BT /F1 12 Tf (im Wert von 50 CHF:) Tj (6391001234567890123) Tj (PIN: 1234) Tj ET');
/** Two filters: pdfText() sees plain hex digits, only pdf-lib unpacks both. */
const chain = (/** @type {number} */ mb) =>
  pagePdf('[4 0 R 5 0 R]', [
    ['', CARD],
    ['/Filter [/ASCIIHexDecode /FlateDecode]', Buffer.from(spaces(mb).toString('hex') + '>')],
  ]);

test('pdf-lib unpacks within the limit, whatever the filter or object', async () => {
  const { readUploadedPdf } = _req('src/vouchers/pdfReader.js');
  const objects = Buffer.alloc(60 * MB, 0x20);
  objects.write('7 0 << /A 1 >>', 0, 'latin1');
  const objStm = zlib.deflateSync(objects, { level: 9 });
  const flate = (/** @type {string} */ type) => `/Type /${type} /N 1 /First 4 /Filter /FlateDecode`;
  /** @type {Record<string, Buffer>} */
  const cases = {
    'object stream': pagePdf('4 0 R', [
      ['', CARD],
      [flate('ObjStm'), objStm],
    ]),
    // Only pdf-lib's parser sees this one: hex digits to pdfText(), and names written with #.
    'object stream in a filter chain': pagePdf('4 0 R', [
      ['', CARD],
      [
        '/Type /ObjStm /N 1 /First 4 /F#69lter [/ASCIIHexDecode /Fl#61teDecode]',
        Buffer.from(objStm.toString('hex') + '>'),
      ],
    ]),
    'filter chain': chain(60),
    'one stream many times': pagePdf(`[${'4 0 R '.repeat(200)}]`, [
      ['/Filter [/ASCIIHexDecode /FlateDecode]', Buffer.from(spaces(1).toString('hex') + '>')],
    ]),
  };
  for (const [name, pdf] of Object.entries(cases)) {
    const before = process.memoryUsage().arrayBuffers;
    const r = await readUploadedPdf(pdf);
    assert.equal(r.kind, 'too_large', `${name}: ${JSON.stringify(r)}`);
    assert.ok(process.memoryUsage().arrayBuffers - before < 150 * MB, `${name}: too much memory`);
  }
  const fine = await readUploadedPdf(chain(1));
  assert.deepEqual([fine.kind, fine.single?.number], ['read', '6391001234567890123'], 'a small chain is a voucher');
});

test('a hostile original costs only itself', async () => {
  const { combineVouchers, readPageByPage } = _req('src/vouchers/pdfExport.js');
  const card = { pin: '1234', amount: 10, currency: 'CHF' };
  const { pdf, results } = await combineVouchers([
    { ...card, id: 1, number: '6391001234567890123', pdf: chain(60) },
    { ...card, id: 2, number: '6391001234567890124', pdf: Buffer.from('%PDF-1.4\n%%EOF\n') },
    { ...card, id: 3, number: '6391001234567890125', pdf: null },
  ]);
  assert.deepEqual(
    results.map((/** @type {{ kind: string }} */ r) => r.kind),
    ['unveraendert', 'unveraendert', 'erzeugt'],
  );
  assert.match(results[0].reason, /unpack.*drawn anew/);
  assert.equal((await readPageByPage(pdf)).length, 3, 'all three cards are in the export');
});

test('a document over its limits ends its process, not the server', async () => {
  const { inPdfProcess, LIMITS } = _req('src/vouchers/pdfProcess.js');
  const task = { kind: 'read', data: chain(1) };
  const set = { ...LIMITS, timeMs: { ...LIMITS.timeMs } };
  try {
    assert.equal((await inPdfProcess(1, task))?.kind, 'read');
    LIMITS.memoryKb = 10 * 1024;
    assert.equal(await inPdfProcess(1, task), null, 'memory');
    LIMITS.memoryKb = set.memoryKb;
    LIMITS.timeMs.read = 1;
    assert.equal(await inPdfProcess(1, task), null, 'time');
  } finally {
    Object.assign(LIMITS, set);
  }
  // Four at once: two run, the others wait their turn.
  const all = await Promise.all([1, 2, 3, 4].map(account => inPdfProcess(account, task)));
  assert.deepEqual(
    all.map(r => r?.kind),
    ['read', 'read', 'read', 'read'],
  );
});

test('documents one account left behind do not fill the line for the others', async () => {
  const { inPdfProcess } = _req('src/vouchers/pdfProcess.js');
  const task = { kind: 'read', data: chain(1) };
  // As after hanging up: nobody waits for the answers, the documents stay in line.
  const left = Array.from({ length: 30 }, () =>
    inPdfProcess(1, task).catch((/** @type {{ code: string }} */ e) => e.code),
  );
  assert.equal((await inPdfProcess(2, task))?.kind, 'read', 'another account gets its turn');
  const answers = await Promise.all(left);
  assert.equal(answers.filter(a => a === 'upload_running').length, 28);
  assert.equal((await inPdfProcess(1, task))?.kind, 'read', 'and afterwards so does the first');
});

test('code in the PDF process reaches no file and no network', async () => {
  const { inPdfProcess } = _req('src/vouchers/pdfProcess.js');
  const secret = path.join(SANDBOX, 'data', 'data_key');
  fs.writeFileSync(secret, 'geheim');
  // Stands for a document that took over the parser: loaded into the child before its own code, it tries what
  // injected code would try and reports in the child's place.
  const probe = `
    import fs from 'node:fs'; import net from 'node:net'; import { spawnSync } from 'node:child_process';
    const tried = f => { try { return String(f()); } catch (e) { return e.code; } };
    const denied = e => (process.send({ ok: true, result: { net: e.code,
      read: tried(() => fs.readFileSync(${JSON.stringify(secret)}, 'utf8')),
      write: tried(() => fs.writeFileSync(${JSON.stringify(`${secret}.new`)}, 'x')),
      run: tried(() => spawnSync('id').status) } }, () => process.exit(0)), new Promise(() => {}));
    try { await new Promise((_, no) => net.connect(9, '127.0.0.1').on('error', no)); } catch (e) { await denied(e); }`;
  process.execArgv.push(`--import=data:text/javascript,${encodeURIComponent(probe)}`);
  try {
    const seen = await inPdfProcess(1, { kind: 'read', data: Buffer.from('%PDF-1.4\n%%EOF\n') });
    const no = 'ERR_ACCESS_DENIED';
    assert.deepEqual(seen, { net: no, read: no, write: no, run: no });
  } finally {
    process.execArgv.pop();
  }
});

test('5. valid text operators are still read', async () => {
  const content =
    'BT /F1 14 Tf 60 700 Td [(Ihre LEGO-Geschenkkarte im Wert von )-20(400 CHF:)] TJ\n' +
    '0 -20 Td (5045076374450011166) Tj <50494E3A2035323235> Tj\n' +
    "(Karte \\(neu\\) \\061) ' (Geschenk (Ostern)) Tj <</MCID 0>> BDC ET";
  const text = await pdfText(pdfFrom([zlib.deflateSync(Buffer.from(content, 'latin1'))]));
  assert.deepEqual(text.split('\n'), [
    'Ihre LEGO-Geschenkkarte im Wert von 400 CHF:',
    '5045076374450011166',
    'PIN: 5225',
    'Karte (neu) 1',
    'Geschenk (Ostern)',
  ]);
  assert.deepEqual(
    await valuesFromPdf(pdfFrom([Buffer.from(content, 'latin1')])),
    { number: '5045076374450011166', pin: '5225', amount: 400, currency: 'CHF' },
    'uncompressed as well',
  );
});

/** Two fonts, one with its own encoding; `content` chooses them via Tf.
 * @param {string} content
 */
async function twoFonts(content) {
  const PL = require('@cantoo/pdf-lib');
  const doc = await PL.PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const ctx = doc.context;
  const own = ctx.obj({
    Type: 'Font',
    Subtype: 'TrueType',
    BaseFont: 'Sonderbar',
    Encoding: ctx.obj({ Type: 'Encoding', Differences: ctx.obj([48, PL.PDFName.of('five')]) }),
  });
  const sicher = ctx.obj({ Type: 'Font', Subtype: 'Type1', BaseFont: 'Helvetica', Encoding: 'WinAnsiEncoding' });
  page.node.set(
    PL.PDFName.of('Resources'),
    ctx.obj({
      Font: ctx.obj({ F1: ctx.register(sicher), F9: ctx.register(own) }),
    }),
  );
  page.node.set(
    PL.PDFName.of('Contents'),
    ctx.register(PL.PDFRawStream.of(ctx.obj({ Length: content.length }), Buffer.from(content, 'latin1'))),
  );
  return Buffer.from(await doc.save());
}

test('6. when replacing, the last font BEFORE the operator counts', async () => {
  const { replaceAmount } = _req('src/vouchers/pdfExport.js');
  const rest = 'BT /F1 12 Tf (5045076374450011166) Tj (PIN: 5225) Tj ET\n';
  const uncertain = await replaceAmount(
    await twoFonts('BT /F1 12 Tf (Karte) Tj /F9 14 Tf (im Wert von 400 CHF:) Tj ET\n' + rest),
    250,
  );
  assert.equal(uncertain.data, null, 'The amount in the custom encoding was replaced');
  assert.equal(uncertain.rejected, 1);

  const sicher = await replaceAmount(
    await twoFonts('BT /F9 14 Tf (Karte) Tj /F1 12 Tf (im Wert von 400 CHF:) Tj ET\n' + rest),
    250,
  );
  assert.ok(sicher.data, `WinAnsi rejected: ${sicher.reason}`);
  assert.equal((await valuesFromPdf(sicher.data)).amount, 250);
});

test('voucher upload: bomb and oversize do not get into storage', { concurrency: 1 }, async t => {
  try {
    await db.get('SELECT 1');
  } catch (e) {
    noDb(t, e);
    return;
  }
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  const c = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(c);
  } finally {
    c.release();
  }
  // As db-grants after the migration service: db/base.sql carries no grants.
  require('../helpers/app-role').grantsAsInProduction();
  await db.run(`INSERT INTO users (username,password_hash) VALUES ('haupt','x')`);
  const uid = (await db.get(`SELECT id FROM users WHERE username='haupt'`)).id;
  const srv = testServer(_req, { session: { userId: uid }, t });

  // With typed values: the route then also stores an unreadable PDF.
  /** @param {Buffer} pdf @param {string} number */
  async function uploadIt(pdf, number) {
    const fd = new FormData();
    fd.append(
      'file',
      new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (pdf)], { type: 'application/pdf' }),
      'gutschein.pdf',
    );
    fd.append('number', number);
    fd.append('pin', '1234');
    fd.append('amount', '50');
    fd.append('currency', 'CHF');
    const r = await fetch(`${srv.base}/api/v2/vouchers/pdf`, { method: 'POST', body: fd });
    const number_search = _req('src/vouchers/repository/vouchers.js').numberSearch(uid, number);
    const row = await db.get('SELECT id FROM vouchers WHERE user_id=$1 AND number_search=$2', [uid, number_search]);
    return { status: r.status, body: await r.json().catch(() => ({})), row };
  }

  await t.test('7. a decompression bomb is rejected even with typed-in values', async () => {
    const r = await uploadIt(BOMBE, '5045076374450099991');
    assert.equal(r.status, 422, `Status ${r.status}: ${JSON.stringify(r.body)}`);
    assert.equal(r.body.code, 'pdf_unreadable');
    assert.equal(r.row, undefined, 'The voucher was created anyway');
  });

  await t.test('8. a PDF over 2 MB is not accepted', async () => {
    const large = Buffer.concat([
      Buffer.from('%PDF-1.4\n%'),
      Buffer.alloc(2.5 * 1024 * 1024, 0x41),
      Buffer.from('\n%%EOF\n'),
    ]);
    const r = await uploadIt(large, '5045076374450099992');
    assert.ok(r.status >= 400, `Status ${r.status}: ${JSON.stringify(r.body)}`);
    assert.equal(r.row, undefined, 'The voucher was created anyway');

    const small = await uploadIt(Buffer.from('%PDF-1.4\n%%EOF\n'), '5045076374450099993');
    assert.ok(small.status < 300, `kleines PDF: ${small.status} ${JSON.stringify(small.body)}`);
    assert.ok(small.row, 'precondition: with typed values a small PDF is stored');
  });
});
