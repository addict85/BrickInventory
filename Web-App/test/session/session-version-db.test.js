/**
 * An ended session does not come back: even if a running request
 * writes the deleted row back via upsert after the revocation of rights, it
 * no longer applies (users.session_version, src/account/session/sessionVersion.ts).
 * Real session store, real routes, real cookies; the writing back
 * is recreated by inserting the old row again.
 *
 * Counter-checks (measured 01.11.2026, each on its own):
 *   A  checkSessionVersion() always calls next() → red: “revocation of rights: the written-back administrator session no longer applies” and “end other windows: the own one stays, the other stays out”
 *   B  increaseSessionVersion() removed in endAllSessions (src/account/accesses/accessEnd.ts) → red:
 *      “revocation of rights: the written-back administrator session no longer applies”
 *   C  in routes/api/settings.ts the new version not written into the own
 *      session → red: “end other windows: the own one stays, the other stays out”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const express = require(path.join(ROOT, 'node_modules', 'express'));
const session = require(path.join(ROOT, 'node_modules', 'express-session'));
const { FunctionSessionStore } = require('../helpers/sources').buildAndRequire()(
  'src/account/session/functionStore.js',
);
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));

const NAMES = ['sv_chef', 'sv_second', 'sv_nutzer'];
const PW = 'sessionVersion-1';

test('ended sessions stay ended, even when written back', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  for (const n of NAMES) await db.run('DELETE FROM users WHERE username = $1', [n]);
  const hash = await bcrypt.hash(PW, 4);
  /** @type {Record<string, number>} */
  const id = {};
  for (const [n, admin] of /** @type {[string, boolean][]} */ ([
    ['sv_chef', true],
    ['sv_second', true],
    ['sv_nutzer', false],
  ]))
    id[n] = (
      await db.get(
        'INSERT INTO users (username,password_hash,is_admin,email_verified) VALUES ($1,$2,$3,true) RETURNING id',
        [n, hash, admin],
      )
    ).id;
  // Admins need a code generator; login and confirmation each take a recovery code.
  const { adminWithFactor } = require('../helpers/admin');
  /** @type {Record<string, string[]>} */
  const codes = {
    sv_chef: await adminWithFactor(_req, id.sv_chef),
    sv_second: await adminWithFactor(_req, id.sv_second),
  };

  const app = express();
  app.use(express.json());
  app.use(
    session({
      store: _req('src/account/session/sessionStore.js').hashSessionIds(new FunctionSessionStore(db.pool, 86400)),
      secret: process.env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
    }),
  );
  app.use(_req('src/account/http/sessionCheck.js').checkSessionVersion(require('../helpers/sources').testServices()));
  app.use(
    '/api/v2',
    _req('src/account/http/inbox.js').guardFor(require('../helpers/sources').testServices()).loginAtInbox,
  );
  app.use('/api/v2', require('../helpers/sources').routerFrom(_req, 'routes/api/index.js'));
  app.use('/api/v2/auth', require('../helpers/sources').routerFrom(_req, 'routes/auth.js'));
  const srv = app.listen(0);
  const basis = `http://localhost:${srv.address().port}`;

  /** @param {string} path @param {string | null} cookie */
  const callFn = (path, cookie, o = {}) =>
    fetch(basis + path, { ...o, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } });
  /** @param {string} name */
  const signIn = async name => {
    const r = await callFn('/api/v2/auth/login', null, {
      method: 'POST',
      body: JSON.stringify({ username: name, password: PW, without_token: true, code: codes[name]?.shift() }),
    });
    assert.equal(r.status, 200, await r.text());
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  // The table holds the hash of the id from the cookie (src/account/session/sessionStore.ts).
  /** @param {string} cookie */
  const sid = cookie =>
    _req('src/account/session/sessionStore.js').sessionDigest(
      decodeURIComponent(cookie.split('=')[1]).slice(2).split('.')[0],
    );
  /** @param {string} cookie */
  const row = async cookie => db.get('SELECT sid, sess, expire FROM user_sessions WHERE sid = $1', [sid(cookie)]);
  // What a request does that began before the deletion and saves afterwards.
  /** @param {{ sid: unknown; sess: unknown; expire: unknown; }} row */
  const writeBack = row =>
    db.run(
      'INSERT INTO user_sessions (sid, sess, expire) VALUES ($1,$2,$3) ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess',
      [row.sid, row.sess, row.expire],
    );
  /** @param {string} cookie */
  const signedIn = async cookie => (await (await callFn('/api/v2/auth/me', cookie)).json()).loggedIn === true;

  try {
    await t.test('revocation of rights: the written-back administrator session no longer applies', async () => {
      const chef = await signIn('sv_chef');
      const secondOne = await signIn('sv_second');
      assert.equal((await callFn('/api/v2/auth/users', secondOne)).status, 200, 'precondition: admin');
      const previous = await row(secondOne);
      assert.ok(previous, 'precondition: session row exists');

      const r = await callFn(`/api/v2/auth/users/${id.sv_second}/admin`, chef, {
        method: 'PUT',
        body: JSON.stringify({ is_admin: false, admin_password: PW, code: codes.sv_chef.shift() }),
      });
      assert.equal(r.status, 200, await r.text());
      // An admin's role is only revoked after the period: make it due and execute.
      await db.run(`UPDATE admin_takeovers SET effective_at = NOW() - INTERVAL '1 minute' WHERE target_id = $1`, [
        id.sv_second,
      ]);
      assert.equal(await _req('src/account/admin/adminActions.js').runDueTakeoversFrom(), 1);
      assert.equal(await row(secondOne), undefined, 'precondition: row deleted');
      await writeBack(previous);

      const afterwards = await callFn('/api/v2/auth/users', secondOne);
      assert.equal(afterwards.status, 401, 'the written-back admin session is no longer valid');
      assert.equal(await signedIn(secondOne), false);
      assert.equal(await row(secondOne), undefined, 'the old row is removed again on rejection');
      assert.equal(await signedIn(await signIn('sv_second')), true, 'logging in again works');
    });

    await t.test('end other windows: the own one stays, the other stays out', async () => {
      const a = await signIn('sv_nutzer');
      const b = await signIn('sv_nutzer');
      const oldB = await row(b);
      const r = await callFn('/api/v2/settings/sessions/end-others', a, {
        method: 'POST',
        body: JSON.stringify({ password: PW }),
      });
      assert.equal(r.status, 200, await r.text());
      await writeBack(oldB);
      assert.equal(await signedIn(b), false, 'the other window stays out');
      assert.equal(await signedIn(a), true, 'the own window stays logged in');
      assert.equal((await callFn('/api/v2/settings/tokens', a)).status, 200, 'the own window keeps working');
    });
  } finally {
    srv.close();
    for (const n of NAMES) await db.run('DELETE FROM users WHERE username = $1', [n]).catch(() => {});
    await db.pool.end();
  }
});
