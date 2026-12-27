/**
 * A voucher PDF with too many pages is rejected before it is read
 * page by page; reading happens in a process of its own. Per account at most
 * one voucher PDF and a limited number of uploads and event streams run
 * at the same time — a second account is not affected by it.
 *
 * Counter-checks (measured on 04.11.2026, one change each, reverted afterwards):
 *   A  MAX_PAGES query deleted in readUploadedPdf() → red:
 *      “250 pages: 422 with an understandable message” (the stack is read)
 *   B  voucherFromPdf() calls readUploadedPdf() directly → red: “reading happens
 *      in a process of its own”
 *   C  accountLimit('voucherPdf') deleted on POST /vouchers/pdf → red:
 *      “a second voucher PDF of the same account does not wait”
 *   D  the release on 'close' deleted in accountLimit() → red: “… after
 *      the end it works again”
 *   E  accountLimit('strom') deleted on the CSV stream → red: “at most six
 *      event streams per account”
 *   F  the release on 'finish' deleted in accountLimit() → red: “the
 *      slot is free as soon as the response is handed over”
 *   G  POST /vouchers/pdf reserves without the account → red: “voucher PDFs count towards the account's quota”
 *
 * REQUIRE_DB=1.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { until } = require('../helpers/time');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData, testAccess } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const db = testData();
const { testServer } = require('../helpers/server');
const { PDFDocument } = require(path.join(ROOT, 'node_modules', '@cantoo/pdf-lib'));

/** @param {number} pages */
async function pdfWith(pages) {
  const d = await PDFDocument.create();
  for (let i = 0; i < pages; i++) d.addPage([200, 200]);
  return Buffer.from(await d.save());
}

