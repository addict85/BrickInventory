/**
 * The QR code carries the address under which the server is reachable from
 * OUTSIDE — or no code comes.
 *
 * ── Counter-checks (carried out, result in the commit) ─────────────────────────
 *   a) refusal removed, `url: basis` stays         → step 1 red (200 instead of 503)
 *   b) refusal moved AFTER the INSERT              → step 1 red, with exactly the
 *                                                     message “1. without APP_BASE_URL no code comes — and no nonce”
 *   c) `d.url || location.origin` restored         → step 2 red
 *   d) fallback to the Host header in the server   → steps 1 AND 3 red
 *   e) qr_without_base_url names APP_BASE_URL again → step 1 red (operator variable for every user)
 *   f) `pairing_available: true` fixed in getSettingsTls → step 1 red (“the page would offer the button …”)
 *
 * With d) it was two, not one: step 3 sees the guessed host in the
 * source text, step 1 sees the consequence — the route then answers with 200 and
 * an address from the test server (`localhost:<port>`) instead of refusing. Both
 * messages are right; the second one is the one that matters.
 */
const test = require('node:test');
const { environment, testData } = require('../helpers/sources');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
environment({ SESSION_SECRET: 'test-secret-lang-genug-fuer-die-pruefung' });

const { buildAndRequire, mounting } = require('../helpers/sources');
const { testServer } = require('../helpers/server');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
// READ the mount from server.ts, do not copy it: a test bench with a
// fixed address stays green while the router has long been mounted elsewhere.
const AUTH = mounting('auth');
const API = mounting('api');
const db = testData();

test('1. without APP_BASE_URL no code comes — and no nonce', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  await db.run("DELETE FROM users WHERE username = 'qr_pruefling'");
  const user = await db.get(
    'INSERT INTO users (username,password_hash,is_admin,email_verified) VALUES ($1,$2,false,true) RETURNING id',
    ['qr_pruefling', require('bcryptjs').hashSync('qr-passwort-1', 4)],
  );
  // Clean up AND close the pool, both here: without the `end()` the open
  // connection keeps the process alive, and `node --test` hangs after
  // the last step instead of reporting red or green. Exactly that happened when
  // writing this file.
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [user.id]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  const { base } = testServer(_req, { session: { userId: user.id, username: 'qr_pruefling', isAdmin: 0 }, t });
  const hole = () =>
    fetch(`${base}${AUTH}/qr-token`, {
      // Since the password step the route requires the own password.
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'qr-passwort-1' }),
    });
  const nonces = async () =>
    (await db.get('SELECT COUNT(*)::int AS n FROM qr_login_tokens WHERE user_id = $1', [user.id])).n;

  // ── Case 1: the variable is missing ────────────────────────────────────────────
  const prior = process.env.APP_BASE_URL;
  t.after(() => {
    if (prior === undefined) environment({ APP_BASE_URL: undefined });
    else environment({ APP_BASE_URL: prior });
  });
  environment({ APP_BASE_URL: undefined });

  const rejected = await hole();
  assert.equal(
    rejected.status,
    503,
    'Without APP_BASE_URL the route must refuse — otherwise the code carries the browser address.',
  );
  const reason = await rejected.json();
  assert.equal(reason.success, false);
  assert.equal(
    reason.code,
    'qr_without_base_url',
    'The refusal does not name its reason — the interface cannot say what to do.',
  );
  // Whoever generates a code is any user: the sentence says who helps, the variable stays with the operator.
  assert.doesNotMatch(reason.error, /APP_BASE_URL/, 'An operator variable in a sentence for every user.');
  assert.match(reason.error, /Administrator/);

  // THAT is the core: the refusal stands BEFORE the database access. If it stood
  // behind it, an access code would lie here that opens an account for five minutes
  // and that nobody ever redeems.
  assert.equal(await nonces(), 0, 'Despite the refusal a nonce was created — the check comes too late.');
  // The Android page reads this before the password prompt and locks the button with the reason.
  const pairable = async () => (await (await fetch(`${base}${API}/settings/tls`)).json()).pairing_available;
  assert.equal(await pairable(), false, 'The page would offer the button and fail only after the password.');

  // ── Case 2: the variable is set ──────────────────────────────────────
  // With a surplus slash, because exactly that would otherwise come through as
  // `https://host//?set=…`.
  environment({ APP_BASE_URL: 'https://lego.example.org//' });
  const good = await hole();
  assert.equal(good.status, 200, 'With APP_BASE_URL a code must be created.');
  const d = await good.json();
  assert.equal(d.url, 'https://lego.example.org', 'The server does not name the address or leaves the slash in place.');
  assert.match(d.token, /^bim:/, 'The token has lost its shape.');
  assert.equal(await nonces(), 1, 'In the good case exactly one nonce MUST be created.');
  assert.equal(await pairable(), true, 'With APP_BASE_URL the page must offer the button.');
});
