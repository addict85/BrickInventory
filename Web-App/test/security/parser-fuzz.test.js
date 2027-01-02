/**
 * Mutation fuzzing of the three readers of foreign files, with a fixed seed and a fixed budget each:
 * BrickLink wanted XML (readWantedList), the CSV imports (setCsvRows, csvRowsFromRequest) and the voucher
 * PDF (valuesFromPdf, readUploadedPdf). Every input costs at most 2.5 s of CPU time and fails, if at all, only with a
 * domain error the client is told about (DomainError, PdfTooLarge), never with a crash of the parser.
 * Hand-picked worst cases (open tags, unclosed quotes, thousands of `stream`) run before the random ones.
 * A failing input is printed with its seed and round, so the same run can be repeated.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  the try/catch around csvReadIn() in csvRowsFromRequest() removed → red: “CSV imports …” (the parser's
 *      `CSV_QUOTE_NOT_CLOSED` escapes)
 *   A  (02.01.2027, in CPU time) between() in src/wanted/wantedParser.ts back to a lazy
 *      `<ITEM>([\s\S]*?)</ITEM>` → red: “wanted XML …” (the open-tag worst case takes longer than the limit)
 * Counter-checks (planned, verify in test phase):
 *   C  STREAMS_MAX check removed from pdfText() → red: “voucher PDF …” (the many-streams case over the limit)
 *   D  the catch in readUploadedPdf() removed → red: “voucher PDF …” (pdf-lib's parse error escapes)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');

const _req = require('../helpers/sources').buildAndRequire();
const { readWantedList } = _req('src/wanted/wantedParser.js');
const { csvRowsFromRequest } = _req('src/contract/csvFormat.js');
const { setCsvRows } = _req('src/sets/csvImport/csvImport.js');
const { valuesFromPdf, PdfTooLarge } = _req('src/vouchers/pdfParsing.js');
const { readUploadedPdf } = _req('src/vouchers/pdfReader.js');
const { DomainError } = _req('src/infra/errorTexts.js');

const SEED = 0x5eed2026;
/** CPU time of this process, all its threads: on a busy machine the clock also counts what the others do. */
const cpuMs = () => {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
};
/** Only against a reader that never comes back; the clock decides nothing else here. */
const HANGS_AFTER = 300_000;
/** Per target: as many rounds as fit, at most this much CPU time and this many. */
const BUDGET_MS = 8000;
const ROUNDS_MAX = 400;
// Measured alone at most 450 ms (a PDF of 40,000 characters).
// Coverage counters (test-run.js --coverage) slow pdf-lib's byte-by-byte scan of a broken object by an order
// of magnitude; the limit still separates a slow input from a runaway one there.
const PER_INPUT_MS = process.env.NODE_V8_COVERAGE ? 12_500 : 2500;

/** mulberry32: small, fast and the same on every machine. @param {number} seed */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {() => number} r @param {number} n */
const below = (r, n) => Math.floor(r() * n);

/**
 * One mutated copy of `seed`: flip, insert a token, cut, repeat a slice or append noise, one to four times.
 * @param {() => number} r @param {string} seed @param {string[]} tokens
 */
function mutate(r, seed, tokens) {
  let s = seed;
  for (let i = 0, n = 1 + below(r, 4); i < n; i++) {
    const at = below(r, s.length + 1);
    switch (below(r, 6)) {
      case 0:
        s = s.slice(0, at) + String.fromCharCode(below(r, 256)) + s.slice(at + 1);
        break;
      case 1:
        s = s.slice(0, at) + tokens[below(r, tokens.length)] + s.slice(at);
        break;
      case 2:
        s = s.slice(0, at);
        break;
      case 3: {
        const len = 1 + below(r, 40);
        s = s.slice(0, at) + s.slice(at, at + len).repeat(1 + below(r, 2000)) + s.slice(at);
        break;
      }
      case 4:
        s += Array.from({ length: below(r, 200) }, () => String.fromCharCode(below(r, 0x3000))).join('');
        break;
      default:
        s = s.slice(0, at) + tokens[below(r, tokens.length)].repeat(1 + below(r, 5000)) + s.slice(at);
    }
  }
  return s;
}

/**
 * Runs `inputs` then random mutations through `read`; collects what took too long or threw the wrong error.
 * @param {string} name
 * @param {(input: string) => Promise<unknown>} read
 * @param {{ seed: string, tokens: string[], worst: string[], allowed: (e: unknown) => boolean }} o
 */
async function fuzz(name, read, o) {
  const r = random(SEED);
  /** @type {string[]} */
  const problems = [];
  const start = cpuMs();
  let rounds = 0;
  for (const input of o.worst) await one(input, 'worst case');
  while (rounds < ROUNDS_MAX && cpuMs() - start < BUDGET_MS)
    await one(mutate(r, o.seed, o.tokens), `round ${++rounds}`);

  /** @param {string} input @param {string} where */
  async function one(input, where) {
    const t0 = cpuMs();
    try {
      await read(input);
    } catch (e) {
      if (!o.allowed(e))
        problems.push(
          `${name} seed ${SEED} ${where}: ${String(e).slice(0, 200)} — input ${JSON.stringify(input.slice(0, 120))}`,
        );
    }
    const ms = cpuMs() - t0;
    if (ms > PER_INPUT_MS)
      problems.push(`${name} seed ${SEED} ${where}: ${Math.round(ms)} ms of CPU time for ${input.length} characters`);
  }
  return { problems, rounds };
}