/** @param {string} base @param {Buffer} data */
async function uploadIt(base, data) {
  const fd = new FormData();
  fd.append('file', new Blob([/** @type {Uint8Array<ArrayBuffer>} */ (data)], { type: 'application/pdf' }), 'g.pdf');
  const r = await fetch(`${base}/api/v2/vouchers/pdf`, {
    method: 'POST',
    headers: { 'accept-language': 'de' },
    body: fd,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

/** An upload whose body only ends on call: it holds its slot.
 * @param {string} base
 */
function hangingUpload(base) {
  const u = new URL(`${base}/api/v2/vouchers/pdf`);
  const maxSize = 'xyzgrenze';
  const req = http.request({
    host: u.hostname,
    port: u.port,
    path: u.pathname,
    method: 'POST',
    headers: { 'content-type': `multipart/form-data; boundary=${maxSize}` },
  });
  const response = new Promise(done =>
    req.on('response', r => {
      r.resume();
      r.on('end', () => done(r.statusCode));
    }),
  );
  req.on('error', () => {});
  req.write(
    `--${maxSize}\r\nContent-Disposition: form-data; name="file"; filename="g.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4\n`,
  );
  return { response, end: () => req.end(`\r\n--${maxSize}--\r\n`) };
}

test('per-account limits on upload', { concurrency: 1, timeout: 120_000 }, async t => {
  try {
    await db.get('SELECT 1');
  } catch (e) {
    noDb(t, e);
    return;
  }
  await db.initSchema();
  {
    const c = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(c);
    } finally {
      c.release();
    }
  }
  /** @param {string} name */
  const fresh = async name => {
    await db.run('DELETE FROM users WHERE username = $1', [name]);
    return (await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [name])).id;
  };
  const A = await fresh(`schranke_a_${process.pid}`),
    B = await fresh(`schranke_b_${process.pid}`);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[A, B]]);
    await testAccess()
      .notification.close()
      .catch(() => {}); // the CSV stream listens to NOTIFY
    await db.pool.end().catch(() => {});
  });
  /** @param {number} uid */
  const server = uid => testServer(_req, { session: { userId: uid }, t });
  const a = server(A),
    b = server(B);

  await t.test('250 pages: 422 with an understandable message', async () => {
    const r = await uploadIt(a.base, await pdfWith(250));
    assert.equal(r.status, 422, JSON.stringify(r.body));
    assert.equal(r.body.code, 'pdf_too_many_pages');
    assert.match(r.body.error, /250 Seiten, höchstens 200/);
    assert.equal((await db.get('SELECT count(*)::int AS n FROM vouchers WHERE user_id = $1', [A])).n, 0);
  });

  await t.test('reading happens in a process of its own', async () => {
    const cp = require('node:child_process');
    const real = cp.fork;
    /** @type {NodeJS.ProcessEnv[]} */
    const started = [];
    cp.fork = /** @type {typeof cp.fork} */ (
      (
        /** @type {string} */ file,
        /** @type {string[]} */ args,
        /** @type {import('node:child_process').ForkOptions} */ o,
      ) => {
        started.push(o.env ?? {});
        return real(file, args, o);
      }
    );
    try {
      const r = await uploadIt(a.base, await pdfWith(3));
      assert.equal(r.status, 422, JSON.stringify(r.body));
    } finally {
      cp.fork = real;
    }
    assert.equal(started.length, 1);
    assert.equal(started[0]?.DATABASE_URL, undefined, 'the child gets no secrets');
  });

  await t.test('a second voucher PDF of the same account does not wait', async () => {
    const firstOne = hangingUpload(a.base);
    try {
      await new Promise(r => setTimeout(r, 200));
      const secondOne = await uploadIt(a.base, await pdfWith(1));
      assert.equal(secondOne.status, 429, JSON.stringify(secondOne.body));
      assert.equal(secondOne.body.code, 'upload_running');
      const foreign = await uploadIt(b.base, await pdfWith(1));
      assert.notEqual(foreign.status, 429, 'another account is not affected');
    } finally {
      firstOne.end(); // otherwise closing the server waits for it
      await firstOne.response;
    }
  });

  await t.test('… after the end it works again', async () => {
    const r = await uploadIt(a.base, await pdfWith(1));
    assert.notEqual(r.status, 429, JSON.stringify(r.body));
  });

  await t.test("voucher PDFs count towards the account's quota", async () => {
    const quota = _req('src/infra/config.js').config().uploadQuotaMb * 1024 * 1024;
    const card = await fetch(`${a.base}/api/v2/vouchers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ number: '6391001234567890123', pin: '1234', amount: 5, currency: 'CHF' }),
    });
    assert.equal(card.status, 200, await card.text());
    await db.run('UPDATE vouchers SET pdf_bytes = $2 WHERE user_id = $1', [A, quota]);
    const own = await uploadIt(a.base, await pdfWith(1));
    assert.equal(own.status, 413, JSON.stringify(own.body));
    assert.equal(own.body.code, 'upload_quota_full');
    assert.equal((await uploadIt(b.base, await pdfWith(1))).status, 422, 'another account has its own quota');
    await db.run('DELETE FROM vouchers WHERE user_id = $1', [A]);
  });

  await t.test('at most six event streams per account', async () => {
    /** @type {import('node:http').IncomingMessage[]} */
    const open = [];
    const stream = () =>
      new Promise(done => {
        const req = http.get(`${a.base}/api/v2/sets/import/csv/stream`, r => {
          open.push(r);
          done(r.statusCode);
          r.resume();
        });
        req.on('error', () => done(0));
      });
    try {
      const statuses = [];
      for (let i = 0; i < 7; i++) statuses.push(await stream());
      assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200, 429]);
      for (const r of open) r.destroy();
      assert.ok(await until(async () => (await stream()) === 200, 3000), 'closed streams free their slot');
    } finally {
      for (const r of open) r.destroy();
    }
  });
});

// A client that sends the next file immediately after the response arrived in the
// full run before 'close' and got 429. Here without network so that it does not depend on the timing.
test('the slot is free as soon as the response is handed over', async () => {
  const { EventEmitter } = require('node:events');
  const { accountGate: accountLimit } = _req('src/account/http/requestLimits.js');
  const limit = accountLimit('voucherPdf');
  const request = async () => {
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      status(/** @type {number} */ c) {
        this.statusCode = c;
        return this;
      },
      json() {
        return this;
      },
      setHeader() {},
      getHeader() {},
      headersSent: false,
    });
    let next = false;
    /** @type {unknown} */
    let refused = null;
    // The gate asks the shared counter first (async); a full slot throws instead of calling next.
    await limit(
      { session: { userId: 987654 }, headers: {}, get: () => /** @type {undefined} */ (undefined) },
      res,
      () => {
        next = true;
      },
    ).catch((/** @type {unknown} */ e) => {
      refused = e;
    });
    return { res, next, refused };
  };
  const first = await request();
  assert.equal(first.next, true);
  first.res.emit('finish');
  const second = await request();
  assert.equal(second.next, true, `second file rejected (${String(second.refused)})`);
  second.res.emit('finish');
});
