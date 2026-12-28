/**
 * A client that leaves while the server still asks the database gives back what its request held: the slot of a gate,
 * the bytes booked for an upload and an event stream. 'close' has fired by then, so a listener registered after the
 * await never runs. The awaits are held here with table locks and a slot connection that answers on command.
 *
 * Counter-checks (each alone, then reverted):
 *   A  releaseOnClose() without the look at res.destroyed → red: all three “… is free again …” tests
 *   B  bookedUpload() without the comparison with the largest form → red: “an announcement no file can have …”
 *   C  openStream() with req.on('close', end) instead of releaseOnClose() → red: “the event stream …”
 *   D  the clientLeft() branch removed from logRouteError() → red: “an upload the client breaks off …” (a warning)
 *   E  the clientLeft() line removed from knownError() → red: the same (answered as a 500)
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData, testAccess, environment } = require('../helpers/sources');
const _req = buildAndRequire();
environment({ UPLOAD_QUOTA_MB: '3' });
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { shareAccountSlots, closeAccountSlots } = _req('src/http/accountLimit.js');
const { installLog } = _req('src/infra/log.js');
const { handleRouteError } = _req('src/http/httpResponse.js');
const { closeAllSse } = _req('src/http/sseRegistry.js');
const db = testData();

const MB = 1024 * 1024;
const PDF_HEAD =
  '--g\r\nContent-Disposition: form-data; name="file"; filename="g.pdf"\r\nContent-Type: application/pdf\r\n\r\n';

/** A request of [bytes] announced length (none: chunked) whose body never ends; [gone] resolves once the server has
 * seen the client leave. @param {import('node:http').Server} srv @param {string} base @param {string} target
 * @param {{ method?: string, bytes?: number }} [o] */
function open(srv, base, target, { method = 'GET', bytes } = {}) {
  /** @type {() => void} */
  let arrived = () => {};
  const atServer = new Promise(r => {
    arrived = () => r(undefined);
  });
  const gone = new Promise(r => {
    srv.once('request', (_q, res) => {
      res.once('close', () => r(undefined));
      arrived();
    });
  });
  const req = http.request(base + target, {
    method,
    headers: {
      ...(method === 'POST' ? { 'content-type': 'multipart/form-data; boundary=g' } : {}),
      ...(bytes ? { 'content-length': String(bytes) } : {}),
    },
  });
  /** @type {Promise<{ status: number | undefined, code?: string }>} */
  const answer = new Promise(r => {
    req.on('error', () => r({ status: undefined }));
    req.on('response', async res => {
      let text = '';
      for await (const part of res) text += part;
      r({ status: res.statusCode, code: JSON.parse(text).code });
    });
  });
  if (method === 'POST') req.write(PDF_HEAD);
  else req.end();
  const leave = () => {
    req.destroy();
    return gone;
  };
  return { atServer, answer, leave };
}

