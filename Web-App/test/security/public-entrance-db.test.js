/**
 * Open without login at the entrance (`access` 'public' or 'guest' in src/contract, OPEN_ROUTES in
 * src/account/http/entry.ts) is exactly what the app calls before it has a token (`without_token` in
 * shared/app-interface.json), plus named exceptions; in operation the app limits every open POST per address.
 * The app's "No" on the QR screen (POST /auth/qr-login/discard) comes without session and token.
 *
 * Counter-checks (measured 22.11.2026 on the hand list the contract's `access` replaced, each on its own):
 *   A  POST /auth/qr-login/discard closed (`access: 'login'`) → red: “the app's No
 *      without session is stored” (401 instead of 200) and “the app's sign-in screen calls
 *      only open routes” (verwerfen missing)
 *   B  openPostLimit() no longer mounted in startup/app.ts → red: “in operation every open POST is
 *      limited per address” (the 121st request is answered like the first)
 *   C  a POST that needs a login opened (`access: 'public'`) → red: “every open route
 *      is named” (an open route nobody calls without login)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.APP_BASE_URL = 'http://localhost';
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));

const { OPEN_ROUTES, isPublicRoute } = _req('src/account/http/entry.js');
/** What the app needs from the server, generated from its source (Android-App/tools/contract). */
const APP = require('../helpers/contract').appInterface();
const withoutPrefix = (/** @type {string} */ r) => r.replace(' /api/v2/', ' /');

/** What the sign-in screen calls before there is a token (the generator follows
 * LoginViewModel → AccountRepositoryImpl → AccountApi). */
const signInScreenRoutes = () => new Set(APP.without_token.map(withoutPrefix));

/** Open, but not from the sign-in screen; each with the reason. */
const EXCEPTIONS = {
  // The app before login (design of the sign-in screen) and the web app.
  'GET /settings/theme': 'app',
  // Answers "not signed in" instead of 401; the app asks with a token.
  'GET /auth/me': 'app',
  // An expired token must still be able to sign out and to swap (it checks itself).
  'POST /auth/logout': 'app',
  'POST /auth/rotate-token': 'app',
  // Pages of the web app and links from mails (routes/pages.ts).
  'GET /setup/state': 'web',
  'POST /auth/reset-password': 'web',
  'POST /auth/resend-confirmation': 'web',
  'POST /auth/confirm-email': 'web',
  'POST /auth/confirm-email/preview': 'web',
  'POST /auth/cancel-takeover': 'web',
  'POST /auth/approve-login': 'web',
  'POST /auth/email-not-me': 'web',
  'POST /auth/lock-account': 'web',
  // Startup and health: docker, monitoring and the start skeleton, mounted before the entrance.
  'GET /startup-status': 'ops',
  'GET /health': 'ops',
  'GET /health/live': 'ops',
  'GET /health/ready': 'ops',
  // The guest of a read-only share (views/share.html, later the app's guest mode): no account at all.
  'POST /share/open': 'share',
  'POST /share/confirm': 'share',
  'POST /share/logout': 'share',
  // The share link's handoff: the guest page swaps the token for a short handoff, the app redeems it.
  'POST /share/handoff': 'share',
  'POST /share/handoff/redeem': 'share',
  'GET /share/info': 'share',
  'GET /share/sets': 'share',
  'GET /share/stats': 'share',
  'GET /share/parts': 'share',
  'GET /share/parts/stats': 'share',
  'GET /share/parts/colors': 'share',
  'GET /share/parts/categories': 'share',
  'GET /share/parts/manual': 'share',
  'GET /share/minifigs': 'share',
  'GET /share/minifigs/stats': 'share',
  'GET /share/minifigs/manual': 'share',
  'GET /share/wanted': 'share',
  'GET /share/finances': 'share',
  'GET /share/finances/sets': 'share',
  'GET /share/finances/parts': 'share',
  'GET /share/finances/minifigs': 'share',
  'GET /share/finances/overview': 'share',
  'GET /share/sets/:setNumber': 'share',
  'GET /share/sets/:setNumber/acquisitions': 'share',
  'GET /share/sets/:setNumber/price-history': 'share',
  'GET /share/sets/:setNumber/instructions/:id': 'share',
  'GET /share/sets/:setNumber/uploads/:id': 'share',
  'GET /share/parts/:partNumber/:colorId': 'share',
  'GET /share/minifigs/:figNumber': 'share',
  'GET /share/wanted/:setNumber': 'share',
};

