/**
 * Revealing vouchers in the browser (PIN, PDF, export): a proof once, then a window of 5 minutes
 * idle and 30 at most for this sign-in (src/account/http/revealApproval.ts). Without a second factor
 * a passkey counts as well as the password; with one, the factor. The first reveal per access
 * mails the owner. The app-token side runs in step-protection-db.
 *
 * Counter-checks (measured 08.12.2026, each alone):
 *   B  sessionWindowOpen() always false → red: “the window carries the next reveal …” and “… slides”
 *   C  in sessionWindowOpen() `Math.min(…, w.max)` dropped → red: “… but never past 30 minutes”
 *   D  requireRevealApproval() with `passkeyAlone: false` → red: “without a factor a passkey unlocks …”
 *   E  noticeFirstReveal() not called → red: “the first reveal per sign-in mails the owner …”
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';
process.env.APP_BASE_URL = 'https://lego.test';

const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { authenticator } = require('../helpers/webauthn');
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const { until } = require('../helpers/time');
const db = testData();
const zf = _req('src/factors/secondFactor.js');
const { decrypt } = _req('src/infra/secret.js');
const { requireRevealApproval } = _req('src/account/http/revealApproval.js');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const PASS = 'Gutschein-Passwort-1';
const P = process.pid;
const MIN = 60_000;

/** @param {string} name */
async function account(name) {
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  return (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
       VALUES ($1, $2, $3, true, true) RETURNING id`,
      [name, `${name}@alt.example`, await bcrypt.hash(PASS, 4)],
    )
  ).id;
}

test('voucher reveal window in the browser', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const sent = mailFake();
  t.after(await enterMailServer(db));
  const names = ['plain', 'passkey', 'factor'].map(n => `vr_${n}_${P}`);
  const [plain, withKey, factor] = await Promise.all(names.map(account));
  t.after(async () => {
    await db.run('DELETE FROM users WHERE username = ANY($1)', [names]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  /** @type {{ userId: number, username: string, device: string, voucherRelease?: { until: number, max: number } }[]} */
  const sessions = names.map((n, i) => ({ userId: [plain, withKey, factor][i], username: n, device: `Probe ${i}` }));
  /** @param {number} i */
  const server = i => testServer(_req, { session: sessions[i], t }).base;
  const anonymous = testServer(_req, { t }).base;
  /** @param {string} base @param {string} method @param {string} url */
  const call = async (base, method, url, body = {}) => {
    const r = await fetch(base + url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  /** @param {number} uid */
  const card = async uid => {
    const r = await call(server([plain, withKey, factor].indexOf(uid)), 'POST', '/api/v2/vouchers', {
      number: '6006491234567890',
      pin: '4321',
      amount: 25,
      currency: 'CHF',
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.voucher.id;
  };
  /** @param {number} i @param {string} id */
  const reveal = (i, id, body = {}) => call(server(i), 'POST', `/api/v2/vouchers/${id}/plaintext`, body);

  const id0 = await card(plain);
  await t.test('without proof the PIN stays closed, with the password it opens', async () => {
    const bare = await reveal(0, id0);
    assert.deepEqual([bare.status, bare.body.code, bare.body.step_up], [400, 'current_password_required', 'password']);
    assert.equal(bare.body.pin, undefined);
    const wrong = await reveal(0, id0, { password: 'falsch-falsch' });
    assert.deepEqual([wrong.status, wrong.body.code], [400, 'current_password_wrong']);
    const r = await reveal(0, id0, { password: PASS });
    assert.deepEqual([r.status, r.body.pin], [200, '4321'], JSON.stringify(r.body));
  });
  await t.test('the window carries the next reveal, the PDF ticket and the export', async () => {
    assert.equal((await reveal(0, id0)).status, 200);
    const all = await call(server(0), 'POST', '/api/v2/vouchers/export/pdf-grant');
    assert.equal(all.status, 200, JSON.stringify(all.body));
  });
  await t.test('the window slides with use but never past 30 minutes, and closes after 5 idle', async () => {
    const s = sessions[0];
    const realNow = Date.now();
    // Driven at the guard itself: the route's clock is the wall clock.
    /** @param {number} offset */
    const at = async (offset, sess = s) => {
      const res = { locals: {} };
      const req = { session: sess, headers: {}, input: {} };
      try {
        await requireRevealApproval(/** @type {any} */ ({ clock: { now: () => 0 } }), req, res, realNow + offset);
        return 'open';
      } catch {
        return 'closed';
      }
    };
    s.voucherRelease = { until: realNow + 5 * MIN, max: realNow + 30 * MIN };
    for (const minute of [4, 8, 12, 16, 20, 24, 28]) assert.equal(await at(minute * MIN), 'open', `minute ${minute}`);
    assert.equal(await at(31 * MIN), 'closed', 'never past the maximum');
    s.voucherRelease = { until: realNow + 5 * MIN, max: realNow + 30 * MIN };
    assert.equal(await at(6 * MIN), 'closed', 'five idle minutes close it');
  });
  await t.test('the first reveal per sign-in mails the owner, the next ones do not', async () => {
    await until(() => sent.some(m => m.to?.includes(`${names[0]}@`)), 5000);
    const mine = sent.filter(m => String(m.to).includes(`${names[0]}@`));
    assert.equal(mine.length, 1, mine.map(m => m.subject).join(' | '));
    assert.match(String(mine[0].text), /Probe 0/);
  });

  const key = authenticator('lego.test', 'https://lego.test');
  const assertion = async () =>
    key.signIn(
      (await call(anonymous, 'POST', '/api/v2/auth/passkey/login/options', { purpose: 'second_factor' })).body.options
        .challenge,
    );
  await t.test('without a factor a passkey unlocks the vouchers instead of the password', async () => {
    const o = await call(server(1), 'POST', '/api/v2/auth/passkey/register/options', { password: PASS });
    assert.equal(o.status, 200, JSON.stringify(o.body));
    const reg = await call(server(1), 'POST', '/api/v2/auth/passkey/register', {
      response: key.register(o.body.options.challenge),
    });
    assert.equal(reg.status, 200, JSON.stringify(reg.body));
    const id1 = await card(withKey);
    const bare = await reveal(1, id1);
    assert.deepEqual([bare.status, bare.body.step_up, bare.body.passkey], [400, 'password', true]);
    const r = await reveal(1, id1, { passkey: await assertion() });
    assert.deepEqual([r.status, r.body.pin], [200, '4321'], JSON.stringify(r.body));
  });

  await t.test('with a factor the password alone does not unlock, its code does', async () => {
    await zf.beginSetup(factor);
    const secret = (await db.get('SELECT secret FROM second_factor WHERE user_id = $1', [factor])).secret;
    /** @param {number} off */
    const code = off =>
      zf.hotp(zf.fromBase32(decrypt(secret, zf.secondFactorContext(factor))), zf.timeStep(Date.now()) + off);
    const codes = await zf.confirmSetup(factor, code(0));
    assert.ok(Array.isArray(codes), 'Precondition: factor active');
    const id2 = await card(factor);
    const pw = await reveal(2, id2, { password: PASS });
    assert.deepEqual([pw.status, pw.body.code, pw.body.step_up], [400, 'second_factor_required', 'second_factor']);
    assert.equal((await reveal(2, id2, { code: codes[0] })).status, 200);
  });
});
