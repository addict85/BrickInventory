/**
 * BrickInstructions image pages become a PDF in the job instruction_pdf: the fallback search only
 * queues it, the job writes each page to disk as it arrives, embeds them in a worker thread, renames
 * the finished file into place and leaves no work files behind.
 *
 * Counter-checks (each alone):
 *   A  in scrapeInstructionsFromFallback() enqueueImagePdf() replaced by `await buildInstructionPdf(k, …)`
 *      → red: “the fallback only queues the job” (the PDF already exists)
 *   B  inThread() in pdfDrawing.ts calls runJob() directly → red: “the pages are embedded in a worker thread”
 *   C  the `fs.promises.rm(pagesDir, …)` in buildInstructionPdf() removed → red: “no work files remain”
 *   D  fetchPages() stops after the first page (`break` after pages.push) → red: “one page per image”
 *   E  the instructionScansOn() check removed from brickinstructionsFund() or, alone, from
 *      buildInstructionPdf() → red: “switched off, as on a new installation …”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const threads = require('node:worker_threads');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const ROOT = path.join(__dirname, '..', '..');
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const sharp = require(path.join(ROOT, 'node_modules', 'sharp'));

const db = S.testData();
const SN = '79911-1';
const PAGES = 3;

/** A noisy JPEG: well above the 500 bytes below which a page counts as missing. @param {number} seed */
async function pageImage(seed) {
  const raw = Buffer.alloc(120 * 80 * 3);
  for (let i = 0; i < raw.length; i++) raw[i] = (i * 31 + seed * 17) % 251;
  return sharp(raw, { raw: { width: 120, height: 80, channels: 3 } })
    .jpeg({ quality: 95 })
    .toBuffer();
}

test('instruction pages become a PDF in their own job', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { INSTRUCTIONS_DIR } = _req('src/infra/appPaths.js');
  const target = path.join(INSTRUCTIONS_DIR, `${SN.replace(/[^a-z0-9-]/gi, '_')}_brickinstructions.pdf`);
  const leftovers = () =>
    fs.existsSync(INSTRUCTIONS_DIR)
      ? fs.readdirSync(INSTRUCTIONS_DIR).filter(f => f.startsWith(path.basename(target)) && f !== path.basename(target))
      : [];
  const clean = async () => {
    await db.run('DELETE FROM jobs WHERE dedupe_key = $1', [`instruction_pdf:${SN}`]);
    await db.run('DELETE FROM shared_instructions WHERE set_number = $1', [SN]);
    fs.rmSync(target, { force: true });
  };
  t.after(async () => {
    await clean().catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await clean();

  const images = await Promise.all(Array.from({ length: PAGES }, (_, i) => pageImage(i + 1)));
  /** @type {string[]} */
  const asked = [];
  S.testSources(t, {
    instructionImage: async (/** @type {string} */ url) => {
      asked.push(url);
      const page = Number(/\/(\d{3})\.jpg$/.exec(url)?.[1]);
      return page >= 1 && page <= PAGES ? { status: 200, buffer: images[page - 1] } : { status: 404, buffer: null };
    },
  });
  const ins = _req('src/instructions/instructions.js');

  await t.test(
    'switched off, as on a new installation: neither the search nor a queued job asks the site',
    async () => {
      assert.equal(await ins.scrapeInstructionsFromFallback(SN), 0);
      await ins.buildInstructionPdf({
        set_number: SN,
        base_url: 'https://lego.brickinstructions.com/instructions/79000/79911',
        page_url: 'https://lego.brickinstructions.com/lego_instructions/set/79911/',
      });
      assert.deepEqual(asked, []);
      assert.equal(fs.existsSync(target), false);
      await db.run(`INSERT INTO global_settings (key, value) VALUES ('brickinstructions_scans', '1')`);
    },
  );

  await t.test('the fallback only queues the job', async () => {
    assert.equal(await ins.scrapeInstructionsFromFallback(SN), 1);
    const job = await db.get('SELECT type, payload FROM jobs WHERE dedupe_key = $1', [`instruction_pdf:${SN}`]);
    assert.equal(job?.type, 'instruction_pdf');
    assert.equal(job.payload.set_number, SN);
    assert.match(job.payload.base_url, /^https:\/\/lego\.brickinstructions\.com\/instructions\//);
    assert.equal(fs.existsSync(target), false, 'nothing is built beside the request');
  });

  await t.test('the job builds the PDF in a worker thread from pages on disk', async () => {
    const job = await db.get('SELECT payload FROM jobs WHERE dedupe_key = $1', [`instruction_pdf:${SN}`]);
    /** @type {string[]} */
    const kinds = [];
    const Original = threads.Worker;
    threads.Worker = class extends Original {
      constructor(/** @type {any[]} */ ...args) {
        // @ts-expect-error the spread keeps the original signature
        super(...args);
        kinds.push(args[1]?.workerData?.kind);
      }
    };
    try {
      asked.length = 0;
      await ins.buildInstructionPdf(job.payload);
    } finally {
      threads.Worker = Original;
    }
    assert.deepEqual(kinds, ['image-pdf'], 'the pages are embedded in a worker thread');
    assert.equal(asked.length, PAGES + 1, 'the first missing page ends the instructions');
    const pdf = fs.readFileSync(target);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.equal((pdf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) ?? []).length, PAGES, 'one page per image');
    assert.deepEqual(leftovers(), [], 'no work files remain');
    const row = await db.get('SELECT local_path FROM shared_instructions WHERE set_number = $1', [SN]);
    assert.equal(row?.local_path, `/data/instructions/${path.basename(target)}`);
  });

  await t.test('without a first page the job writes nothing and cleans up', async () => {
    fs.rmSync(target, { force: true });
    S.testSources(t, { instructionImage: async () => ({ status: 404, buffer: /** @type {Buffer | null} */ (null) }) });
    await ins.buildInstructionPdf({
      set_number: SN,
      base_url: 'https://lego.brickinstructions.com/instructions/79000/79911',
      page_url: 'https://lego.brickinstructions.com/lego_instructions/set/79911/',
    });
    assert.equal(fs.existsSync(target), false);
    assert.deepEqual(leftovers(), [], 'no work files remain');
  });
});
