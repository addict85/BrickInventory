/**
 * The expiry time of the session is written throttled.
 *
 * Counter-check (seen red): touchThrottle() removed from sessionInPostgres in startup/app.ts → red
 * “startup/app.ts: 20 writes for 20 requests”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const db = testData();
const { touchThrottle } = _req('src/account/session/sessionTouch.js');
const { sessionInPostgres } = _req('startup/app.js');
const { config } = _req('src/infra/config.js');
const express = require(path.join(ROOT, 'node_modules', 'express'));
const session = require(path.join(ROOT, 'node_modules', 'express-session'));
const { FunctionSessionStore } = require('../helpers/sources').buildAndRequire()(
  'src/account/session/functionStore.js',
);

/** @type {string[]} */
const seen = [];
let count = false;
const oldQuery = db.pool.query.bind(db.pool);
db.pool.query = (text, ...rest) => {
  if (count) seen.push(String(typeof text === 'string' ? text : text?.text || '').replace(/\s+/g, ' '));
  return oldQuery(text, ...rest);
};
/** @param {RegExp} pattern */
const howOften = pattern => seen.filter(q => pattern.test(q)).length;
const READ = /session_read\(/;
const WRITE = /session_extend\(/;

/** A server with a real session store; `deadline` controls the throttling.
 * @param {number | null} deadline
 * @param {object} [store]
 */
async function startServer(deadline, store) {
  const storage = new FunctionSessionStore(db.pool, 86400);
  if (deadline !== null) touchThrottle(storage, deadline, require('../helpers/sources').testServices().clock);
  const app = express();
  app.use(
    store ??
      session({
        store: storage,
        secret: process.env.SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        cookie: { httpOnly: true, sameSite: 'strict' },
      }),
  );
  app.get(
    '/anmelden',
    (/** @type {import('../helpers/server').TestRequest} */ req, /** @type {import('express').Response} */ res) => {
      req.session.userId = 990601;
      res.json({ ok: true });
    },
  );
  app.get(
    '/bild',
    (/** @type {import('../helpers/server').TestRequest} */ req, /** @type {import('express').Response} */ res) => {
      res.json({ uid: req.session?.userId ?? null });
    },
  );
  const srv = app.listen(0);
  return { srv, base: `http://localhost:${srv.address().port}` };
}

/** @param {string} base */
async function signIn(base) {
  const r = await fetch(base + '/anmelden');
  await r.text(); // the session only stands in the store after the last byte
  return (r.headers.get('set-cookie') || '').split(';')[0];
}

test('session: always read, written only every few minutes', async t => {
  try {
    await db.get('SELECT 1');
  } catch {
    return t.skip('no test database reachable');
  }

  const N = 20;
  const server = [];
  try {
    // ── 1. With throttling: N reads, ONE write ──────────────
    const a = await startServer(5 * 60 * 1000);
    server.push(a.srv);
    const keksA = await signIn(a.base);
    seen.length = 0;
    count = true;
    let last = null;
    for (let i = 0; i < N; i++) last = await (await fetch(a.base + '/bild', { headers: { cookie: keksA } })).json();
    count = false;

    assert.equal(howOften(READ), N, `it is read on every request — expected ${N}, counted ${howOften(READ)}`);
    // EXACTLY one, and both deviations are errors: more means the
    // throttling does not apply; ZERO means it throttles too much and the
    // expiry time is never carried along.
    assert.equal(
      howOften(WRITE),
      1,
      `${howOften(WRITE)} writes for ${N} requests — expected exactly 1 ` +
        `(more: the throttle does not work; none: it throttles too much)`,
    );

    // ── 2. The session lives on ─────────────────────────────────────────
    // Without this assertion „not writing at all any more" would be the best grade.
    assert.equal(last.uid, 990601, 'the session must stay valid across all requests');

    // ── 3. And the expiry time really stands in the database ──────────────
    const sid = decodeURIComponent(keksA.split('=')[1]).slice(2).split('.')[0];
    const row = await db.get('SELECT expire FROM user_sessions WHERE sid = $1', [sid]);
    assert.ok(row?.expire, 'the session row must carry an expiry time');
    assert.ok(
      new Date(row.expire).getTime() > Date.now(),
      'the expiry time must be in the future — otherwise the session is dead immediately',
    );

    // ── COUNTER-CHECK: without a period every request writes ───────────────────────
    // The same route with period 0. If the number stayed at 1 here too, the
    // saving above would come from something other than the throttling.
    const b = await startServer(0);
    server.push(b.srv);
    const keksB = await signIn(b.base);
    seen.length = 0;
    count = true;
    for (let i = 0; i < N; i++) await fetch(b.base + '/bild', { headers: { cookie: keksB } });
    count = false;
    assert.equal(
      howOften(WRITE),
      N,
      `counter-check: without a period there would have to be ${N} writes, counted ${howOften(WRITE)}`,
    );

    // ── 4. The store of startup/app.ts is throttled too ─────────────────
    const c = await startServer(
      null,
      sessionInPostgres(
        db.pool,
        process.env.SESSION_SECRET,
        config(),
        require('../helpers/sources').testServices().clock,
      ),
    );
    server.push(c.srv);
    const keksC = await signIn(c.base);
    seen.length = 0;
    count = true;
    for (let i = 0; i < N; i++) await fetch(c.base + '/bild', { headers: { cookie: keksC } });
    count = false;
    assert.equal(howOften(WRITE), 1, `startup/app.ts: ${howOften(WRITE)} writes for ${N} requests`);
  } finally {
    db.pool.query = oldQuery;
    for (const s of server) await new Promise(r => s.close(r));
    await db.run("DELETE FROM user_sessions WHERE sess::text LIKE '%990601%'").catch(() => {});
    await db.pool.end().catch(() => {});
  }
});