test("the app's sign-in screen calls only open routes, and every open route is named", () => {
  const screen = signInScreenRoutes();
  assert.ok(screen.size >= 8, `only ${screen.size} addresses of the login — does the search still work?`);
  assert.ok(screen.has('POST /auth/qr-login/discard'), "the app's refusal is missing in the detection");
  const closed = [...screen].filter(r => !isPublicRoute(...r.split(' ')));
  assert.deepEqual(closed, [], "the app's login calls these without a token");
  assert.deepEqual(
    [...OPEN_ROUTES].sort(),
    [...new Set([...screen, ...Object.keys(EXCEPTIONS)])].sort(),
    "open = the app's login + named exceptions",
  );
  // The exceptions marked `app` are routes the app really calls.
  const app = new Set(
    APP.routes.map((/** @type {{ method: string, path: string }} */ r) => withoutPrefix(`${r.method} ${r.path}`)),
  );
  for (const [r, who] of Object.entries(EXCEPTIONS))
    if (who === 'app') assert.ok(app.has(r), `the app does not call ${r}`);
});

test('in operation every open POST is limited per address, all of them together', { timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const { base } = testServer(_req, { t, config: { operation: true } });
  const address = `${base.replace('localhost', '127.0.0.1')}/api/v2`;
  const posts = OPEN_ROUTES.filter((/** @type {string} */ r) => r.startsWith('POST ')).map((/** @type {string} */ r) =>
    r.slice(5),
  );
  // No content type, no body: every route refuses it on its own, so nothing is stored.
  const send = (/** @type {string} */ path) => fetch(`${address}${path}`, { method: 'POST' });
  for (let i = 0; i < 120; i++) assert.notEqual((await send('/auth/logout')).status, 429, `request ${i + 1}`);
  for (const path of posts) {
    const r = await send(path);
    assert.equal(r.status, 429, path);
    assert.equal((await r.json()).code, 'too_many_requests');
  }
  assert.equal((await fetch(`${address}/auth/me`)).status, 200, 'reading stays open');
  assert.equal((await send('/sets')).status, 401, 'a route behind the sign-in has its own limits');
});

test("the app's No without session is stored", { concurrency: 1, timeout: 60_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const NAME = `qrnein_${process.pid}`;
  const PASS = 'Nein-Passwort-1';
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  await db.run(`DELETE FROM rate_limit_attempts WHERE key ~ '^(qr-login|qr-abholen)\\|'`);
  const uid = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, $2, true, true) RETURNING id`,
      [NAME, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await db.pool.end().catch(() => {});
  });
  /** The browser has the session, the app has none: the same server, the session switched per call. */
  /** @type {Record<string, unknown>} */
  const session = {};
  const { base } = testServer(_req, { session, t });
  const address = base.replace('localhost', '127.0.0.1');
  const callFn = async (/** @type {boolean} */ browser, /** @type {string} */ path, /** @type {object} */ body) => {
    for (const k of Object.keys(session)) delete session[k];
    if (browser) Object.assign(session, { userId: uid, username: NAME });
    const r = await fetch(`${address}/api/v2/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => /** @type {null} */ (null)) };
  };
  const qr = await callFn(true, '/qr-token', { password: PASS });
  assert.equal(qr.status, 200, JSON.stringify(qr.body));
  const m = await callFn(false, '/qr-login', { token: qr.body.token, label: 'Pixel Nein' });
  assert.equal(m.status, 200, JSON.stringify(m.body));

  const no = await callFn(false, '/qr-login/discard', { pickup: m.body.pickup });
  assert.equal(no.status, 200, JSON.stringify(no.body));
  const row = await db.get('SELECT rejected_at FROM qr_login_tokens WHERE user_id = $1', [uid]);
  assert.ok(row?.rejected_at, 'the rejection is in the database');
  // The web session confirms afterwards: the app still gets no token.
  assert.equal((await callFn(true, `/qr-pairing/${qr.body.pairing}/confirm`, { code: m.body.code })).status, 409);
  const ab = await callFn(false, '/qr-login/collect', { pickup: m.body.pickup });
  assert.equal(ab.body?.token, undefined, JSON.stringify(ab.body));
});
