/**
 * Browser sessions in the device list: every session of the account with its device ("Firefox ·
 * Windows"), this one marked; a foreign one ends on its own and stays out even when a running
 * request writes its row back; the own session and other accounts' sessions cannot be ended here.
 * Real session store, real routes, real cookies.
 *
 * Counter-checks (measured 01.12.2026, each alone):
 *   A  device no longer stored in establishSession() → red: “the list shows every session …”
 *      (device null)
 *   B  increaseSessionVersion() removed in endBrowserSession() → red: “… and stays out when
 *      written back”
 *   C  in endBrowserSession() the `s.sid !== ownHash` check removed → red: “the own session
 *      cannot be ended here”
 *   D  in sessionsOfAccount() the userId condition removed → red: “another account sees and
 *      ends nothing”
 *   E  the other sessions not moved to the new version in endSessionRow() → red: “… the other
 *      window stays signed in”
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

const S = require('../helpers/sources');
const _req = S.buildAndRequire();
/** @type {{ an: string, kind: string, name: unknown }[]} */
const sent = [];
S.replaceServices('mail', {
  mailConfigured: async () => true,
  mailAccountNotice: async (
    /** @type {string} */ an,
    /** @type {string} */ _name,
    /** @type {string} */ kind,
    /** @type {{ passkey?: unknown }} */ o,
  ) => {
    sent.push({ an, kind, name: o.passkey });
    return { success: true };
  },
});
const { dataOrSkip } = require('../helpers/db');
const db = S.testData();
const express = require(path.join(ROOT, 'node_modules', 'express'));
const session = require(path.join(ROOT, 'node_modules', 'express-session'));
const { FunctionSessionStore } = require('../helpers/sources').buildAndRequire()(
  'src/account/session/functionStore.js',
);
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));

const NAMES = [`bs_anna_${process.pid}`, `bs_ben_${process.pid}`];
const PW = 'Browsersitzung-1';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0';
const SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

