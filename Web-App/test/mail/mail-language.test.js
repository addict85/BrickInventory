/**
 * Every mail goes out in the language of its RECIPIENT — and looks like
 * the others.
 *
 * ── Counter-checks (carried out, result in the commit) ──────────────────────────
 *   a) `lang` removed from sendPasswordResetMail()        → step 1 red.
 *   b) the English branch removed from it                 → step 2 red.
 *   c) the argument at the call of the email change gone  → step 3 red.
 *   d) emailTemplate removed from the alert mail          → step 4 red.
 * Counter-checks (measured 08.11.2026, steps 3 and 4 now executed):
 *   e) in /forgot-password `String(lang ?? 'de')` → `'de'` → step 3 red
 *      (the mail to the English account is German); likewise in
 *      /bestaetigung-erneut
 *   f) buildAlertMail without emailTemplate (html = text) → step 4 red
 * Counter-checks (22.11.2026): the English branch of sendVerificationMail, sendPasswordResetMail
 * or buildAlertMail never taken → step 3 (verification, reset) or step 4 (alert) red; the former
 * source check of both branches is replaced by them.
 */
const test = require('node:test');
const { environment } = require('../helpers/sources');
const assert = require('node:assert/strict');

test("3. and every caller passes it along — the mail is in the account's language", { timeout: 60_000 }, async t => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
  environment({ APP_BASE_URL: 'http://localhost' });
  const { mailFake, enterMailServer } = require('../helpers/mail-fake');
  const sent = mailFake();
  const _req = require('../helpers/sources').buildAndRequire();
  const db = await require('../helpers/db').dataOrSkip(t, _req);
  if (!db) return;
  const { until } = require('../helpers/time');
  const NAME = `mailsprache_${process.pid}`;
  await db.run('DELETE FROM users WHERE username LIKE $1', [`${NAME}%`]);
  await db.run(
    "DELETE FROM rate_limit_attempts WHERE key LIKE '%mailsprache%' OR key LIKE 'forgot-password|%' OR key LIKE 'bestaetigung-erneut|%'",
  );
  /** @type {Record<string, string>} */
  const accounts = {};
  for (const [language, confirmed] of [
    ['en', true],
    ['de', true],
    ['en', false],
  ]) {
    const n = `${NAME}_${language}_${confirmed ? 'ok' : 'neu'}`;
    // An open account of the registration carries the address only as new_email.
    const id = confirmed
      ? (
          await db.get(
            `INSERT INTO users (username, email, password_hash, is_active, email_verified)
          VALUES ($1, $2, 'x', true, true) RETURNING id`,
            [n, `${n}@example.org`],
          )
        ).id
      : (
          await db.get(
            `INSERT INTO users (username, new_email, password_hash, is_active, email_verified, registration_pending)
          VALUES ($1, $2, 'x', true, false, true) RETURNING id`,
            [n, `${n}@example.org`],
          )
        ).id;
    await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'language', $2)`, [id, language]);
    accounts[n] = `${n}@example.org`;
  }
  const back = await enterMailServer(db);
  t.after(async () => {
    await back();
    await db.run('DELETE FROM users WHERE username LIKE $1', [`${NAME}%`]);
  });
  const { base } = require('../helpers/server').testServer(_req, { t });
  /** @param {string} path @param {string} email */
  const post = (path, email) =>
    fetch(`${base}/api/v2/auth${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'accept-language': 'de' },
      body: JSON.stringify({ email }),
    });
  /** @param {string} address */
  const mailTo = async address => {
    assert.ok(await until(() => sent.some(m => m.to === address), 15_000), `no mail to ${address}`);
    return /** @type {import('../helpers/mail-fake').SentMail} */ (sent.find(m => m.to === address));
  };
  // The request comes in German; what counts is the language of the recipient.
  for (const [n, address] of Object.entries(accounts).filter(([n]) => n.endsWith('_ok'))) {
    assert.equal((await post('/forgot-password', address)).status, 200);
    const mail = await mailTo(address);
    assert.match(
      mail.subject + mail.text,
      n.includes('_en_') ? /Reset|password/i : /Passwort/,
      `${n}: ${mail.subject}`,
    );
    if (n.includes('_en_')) assert.doesNotMatch(mail.subject, /Passwort|zurücksetzen/, mail.subject);
  }
  const fresh = /** @type {[string, string]} */ (Object.entries(accounts).find(([n]) => n.endsWith('_neu')))[1];
  assert.equal((await post('/resend-confirmation', fresh)).status, 200);
  const confirmation = await mailTo(fresh);
  assert.doesNotMatch(confirmation.subject, /bestätig|Bestätig/, confirmation.subject);
});

test('4. the alert mail carries the same envelope as the others', async t => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
  const _req = require('../helpers/sources').buildAndRequire();
  const db = await require('../helpers/db').dataOrSkip(t, _req);
  if (!db) return;
  const { buildAlertMail } = _req('src/mail/mailer.js');
  const { emailTemplate } = _req('src/mail/template.js');
  const mail = await buildAlertMail({
    lang: 'en',
    username: 'anna',
    setNumber: '10294-1',
    setName: 'Titanic',
    condition: 'N',
    direction: 'below',
    price: 600,
    threshold: 650,
    currency: 'EUR',
  });
  // Plain text for programs that only show that, and HTML from the shared template.
  assert.match(mail.text, /^Hi anna,/);
  assert.match(mail.subject, /^Price alert: 10294-1 is below EUR 650\.00/);
  assert.notEqual(mail.html, mail.text);
  const shell = emailTemplate('x', 'y', 'z', undefined, 'en').slice(0, 60);
  assert.ok(mail.html.startsWith(shell), 'The alert mail does not go through emailTemplate()');
});

test.after(() =>
  require('../helpers/sources')
    .testData()
    .pool.end()
    .catch(() => {}),
);
