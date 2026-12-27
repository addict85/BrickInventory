/**
 * An instruction PDF under /data/instructions/ reaches the own viewer (PDF.js, Range requests),
 * and a file the service cannot use never ends in a 500: PDF.js shows that as a bare
 * “Unexpected server response (500)”. The BrickInstructions build replaces a leftover file.
 *
 * Counter-checks (seen red on 05.12.2026, each alone):
 *   A  EACCES/EPERM removed from the codes in responseOnFileError (src/http/serveFile.ts)
 *      → red: “a file the service may not read answers 404, not 500” (500)
 *   B  `if (fs.existsSync(destPath)) return true;` put back at the start of the PDF build in
 *      src/instructions/instructions.ts → red: “the build replaces a leftover file” (old bytes stay)
 *   C  (07.12.2026) fileMissing() in src/http/serveFile.ts always in German → red: “a PDF not built yet
 *      answers 404 …” (“Datei nicht gefunden” for an English reader)
 *
 * REQUIRE_DB=1.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'anleitung-datei-'));
fs.writeFileSync(path.join(ROOT_DIR, 'package.json'), '{}');
process.env.APP_ROOT = ROOT_DIR;
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, testSources } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();

const NAME = `anl_datei_${process.pid}`;
const SN = `7${process.pid % 100000}-1`;
const INSTR = path.join(ROOT_DIR, 'data', 'instructions');
const PDF = `%PDF-1.4\n${'x'.repeat(4000)}\n%%EOF\n`;

test('instruction files under /data/instructions', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  // Off on a new installation (migration 0322).
  await db.run(
    `INSERT INTO global_settings (key, value) VALUES ('brickinstructions_scans', '1') ON CONFLICT DO NOTHING`,
  );
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, 'x', true, true) RETURNING id`,
      [NAME],
    )
  ).id;
  await db.run('INSERT INTO sets (user_id, set_number) VALUES ($1, $2)', [uid, SN]);
  await db.run('DELETE FROM shared_instructions WHERE set_number = $1', [SN]);
  fs.mkdirSync(INSTR, { recursive: true });
  // Traversable for another account, as /app/data is for brickinv.
  for (const d of [ROOT_DIR, path.join(ROOT_DIR, 'data'), INSTR]) fs.chmodSync(d, 0o755);

  const session = { userId: uid, isAdmin: false };
  const { base } = testServer(_req, { session, t });
  t.after(async () => {
    await db.run('DELETE FROM shared_instructions WHERE set_number = $1', [SN]).catch(() => {});
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
    fs.rmSync(ROOT_DIR, { recursive: true, force: true });
  });

  await t.test('a complete PDF answers 200, and a Range request 206', async () => {
    fs.writeFileSync(path.join(INSTR, `${SN}_1.pdf`), PDF);
    const whole = await fetch(`${base}/data/instructions/${SN}_1.pdf`);
    assert.equal(whole.status, 200);
    assert.equal(await whole.text(), PDF);
    const part = await fetch(`${base}/data/instructions/${SN}_1.pdf`, { headers: { Range: 'bytes=0-99' } });
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), `bytes 0-99/${PDF.length}`);
    assert.equal((await part.text()).length, 100);
  });

  await t.test('a PDF not built yet answers 404 in the reader’s language', async () => {
    const missing = async (/** @type {string} */ language) => {
      const r = await fetch(`${base}/data/instructions/${SN}_brickinstructions.pdf`, {
        headers: { Range: 'bytes=0-262143', 'Accept-Language': language },
      });
      return [r.status, await r.text()];
    };
    assert.deepEqual(await missing('de-CH'), [404, 'Datei nicht gefunden']);
    assert.deepEqual(await missing('en-GB,en;q=0.9'), [404, 'File not found']);
  });

  await t.test('a file the service may not read answers 404, not 500', async t2 => {
    // As in production: the file belongs to another uid (0600), the server runs as brickinv.
    // root reads everything, so the request runs with the effective uid of “nobody”.
    const file = path.join(INSTR, `${SN}_brickinstructions.pdf`);
    fs.writeFileSync(file, PDF, { mode: 0o600 });
    t2.after(() => fs.rmSync(file, { force: true }));
    const asRoot = process.geteuid?.() === 0;
    if (asRoot) /** @type {(id: number) => void} */ (process.seteuid)(65534);
    else fs.chmodSync(file, 0o000);
    let r;
    try {
      r = await fetch(`${base}/data/instructions/${SN}_brickinstructions.pdf`, {
        headers: { Range: 'bytes=0-262143' },
      });
    } finally {
      if (asRoot) /** @type {(id: number) => void} */ (process.seteuid)(0);
    }
    assert.equal(r.status, 404, await r.text());
  });

  await t.test('the build replaces a leftover file and leaves no partial file behind', async t2 => {
    const sharp = require('sharp');
    const page = await sharp({
      create: {
        width: 120,
        height: 80,
        channels: 3,
        background: '#808080',
        noise: { type: 'gaussian', mean: 128, sigma: 40 },
      },
    })
      .jpeg()
      .toBuffer();
    assert.ok(page.length > 500, 'the probe needs more than 500 bytes');
    testSources(t2, {
      instructionImage: async (/** @type {string} */ url) =>
        /\/001\.jpg$/.test(url) ? { status: 200, buffer: page } : { status: 404, buffer: Buffer.alloc(0) },
    });
    const file = path.join(INSTR, `${SN}_brickinstructions.pdf`);
    // Half written by an earlier run: it must not count as done.
    fs.writeFileSync(file, '%PDF-1.3\nabgebrochen');
    const { scrapeInstructionsFromFallback, buildInstructionPdf } = _req('src/instructions/instructions.js');
    assert.equal(await scrapeInstructionsFromFallback(SN), 1);
    // The fallback only queues the build (job instruction_pdf); here it runs as the jobs service would.
    const job = await db.get('SELECT payload FROM jobs WHERE dedupe_key = $1', [`instruction_pdf:${SN}`]);
    assert.ok(job, 'the build is queued');
    await buildInstructionPdf(job.payload);

    const row = await db.get('SELECT local_path FROM shared_instructions WHERE set_number = $1', [SN]);
    assert.equal(row?.local_path, `/data/instructions/${SN}_brickinstructions.pdf`);
    const built = fs.readFileSync(file);
    assert.match(built.subarray(-8).toString(), /%%EOF/, 'the build replaces a leftover file');
    assert.deepEqual(
      fs.readdirSync(INSTR).filter(f => f.endsWith('.part')),
      [],
    );
    const r = await fetch(base + row.local_path, { headers: { Range: 'bytes=0-4' } });
    assert.equal(r.status, 206);
    assert.equal(await r.text(), '%PDF-');
  });
});