const WANTED = `<INVENTORY>
<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>3001</ITEMID><COLOR>5</COLOR><MINQTY>4</MINQTY><CONDITION>N</CONDITION></ITEM>
<ITEM><ITEMTYPE>S</ITEMTYPE><ITEMID>75192-1</ITEMID><MAXPRICE>-1.0000</MAXPRICE><REMARKS><![CDATA[a &amp; b]]></REMARKS></ITEM>
<ITEM><ITEMTYPE>M</ITEMTYPE><ITEMID>sw0001a</ITEMID><CONDITION>X</CONDITION><NOTIFY>N</NOTIFY></ITEM>
</INVENTORY>`;

test('wanted XML: only results, within 2.5 s of CPU time each', { timeout: HANGS_AFTER }, async () => {
  const { problems, rounds } = await fuzz('wanted XML', async x => readWantedList(x), {
    seed: WANTED,
    tokens: ['<ITEM>', '</ITEM>', '<ITEMID>', '<![CDATA[', ']]>', '&#x110000;', '&#0;', '&amp;', '<', '>', '&'],
    worst: [
      '<ITEM>'.repeat(150_000),
      `<ITEM><ITEMID>${'<![CDATA['.repeat(50_000)}`,
      `<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>${'&#65;'.repeat(100_000)}</ITEMID></ITEM>`,
      '<'.repeat(200_000),
    ],
    // The reader never throws: a list that is nine tenths usable arrives nine tenths complete.
    allowed: () => false,
  });
  assert.ok(rounds > 20, `only ${rounds} rounds`);
  assert.deepEqual(problems, []);
});

const CSV =
  'set_number;quantity;purchase_price;condition;acquired_at\n75192-1;1;650;N;01.02.2024\n"10294-1";2;"679,99";U;2024-03-05\n';

test('CSV imports: only domain errors, within 2.5 s of CPU time each', { timeout: HANGS_AFTER }, async () => {
  const tokens = ['"', '""', ';', ',', '\n', '\r', '\uFEFF', '__proto__', '=cmd', '\t', '\0'];
  const worst = [
    `${'"'.repeat(100_000)}`,
    `set_number\n"${'x'.repeat(200_000)}`,
    `${';'.repeat(50_000)}\n${';'.repeat(50_000)}`,
    `__proto__,constructor\n1,2\n`,
    '\n'.repeat(100_000),
  ];
  const allowed = (/** @type {unknown} */ e) => e instanceof DomainError;
  for (const [name, read] of /** @type {const} */ ([
    ['set CSV', (/** @type {string} */ x) => setCsvRows(x, new Date())],
    ['wanted and figure CSV', (/** @type {string} */ x) => csvRowsFromRequest(x, 'wanted')],
  ])) {
    const { problems, rounds } = await fuzz(name, read, { seed: CSV, tokens, worst, allowed });
    assert.ok(rounds > 20, `${name}: only ${rounds} rounds`);
    assert.deepEqual(problems, []);
  }
});

/** A small PDF whose one content stream is deflated, as LEGO's vouchers are. */
function voucherPdf() {
  const content = zlib.deflateSync(
    Buffer.from('BT /F1 12 Tf 10 10 Td (Gutschein im Wert von 50 CHF) Tj (PIN: 4711) Tj (5045076374450029876) Tj ET'),
  );
  return (
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]/Contents 4 0 R>>endobj\n' +
    `4 0 obj<</Length ${content.length}/Filter/FlateDecode>>stream\n${content.toString('latin1')}\nendstream\nendobj\n` +
    'trailer<</Root 1 0 R>>\n%%EOF\n'
  );
}

test('voucher PDF: only domain errors, within 2.5 s of CPU time each', { timeout: HANGS_AFTER }, async () => {
  const seed = voucherPdf();
  // The seed is a readable voucher: the fuzzing starts from a file the reader understands.
  assert.equal((await valuesFromPdf(Buffer.from(seed, 'latin1'))).pin, '4711');
  const tokens = ['stream\n', 'endstream', 'stream\r\n', '(', ')', '\\', 'Tj', 'TJ', '[', ']', 'BT', 'ET', '%%EOF'];
  const worst = [
    'stream\n'.repeat(5000),
    `stream\n${'('.repeat(200_000)}endstream`,
    `stream\n${'\\'.repeat(200_000)}endstream`,
    `stream\n${zlib.deflateSync(Buffer.alloc(30 * 1024 * 1024)).toString('latin1')}endstream`,
  ];
  const latin = (/** @type {string} */ x) => Buffer.from(x, 'latin1');
  const values = await fuzz('valuesFromPdf', x => valuesFromPdf(latin(x)), {
    seed,
    tokens,
    worst,
    allowed: e => e instanceof PdfTooLarge,
  });
  // The upload path never throws: what it cannot read becomes a kind of result.
  const upload = await fuzz('readUploadedPdf', x => readUploadedPdf(latin(x)), {
    seed,
    tokens,
    worst,
    allowed: () => false,
  });
  for (const { rounds } of [values, upload]) assert.ok(rounds > 20, `only ${rounds} rounds`);
  assert.deepEqual([...values.problems, ...upload.problems], []);
});
