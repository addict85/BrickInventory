/**
 * PDF jobs against real routes: who owns a job, and how many may
 * someone start at the same time?
 *
 * Counter-check for the status stream (measured on 30.10.2026): reportStatus() removed in done()
 * (src/jobQueue/service.ts) → red: “the status stream reports the end immediately” (only the
 * 15-second fallback would have reported it).
 *
 * Counter-checks for the parts list (measured on 02.11.2026), each red: “the
 * parts list is checked …”: `eingabe: PdfInput` deleted from the contract;
 * in the route again `req.body` instead of PdfInput.parse()
 * („unbekannte Felder gehen in den Auftrag“); `.max(5000)` deleted
 * („zu viele Posten“ got 200).
 *
 * Counter-check for the language (12.12.2026): startPdfJob() leaves `language` out of the payload →
 * red: “the parts list is checked …” (the PDF would ignore the language of the request).
 *
 * Counter-check for the download (seen 02.12.2026): the unlink in deleteJob()
 * (src/instructions/pdf/pdfJobs.ts) removed → red: “the file stayed after delivery”.
 *
 * Prerequisite: test DB (contents are cleared!) via TEST_DATABASE_URL.
 * Without DB: skip.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { noDb } = require('../helpers/db');
const fs = require('node:fs/promises');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const { buildAndRequire, testData, testAccess } = require('../helpers/sources');
const _req = buildAndRequire();
const db = testData();
const express = require(path.join(ROOT, 'node_modules', 'express'));

test('PDF jobs belong to whoever ordered them', { concurrency: 1 }, async t => {
  try {
    await db.initSchema();
  } catch (e) {
    noDb(t, e);
    return;
  }

  {
    const c = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(c);
    } finally {
      c.release();
    }
  }
  const jobs = _req('src/instructions/pdf/pdfJobs.js');
  const { PDF_JOB_DIR } = _req('src/infra/appPaths.js');

  for (const name of ['pdf_a', 'pdf_b']) await db.run('DELETE FROM users WHERE username = $1', [name]);
  await db.run("INSERT INTO users (username,password_hash,email_verified) VALUES ('pdf_a','x',true)");
  await db.run("INSERT INTO users (username,password_hash,email_verified) VALUES ('pdf_b','x',true)");
  const idA = (await db.get("SELECT id FROM users WHERE username='pdf_a'")).id;
  const idB = (await db.get("SELECT id FROM users WHERE username='pdf_b'")).id;

  // Tokens lie HASHED in the table (src/account/deviceAuth/deviceToken.ts) — the plaintext path
  // was removed deliberately. The test therefore stores the hash and sends the
  // plaintext, exactly like a real client.
  const { tokenDigest } = _req('src/account/deviceAuth/deviceToken.js');
  /** @param {number} uid @param {string} label */
  const tokenFor = async (uid, label) => {
    const t = require('node:crypto').randomBytes(24).toString('hex');
    await db.run('INSERT INTO api_tokens (token, user_id, label, expires_at) VALUES ($1,$2,$3,NULL)', [
      tokenDigest(t),
      uid,
      label,
    ]);
    return t;
  };
  const tokA = await tokenFor(idA, 'test-a');
  const tokB = await tokenFor(idB, 'test-b');

  const app = express();
  // As in operation the body is read by the server's parser, not the router.
  app.use(express.json({ limit: '4mb' })); // like server.ts for this route
  app.use('/api/v2', require('../helpers/sources').routerFrom(_req, 'routes/api/pdf.js'));
  const srv = app.listen(0);
  const basis = `http://localhost:${srv.address().port}`;

  /** Create the job directly — the run itself would go to the network.
   * @param {string} jobId
   * @param {number} userId
   */
  async function jobPut(jobId, userId, status = 'done') {
    await db.run(
      `INSERT INTO jobs (type, user_id, dedupe_key, status, locked_by, deadline_at)
                  VALUES ('pdf', $2, $1, $3, CASE WHEN $3 = 'running' THEN 'test' END,
                          CASE WHEN $3 = 'running' THEN NOW() + INTERVAL '1 hour' END)`,
      [jobs.pdfKey(jobId), userId, status === 'done' ? 'done' : 'running'],
    );
    await fs.mkdir(PDF_JOB_DIR, { recursive: true });
    if (status === 'done') {
      await fs.writeFile(path.join(PDF_JOB_DIR, `${jobId}.pdf`), '%PDF-1.4 test');
    }
  }
  /** @param {string} path @param {string} token */
  const fetchIt = (path, token) =>
    fetch(`${basis}/api/v2/sets/partslist-pdf/${path}`, { headers: { Authorization: `Bearer ${token}` } });

  try {
    const jobA = jobs.newJobId(Date.now());
    await jobPut(jobA, idA);

    await t.test('the own job can be fetched', async () => {
      const s = await fetchIt(`status/${jobA}`, tokA);
      const body = await s.json();
      assert.equal(s.status, 200, JSON.stringify(body));
      assert.equal(body.status, 'done');
    });

    await t.test('a foreign job cannot — and with the same 404', async () => {
      const s = await fetchIt(`status/${jobA}`, tokB);
      assert.equal(s.status, 404, "a foreign job's status was readable");

      const d = await fetchIt(`download/${jobA}`, tokB);
      assert.equal(d.status, 404, 'fremdes PDF war herunterladbar');
      assert.doesNotMatch(await d.text(), /PDF/, 'the response contained PDF content');

      // Important: the failed attempt must not damage the job — the
      // download deletes the file after delivering it.
      const s2 = await fetchIt(`status/${jobA}`, tokA);
      assert.equal(s2.status, 200, 'the own job disappeared because of the foreign access');
    });

    await t.test('the own download delivers the file, then the job and its file are gone', async () => {
      const jobC = jobs.newJobId(Date.now());
      await jobPut(jobC, idA);
      const file = path.join(PDF_JOB_DIR, `${jobC}.pdf`);
      const d = await fetchIt(`download/${jobC}`, tokA);
      assert.equal(d.status, 200);
      assert.equal(await d.text(), '%PDF-1.4 test');
      const exists = () =>
        fs.access(file).then(
          () => true,
          () => false,
        );
      for (let i = 0; i < 50 && (await exists()); i++) await new Promise(r => setTimeout(r, 40));
      assert.equal(await exists(), false, 'the file stayed after delivery');
      assert.equal((await fetchIt(`status/${jobC}`, tokA)).status, 404, 'the job stayed after delivery');
    });

    await t.test('the cap applies at the third concurrent job', async () => {
      await db.run(`DELETE FROM jobs WHERE type = 'pdf'`);
      await jobPut(jobs.newJobId(Date.now()), idA, 'running');
      await jobPut(jobs.newJobId(Date.now()), idA, 'running');
      await jobPut(jobs.newJobId(Date.now()), idB, 'running'); // a foreign run does not count

      const r = await fetch(`${basis}/api/v2/sets/partslist-pdf`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({ sets: [], parts: [{ part_number: '3001', quantity: 1 }] }),
      });
      assert.equal(r.status, 429, `third job was accepted (${r.status})`);

      // The second user is not affected by it.
      const r2 = await fetch(`${basis}/api/v2/sets/partslist-pdf`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokB}`, 'content-type': 'application/json' },
        body: JSON.stringify({ sets: [], parts: [{ part_number: '3001', quantity: 1 }] }),
      });
      assert.equal(r2.status, 200, `a foreign cap slowed down the second user (${r2.status})`);
    });

    await t.test('expired runs do not lock anyone out permanently', async () => {
      await db.run(`DELETE FROM jobs WHERE type = 'pdf'`);
      const old1 = jobs.newJobId(Date.now()),
        old2 = jobs.newJobId(Date.now());
      await jobPut(old1, idA, 'running');
      await jobPut(old2, idA, 'running');
      // If a worker crashes in the middle of the run, the job stays at 'running'.
      await db.run(`UPDATE jobs SET created_at = NOW() - INTERVAL '1 day' WHERE dedupe_key = ANY($1)`, [
        [old1, old2].map(jobs.pdfKey),
      ]);
      const r = await fetch(`${basis}/api/v2/sets/partslist-pdf`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokA}`, 'content-type': 'application/json' },
        body: JSON.stringify({ sets: [], parts: [{ part_number: '3001', quantity: 1 }] }),
      });
      assert.equal(r.status, 200, 'a stuck run locks the user out forever');
    });

    await t.test('the status stream reports the end immediately', async () => {
      await db.run(`DELETE FROM jobs WHERE type = 'pdf'`);
      const job = jobs.newJobId(Date.now());
      await jobPut(job, idA, 'running');
      const ctrl = new AbortController();
      const r = await fetch(`${basis}/api/v2/sets/partslist-pdf/stream/${job}`, {
        headers: { Authorization: `Bearer ${tokA}` },
        signal: ctrl.signal,
      });
      assert.equal(r.status, 200);
      const reader = /** @type {ReadableStream<Uint8Array>} */ (r.body).getReader();
      const dec = new TextDecoder();
      let text = '';
      const start = Date.now();
      // The worker reports the end via erledigt(); the job here belongs to the claimer 'test'.
      const row = await db.get(`SELECT id FROM jobs WHERE dedupe_key = $1`, [jobs.pdfKey(job)]);
      setTimeout(
        () =>
          Object.assign({}, _req('src/jobQueue/jobs.js'), {
            ..._req('src/jobQueue/service.js'),
            ...require('../helpers/sources').testArea('jobQueue').jobs,
          }).done({ id: String(row.id), locked_by: 'test', type: 'pdf' }),
        300,
      );
      while (!text.includes('"done"') && Date.now() - start < 8000) {
        const { value, done } = await Promise.race([
          reader.read(),
          new Promise(f => setTimeout(() => f({ done: true }), 8000 - (Date.now() - start))),
        ]);
        if (done) break;
        text += dec.decode(value);
      }
      ctrl.abort();
      assert.match(text, /"done"/, `no end in the stream: ${text}`);
      assert.ok(Date.now() - start < 5000, `only after ${Date.now() - start} ms`);
    });

    await t.test('the parts list is checked before a job arises', async () => {
      await db.run(`DELETE FROM jobs WHERE type = 'pdf'`);
      const launch = (/** @type {unknown} */ reqBody) =>
        fetch(`${basis}/api/v2/sets/partslist-pdf`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokA}`,
            'content-type': 'application/json',
            'accept-language': 'en-GB,en',
          },
          body: JSON.stringify(reqBody),
        }).then(async r => ({ status: r.status, body: await r.json() }));
      const part = (more = {}) => ({ part_number: '3001', quantity: 2, color_id: 5, color_hex: 'C91A09', ...more });
      const wrong = {
        'zu viele Posten': { parts: Array.from({ length: 5001 }, () => part()) },
        'Menge 0': { parts: [part({ quantity: 0 })] },
        'Menge 10000': { parts: [part({ quantity: 10000 })] },
        'Menge als Unsinn': { parts: [part({ quantity: '2; DROP' })] },
        'zu lange Teilenummer': { parts: [part({ part_number: 'x'.repeat(65) })] },
        'zu langer Name': { parts: [part({ part_name: 'n'.repeat(501) })] },
        'Farbe als Text': { parts: [part({ color_hex: 'red);evil' })] },
        'parts kein Array': { parts: 'alles' },
        'Teil ohne Nummer': { parts: [{ quantity: 1 }] },
      };
      for (const [fall, reqBody] of Object.entries(wrong)) {
        const r = await launch(reqBody);
        assert.equal(r.status, 400, `${fall}: ${JSON.stringify(r.body).slice(0, 200)}`);
        assert.equal(r.body.code, 'input_invalid', fall);
      }
      assert.equal((await db.get(`SELECT count(*)::int n FROM jobs WHERE type = 'pdf'`)).n, 0, 'a job despite 400');

      const ok = await launch({
        sets: [{ set_number: '10001-1', name: 'Probe' }],
        parts: [part({ quantity: '12', evil: 'x'.repeat(10000) }), ...Array.from({ length: 4999 }, () => part())],
      });
      assert.equal(ok.status, 200, JSON.stringify(ok.body));
      const payload = (await db.get(`SELECT payload FROM jobs WHERE type = 'pdf'`)).payload;
      assert.equal(payload.parts.length, 5000);
      assert.equal(payload.parts[0].quantity, '12');
      assert.ok(!('evil' in payload.parts[0]), 'unknown fields go into the job');
      assert.equal(payload.language, 'en', 'the PDF would ignore the language of the request');
    });

    await t.test('the job identifier comes from cryptographic randomness', () => {
      const ids = new Set(Array.from({ length: 200 }, () => jobs.newJobId(Date.now())));
      assert.equal(ids.size, 200, 'identifiers repeat');
      for (const id of ids) assert.ok(jobs.validJobId(id), `own identifier is invalid: ${id}`);
      const randomPart = [...ids][0].split('-')[1];
      assert.match(randomPart, /^[0-9a-f]{12}$/, 'no 6-byte hex — does the identifier still come from Math.random()?');
    });
  } finally {
    srv.close();
    for (const f of await fs.readdir(PDF_JOB_DIR).catch(() => /** @type {string[]} */ ([]))) {
      await fs.unlink(path.join(PDF_JOB_DIR, f)).catch(() => {});
    }
    await db.run(`DELETE FROM jobs WHERE type = 'pdf'`).catch(() => {});
    await testAccess()
      .notification.close()
      .catch(() => {});
    await db.pool.end().catch(() => {});
  }
});
