/**
 * A web app session ends after the maximum duration, even if it is used.
 *
 * Counter-checks (measured on 28.10.2026):
 *   A  `app.use(sessionMaxDuration())` removed in startup/app.ts → red in
 *      session-app-db.test.js “after the maximum duration nobody is logged in anymore”
 *   B  in sessionMaxDuration `s.destroy(...)` replaced by `next()` → red:
 *      “despite activity the session ends after the maximum duration”
 *   C  `signedInAt` not set in establishSession → red: “login
 *      sets the timestamp” (the period would only begin on the next call)
 *   Admins (measured 14.11.2026, each on its own):
 *   D  the idle check for admins deleted in sessionMaxDuration → red:
 *      “an administrator session ends after a short idle time …” (still logged in after the idle time)
 *   E  the carrying along of lastlyAt deleted → red: the same check (“while it
 *      works”: logged out despite requests)
 *   F  adminMaxMs replaced by maxMs → red: “… and after its shorter maximum duration”
 *   G  the Math.min for the idle time deleted in sessionDeadlines() → red: “administrators never longer …”
 *   H  (11.12.2026) adoptLegacySessionNames() without its loop body → red: “a session stored under the old
 *      names keeps its version and its start” (version undefined, session not ended)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const _req = require('../helpers/sources').buildAndRequire();
const express = require(path.join(ROOT, 'node_modules', 'express'));
const session = require(path.join(ROOT, 'node_modules', 'express-session'));
const { sessionMaxDuration } = _req('src/account/session/sessionDeadline.js');
const { legacySessionNames } = _req('src/account/session/sessionLegacyNames.js');
/**
 * @param {import('express').Request} req
 * @param {{ userId: number; username: string; isAdmin: boolean; }} data
 */
const establishSession = (req, data) =>
  _req('src/account/http/login.js').establishSession(
    require('../helpers/sources').testServices(),
    req,
    data,
    require('../helpers/sources').liveConfig(),
  );

const { sleep } = require('../helpers/time');

const LANG = 3_600_000;

/** @param {number} maxMs
 * @param {{ maxMs?: number, idleMs?: number }} [adminUser]
 */
function testApp(maxMs, adminUser = {}) {
  const app = express();
  app.use(session({ secret: 'test-geheimnis', resave: false, saveUninitialized: false }));
  app.use(
    sessionMaxDuration(
      {
        maxMs,
        adminMaxMs: adminUser.maxMs ?? maxMs,
        adminIdleMs: adminUser.idleMs ?? LANG,
      },
      require('../helpers/sources').testServices().clock,
    ),
  );
  app.post(
    '/anmelden',
    async (
      /** @type {import('../helpers/server').TestRequest} */ req,
      /** @type {import('express').Response} */ res,
    ) => {
      const admin = req.query.admin === '1';
      await establishSession(req, { userId: admin ? 8 : 7, username: 'x', isAdmin: admin });
      res.json({ addedAt: req.session.signedInAt });
    },
  );
  app.get(
    '/wer',
    (/** @type {import('../helpers/server').TestRequest} */ req, /** @type {import('express').Response} */ res) =>
      res.json({ userId: req.session?.userId ?? null }),
  );
  const srv = app.listen(0);
  return { srv, base: `http://localhost:${srv.address().port}` };
}

test('maximum duration of the web app session', async t => {
  // Generous period and waits from the measured login time: under
  // load a call takes hundreds of milliseconds, fixed steps then toppled.
  const DEADLINE = 3_000;
  const { srv, base } = testApp(DEADLINE);
  t.after(() => new Promise(r => srv.close(r)));
  const r = await fetch(base + '/anmelden', { method: 'POST' });
  const login = await r.json(); // the session only stands in the store after the last byte
  const keks = r.headers.get('set-cookie').split(';')[0];
  const who = async () => (await (await fetch(base + '/wer', { headers: { cookie: keks } })).json()).userId;

  await t.test('login sets the timestamp', async () => {
    const { addedAt } = login;
    assert.ok(typeof addedAt === 'number' && Math.abs(Date.now() - addedAt) < 5_000);
  });

  await t.test('despite activity the session ends after the maximum duration', async () => {
    /** @param {number} ms */
    const until = ms => sleep(Math.max(0, login.addedAt + ms - Date.now()));
    assert.equal(await who(), 7);
    await until(DEADLINE / 3);
    assert.equal(await who(), 7, 'within the period it is valid');
    await until(DEADLINE + 200);
    assert.equal(await who(), null, 'after the period nobody is logged in any more');
    assert.equal(await who(), null, 'and the session is deleted, not just skipped');
  });
});

