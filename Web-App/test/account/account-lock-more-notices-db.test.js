/**
 * "This wasn't me – lock the account" also stands in the mails about a new lasting access
 * (app token, passkey, QR pairing, household link), and redeeming it removes what an intruder
 * would keep: the main accounts above the account and its open invitations, named in the
 * account_locked mail. A signature that is not hex is "link invalid", not a 500.
 *
 * Counter-checks (measured 01.12.2026, each alone):
 *   A  LOCK_LINK in src/account/accountNotice.ts without token_added, passkey_added and
 *      qr_access_added → red: “the mails about a new access carry a lock link”
 *   B  joinHousehold() without lockToken(k, uid) → red: “the household mail carries a lock link
 *      that locks the account”
 *   C  unlinkForeignAccess() left out in lockByLink() (src/account/admin/adminActions.ts) → red: the same
 *      (the household link and the invitation stay)
 *   D  sameSignature() in src/infra/secret.ts without the hex check → red: “a non-hex signature
 *      is an invalid link” (500 instead of 409)
 *   E  (17.12.2026) sendHouseholdLinkedMail() without the household link → red: “the household mail carries a
 *      lock link that locks the account” (no way back to “Unlink”)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { environment, testData, buildAndRequire, testArea } = require('../helpers/sources');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
environment({ SESSION_SECRET: 'test-secret-lang-genug-fuer-die-pruefung' });
environment({ APP_BASE_URL: 'https://inventar.example.org' });

const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const sent = mailFake();
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { until } = require('../helpers/time');
const db = testData();
const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));
const PASS = 'Sperren-Passwort-3';
const LINK = /https:\/\/inventar\.example\.org\/konto-sperren#token=(\S+)/;

test('lock link in the notices about a new access', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const OWNER = `sperrlink_${process.pid}`,
    MAIN = `sperrlink_haupt_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[OWNER, MAIN]]);
  const hash = await bcrypt.hash(PASS, 4);
  /** @param {string} n */
  const create = async n =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified)
         VALUES ($1, $2, $3, true, true) RETURNING id`,
        [n, `${n}@example.org`, hash],
      )
    ).id;
  const uid = await create(OWNER),
    main = await create(MAIN);
  const restoreMail = await enterMailServer(db);
  t.after(async () => {
    await restoreMail();
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, main]]).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const anonymous = testServer(_req, { t }).base;
  /** @param {string} b @param {string} route @param {unknown} body */
  const call = async (b, route, body) => {
    const r = await fetch(`${b}/api/v2${route}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  // The newest mail to the owner whose text matches; the text is what the owner reads.
  /** @param {RegExp} pattern */
  const mailTo = async (pattern, count = 1) => {
    const mine = () => sent.filter(m => m.to === `${OWNER}@example.org` && pattern.test(m.text));
    await until(() => mine().length >= count, 3000);
    return mine().at(-1);
  };
  const household = testArea('household');

  await t.test('the mails about a new access carry a lock link', async () => {
    const account = testArea('account');
    account.notifyInBackground(uid, 'token_added', 'Probe');
    assert.match((await mailTo(/App-Zugang \(«Probe»\)/))?.text ?? '', LINK, 'token_added');
    account.notifyInBackground(uid, 'passkey_added', 'Telefon');
    assert.match((await mailTo(/Passkey \(«Telefon»\)/))?.text ?? '', LINK, 'passkey_added');
    account.notifyInBackground(uid, 'qr_access_added');
    assert.match((await mailTo(/QR-Code/))?.text ?? '', LINK, 'qr_access_added');
  });

  await t.test('the household mail carries a lock link that locks the account', async () => {
    // An invitation of the owner's own: an intruder could hand it out to stay in the household.
    await household.createInvitation(uid);
    const { code } = await household.createInvitation(main);
    const session = testServer(_req, { session: { userId: uid }, t }).base;
    const joined = await call(session, '/settings/household/redeem', { code, password: PASS });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
    const mail = await mailTo(/Unterkonto von/);
    const token = (mail?.text.match(LINK) ?? [])[1];
    assert.ok(token, mail?.text);
    assert.match(mail?.html ?? '', /konto-sperren#token=/, 'the button in the HTML part');
    // Whoever joined on purpose gets the way back too, not only the emergency lock.
    assert.match(mail?.text ?? '', /https:\/\/inventar\.example\.org\/#\/household/, 'no way back to “Unlink”');
    assert.match(
      mail?.html ?? '',
      /href="https:\/\/inventar\.example\.org\/#\/household"/,
      'no household link in HTML',
    );

    const r = await call(anonymous, '/auth/lock-account', { token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const linked = await db.get('SELECT 1 FROM account_links WHERE main_user_id = $1 AND sub_user_id = $2', [
      main,
      uid,
    ]);
    assert.equal(linked, undefined, 'the main account still sees the collection');
    const open = await db.get(
      'SELECT count(*)::int AS n FROM account_link_invites WHERE main_user_id = $1 AND used_at IS NULL',
      [uid],
    );
    assert.equal(open.n, 0, 'the open invitation stays');
    const locked = await mailTo(/gesperrt/);
    assert.match(locked?.text ?? '', new RegExp(`Verknüpfung mit «${MAIN}»`));
    assert.match(locked?.text ?? '', /1 offene Haushaltseinladung/);
  });

  await t.test('a non-hex signature is an invalid link', async () => {
    const deadline = Math.floor(Date.now() / 1000) + 3600;
    const lock = await call(anonymous, '/auth/lock-account', { token: `${uid}.${deadline}.${'ä'.repeat(64)}` });
    assert.deepEqual([lock.status, lock.body.code], [409, 'cancel_link_invalid'], JSON.stringify(lock.body));
    const approve = await call(anonymous, '/auth/approve-login', {
      token: `${uid}.${'a'.repeat(64)}.${deadline}.${'ä'.repeat(64)}`,
    });
    assert.deepEqual([approve.status, approve.body.code], [409, 'approval_link_invalid'], JSON.stringify(approve.body));
  });
});