test('browser sessions in the device list', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [NAMES]);
  const hash = await bcrypt.hash(PW, 4);
  const ids = [];
  for (const n of NAMES)
    ids.push(
      (
        await db.get(
          'INSERT INTO users (username, email, password_hash, email_verified) VALUES ($1,$2,$3,true) RETURNING id',
          [n, `${n}@example.org`, hash],
        )
      ).id,
    );

  const services = S.testServices();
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
  app.use(_req('src/account/http/sessionCheck.js').checkSessionVersion(services));
  app.use('/api/v2', _req('src/account/http/inbox.js').guardFor(services).loginAtInbox);
  app.use('/api/v2', S.routerFrom(_req, 'routes/api/index.js'));
  app.use('/api/v2/auth', S.routerFrom(_req, 'routes/auth.js'));
  const srv = app.listen(0);
  const base = `http://localhost:${srv.address().port}`;

  /** @param {string} route @param {string} cookie */
  const call = (route, cookie, o = {}) =>
    fetch(base + route, { ...o, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) } });
  /** @param {string} name @param {string} ua */
  const signIn = async (name, ua) => {
    const r = await fetch(`${base}/api/v2/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': ua },
      body: JSON.stringify({ username: name, password: PW, without_token: true }),
    });
    assert.equal(r.status, 200, await r.text());
    return (r.headers.get('set-cookie') || '').split(';')[0];
  };
  /** @param {string} cookie */
  const sid = cookie =>
    _req('src/account/session/sessionStore.js').sessionDigest(
      decodeURIComponent(cookie.split('=')[1]).slice(2).split('.')[0],
    );
  /** @param {string} cookie */
  const row = cookie => db.get('SELECT sid, sess, expire FROM user_sessions WHERE sid = $1', [sid(cookie)]);
  /** @param {{ sid: unknown; sess: unknown; expire: unknown; }} row */
  const writeBack = row =>
    db.run(
      'INSERT INTO user_sessions (sid, sess, expire) VALUES ($1,$2,$3) ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess',
      [row.sid, row.sess, row.expire],
    );
  /** @param {string} cookie */
  const signedIn = async cookie => (await (await call('/api/v2/auth/me', cookie)).json()).loggedIn === true;
  /** @param {string} cookie */
  const list = async cookie => {
    const r = await call('/api/v2/settings/sessions', cookie);
    assert.equal(r.status, 200);
    return (await r.json()).sessions;
  };
  /** @param {string} cookie @param {string} id */
  const end = async (cookie, id) => {
    const r = await call(`/api/v2/settings/sessions/${id}`, cookie, { method: 'DELETE', body: '{}' });
    return { status: r.status, body: await r.json() };
  };

  try {
    const laptop = await signIn(NAMES[0], FIREFOX);
    const phone = await signIn(NAMES[0], SAFARI);
    const other = await signIn(NAMES[1], FIREFOX);

    await t.test('the list shows every session with its device, this one marked', async () => {
      const s = await list(laptop);
      assert.deepEqual(
        s.map((/** @type {{ device: unknown, current: unknown }} */ x) => [x.device, x.current]).sort(),
        [
          ['Firefox · Windows', true],
          ['Safari · iPhone', false],
        ],
      );
      for (const x of s) {
        assert.match(x.session_id, /^[0-9a-f]{32}$/);
        assert.ok(!sid(laptop).startsWith(x.session_id) && !sid(phone).startsWith(x.session_id), 'no stored hash');
        assert.ok(Date.parse(x.signed_in_at) <= Date.parse(x.last_used) + 1000, JSON.stringify(x));
        assert.ok(Date.parse(x.expires_at) > Date.now(), JSON.stringify(x));
      }
    });

    await t.test('another account sees and ends nothing', async () => {
      const mine = await list(other);
      assert.deepEqual(
        mine.map((/** @type {{ device: unknown }} */ x) => x.device),
        ['Firefox · Windows'],
      );
      const phoneId = (await list(laptop)).find((/** @type {{ current: unknown }} */ x) => !x.current).session_id;
      assert.equal((await end(other, phoneId)).body.deleted, 0);
      assert.equal(await signedIn(phone), true);
    });

    await t.test('the own session cannot be ended here', async () => {
      const own = (await list(laptop)).find((/** @type {{ current: unknown }} */ x) => x.current).session_id;
      assert.equal((await end(laptop, own)).body.deleted, 0);
      assert.equal(await signedIn(laptop), true);
    });

    await t.test('a prefix of the identifier is rejected', async () => {
      const phoneId = (await list(laptop)).find((/** @type {{ current: unknown }} */ x) => !x.current).session_id;
      assert.equal((await end(laptop, phoneId.slice(0, 16))).status, 400);
      assert.equal(await signedIn(phone), true);
    });

    await t.test('a foreign session ends, stays out when written back, the owner gets a notice', async () => {
      const second = await signIn(NAMES[0], FIREFOX);
      const old = await row(phone);
      const phoneId = (await list(laptop)).find(
        (/** @type {{ device: string; }} */ x) => x.device === 'Safari · iPhone',
      ).session_id;
      const r = await end(laptop, phoneId);
      assert.deepEqual([r.status, r.body.deleted], [200, 1], JSON.stringify(r.body));
      await writeBack(old);
      assert.equal(await signedIn(phone), false, '… and stays out when written back');
      assert.equal(await signedIn(laptop), true, 'the own window stays signed in');
      assert.equal(await signedIn(second), true, '… the other window stays signed in');
      for (let i = 0; i < 60 && !sent.some(m => m.kind === 'session_ended'); i++)
        await new Promise(res => setTimeout(res, 25));
      assert.deepEqual(
        sent.filter(m => m.kind === 'session_ended'),
        [{ an: `${NAMES[0]}@example.org`, kind: 'session_ended', name: 'Safari · iPhone' }],
      );
    });
  } finally {
    srv.close();
    await db.run("DELETE FROM user_sessions WHERE sess::jsonb->>'userId' = ANY($1)", [ids.map(String)]).catch(() => {});
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await db.pool.end();
  }
});