/** Log in and return a fetcher for „who is logged in“.
 * @param {string} base
 * @param {boolean} adminUser
 */
async function signIn(base, adminUser) {
  const r = await fetch(`${base}/anmelden${adminUser ? '?admin=1' : ''}`, { method: 'POST' });
  const { addedAt } = await r.json();
  const keks = r.headers.get('set-cookie').split(';')[0];
  return {
    addedAt,
    who: async () => (await (await fetch(base + '/wer', { headers: { cookie: keks } })).json()).userId,
  };
}

test('administrator sessions have shorter periods', async t => {
  await t.test('an administrator session ends after a short idle time, but not while it works', async () => {
    const EMPTY = 3_000;
    const { srv, base } = testApp(LANG, { idleMs: EMPTY });
    t.after(() => new Promise(r => srv.close(r)));
    const chef = await signIn(base, true);
    const user = await signIn(base, false);
    // Work for longer than the idle time: every request pushes the period.
    const until = Date.now() + EMPTY * 1.5;
    while (Date.now() < until) {
      assert.equal(await chef.who(), 8, 'logged out despite requests');
      await sleep(400);
    }
    await sleep(EMPTY + 800);
    assert.equal(await chef.who(), null, 'still logged in after the idle time');
    assert.equal(await user.who(), 7, 'the general period still applies for others');
  });

  await t.test('… and after its shorter maximum duration', async () => {
    const MAX = 2_000;
    const { srv, base } = testApp(LANG, { maxMs: MAX });
    t.after(() => new Promise(r => srv.close(r)));
    const chef = await signIn(base, true);
    const user = await signIn(base, false);
    assert.equal(await chef.who(), 8);
    await sleep(Math.max(0, chef.addedAt + MAX + 300 - Date.now()));
    assert.equal(await chef.who(), null);
    assert.equal(await user.who(), 7);
  });

  await t.test('administrators never longer than all others', () => {
    const { sessionDeadlines: sessionTimeouts } = _req('src/account/session/sessionDeadline.js');
    const f = sessionTimeouts({
      sessionMaxHours: 2,
      sessionIdleMin: 10,
      sessionAdminMaxHours: 12,
      sessionAdminIdleMin: 30,
    });
    assert.deepEqual(f, {
      maxMs: 2 * 3_600_000,
      adminMaxMs: 2 * 3_600_000,
      adminIdleMs: 10 * 60_000,
    });
    const preset = sessionTimeouts(_req('src/infra/config.js').loadConfig({}));
    assert.equal(preset.adminIdleMs, 30 * 60_000, 'default 30 minutes');
    assert.equal(preset.adminMaxMs, 12 * 3_600_000, 'default 12 hours');
  });
});

test('a session stored under the old names keeps its version and its start', () => {
  const clock = { now: () => 10 * LANG };
  let ended = false;
  /** @param {() => void} f */
  const destroy = f => {
    ended = true;
    f();
  };
  /** @type {Record<string, unknown>} */
  const legacy = { userId: 7, sitzungsVersion: 3, angemeldetAm: LANG, destroy };
  const req = { session: legacy };
  legacySessionNames()(req, {}, () => {});
  assert.deepEqual([legacy.sessionVersion, 'sitzungsVersion' in legacy], [3, false]);
  sessionMaxDuration({ maxMs: 2 * LANG, adminMaxMs: LANG, adminIdleMs: LANG }, clock)(req, {}, () => {});
  assert.equal(ended, true, 'the maximum duration started anew at the first request after the update');
});