test('a client that leaves early', { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const name = `aborted_${process.pid}`;
  const uid = (await db.get("INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id", [name])).id;
  t.after(async () => {
    await closeAccountSlots();
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await testAccess()
      .notification.close()
      .catch(() => {}); // the opened stream listens to NOTIFY
    await db.pool.end().catch(() => {});
  });
  const { srv, base } = testServer(_req, { session: { userId: uid }, t });
  const voucherPdf = '/api/v2/vouchers/pdf';

  /** Runs [during] while every reader of [table] waits. @param {string} table @param {() => Promise<unknown>} during */
  const whileLocked = async (table, during) => {
    const c = await db.pool.connect();
    try {
      await c.query('BEGIN');
      await c.query(`LOCK TABLE ${table} IN ACCESS EXCLUSIVE MODE`);
      await during();
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  };
  /** Until [n] sessions wait for a lock. @param {number} n */
  const waiting = async n => {
    for (let i = 0; i < 400; i++) {
      const q = "SELECT count(*)::int AS n FROM pg_locks WHERE NOT granted AND locktype = 'relation'";
      if ((await db.get(q)).n >= n) return;
      await new Promise(r => setTimeout(r, 10));
    }
    assert.fail('no request reached the locked table');
  };
  /** A whole voucher upload that is no PDF: past the gates it ends in 4xx of the reader, never at a limit. */
  const upload = async () => {
    const fd = new FormData();
    fd.append('file', new Blob(['no pdf'], { type: 'application/pdf' }), 'g.pdf');
    const r = await fetch(base + voucherPdf, { method: 'POST', body: fd });
    return { status: r.status, code: (await r.json()).code };
  };
  const normal = await upload();

  await t.test('the slot of a gate is free again after an abort during the gate', async () => {
    /** @type {() => void} */
    let grant = () => {};
    const held = new Promise(r => {
      grant = () => r(undefined);
    });
    shareAccountSlots(async () => ({
      query: () => held.then(() => ({ rows: [{ ok: true }] })),
      on: () => {},
      end: async () => {},
    }));
    const r = open(srv, base, voucherPdf, { method: 'POST', bytes: MB });
    await r.atServer;
    await new Promise(done => setTimeout(done, 100));
    await r.leave();
    grant();
    await new Promise(done => setTimeout(done, 50));
    assert.deepEqual(await upload(), normal, 'the aborted upload still counts as running');
    await closeAccountSlots();
  });

  await t.test('the booked bytes are free again after an abort during the booking', async () => {
    await whileLocked('instructions', async () => {
      const r = open(srv, base, voucherPdf, { method: 'POST', bytes: 2.5 * MB });
      await r.atServer;
      await waiting(1);
      await r.leave();
    });
    await new Promise(done => setTimeout(done, 50));
    const second = open(srv, base, voucherPdf, { method: 'POST', bytes: 2 * MB });
    const early = await Promise.race([second.answer, new Promise(r => setTimeout(() => r(null), 300))]);
    assert.equal(early, null, `the aborted booking still counts: ${JSON.stringify(early)}`);
    await second.leave();
  });

  await t.test('the event stream is gone again after an abort before it opens', async () => {
    const job = `${Date.now()}-abcdef`;
    await db.run(
      "INSERT INTO jobs (type, user_id, dedupe_key, due_at) VALUES ('pdf', $1, $2, now() + interval '1 day')",
      [uid, `pdf:${job}`],
    );
    await whileLocked('jobs', async () => {
      const r = open(srv, base, `/api/v2/sets/partslist-pdf/stream/${job}`);
      await r.atServer;
      await waiting(1);
      await r.leave();
    });
    await new Promise(done => setTimeout(done, 100));
    assert.equal(closeAllSse(), 0);
  });

  await t.test('an upload the client breaks off is noted as an abort, not as a server error', async () => {
    /** @type {string[]} */
    const notes = [];
    /** @type {string[]} */
    const problems = [];
    const back = installLog({
      out: (/** @type {unknown} */ row) => notes.push(String(row)),
      err: (/** @type {unknown} */ row) => problems.push(String(row)),
      now: () => 0,
    });
    try {
      const r = open(srv, base, voucherPdf, { method: 'POST', bytes: MB });
      await r.atServer;
      await new Promise(done => setTimeout(done, 200)); // past the gates, multer is reading
      await r.leave();
      for (let i = 0; i < 100 && !notes.concat(problems).some(z => z.includes(voucherPdf)); i++)
        await new Promise(done => setTimeout(done, 10));
      assert.deepEqual(problems, []);
      assert.match(notes.join('\n'), /\[route-abort\] POST \/api\/v2\/vouchers\/pdf the client left/);
      // The status nobody reads any more: no server error either, while any other plain error stays one.
      /** @type {number[]} */
      const answered = [];
      const res = {
        headersSent: false,
        status(/** @type {number} */ c) {
          answered.push(c);
          return res;
        },
        json: () => res,
      };
      handleRouteError(res, new Error('Request aborted'));
      handleRouteError(res, new Error('Request aborted by the disk'));
      assert.deepEqual(answered, [400, 500]);
    } finally {
      back();
    }
  });

  await t.test('an announcement no file can have is refused before it is booked', async () => {
    const r = await open(srv, base, voucherPdf, { method: 'POST', bytes: 2_147_483_400 }).answer;
    assert.deepEqual(r, { status: 413, code: 'file_too_large' });
  });
});
