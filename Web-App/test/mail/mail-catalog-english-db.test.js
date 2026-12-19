/**
 * Every mail of an English account reads English: all account notices, the sign-in notice and the
 * household mail go out through the real mailer (transport faked) and must carry no German word.
 *
 * Counter-checks (measured 11.12.2026, each alone):
 *   A  mailTexts() always returns MAIL_DE → red: both tests
 *   B  in sendSignInNoticeMail the label quoted with „…“ again (German quotes) → red: “the sign-in and
 *      household mails of an English account are English”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { environment } = require('../helpers/sources');
environment({ APP_BASE_URL: 'https://brick.example' });
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const sent = mailFake();
const _req = require('../helpers/sources').buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const mailer = _req('src/mail/mailer.js');
const { MAIL_EN } = _req('src/i18n/mailEn.js');

const GERMAN = /[äöüÄÖÜß„]|\b(der|die|das|und|dein|deines|Konto|wurde|nicht|Anmeldung)\b/;
const facts = {
  lang: 'en',
  actor: 'admin',
  account: 'carol',
  passkey: 'Phone',
  what: 'password, delete',
  until: '2026-12-12T10:00:00Z',
  address: '203.0.113.9',
  household: ['bob'],
  resolved: { household: ['eve'], invitations: 1, address: 'x@example.org' },
  cancelToken: 'c',
};
/** @param {import('../helpers/mail-fake').SentMail} m */
const plain = m => `${m.subject}\n${m.text}\n${String(m.html).replace(/<[^>]+>/g, ' ')}`;

test('English mails', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const back = await enterMailServer(db);
  t.after(async () => {
    await back();
    await db.pool.end().catch(() => {});
    await require('../helpers/sources')
      .testAccess()
      .pool.end()
      .catch(() => {});
  });

  await t.test('every account notice of an English account is English', async () => {
    for (const kind of Object.keys(MAIL_EN.notice)) {
      const before = sent.length;
      await mailer.sendAccountNoticeMail(`${kind}@example.org`, 'carol', kind, facts);
      const m = sent.slice(before).at(-1);
      assert.ok(m, `no mail for ${kind}`);
      assert.doesNotMatch(plain(m), GERMAN, kind);
    }
  });

  await t.test('the sign-in and household mails of an English account are English', async () => {
    const before = sent.length;
    await mailer.sendSignInNoticeMail('in@example.org', 'carol', [{ kind: 'token', label: 'Tablet', at: new Date() }], {
      lang: 'en',
      lockToken: 'l',
    });
    await mailer.sendHouseholdLinkedMail('hh@example.org', 'carol', 'bob', 'en', 'l');
    await mailer.sendUsernameTakenMail('ut@example.org', 'en', 'https://brick.example');
    const mails = sent.slice(before);
    assert.equal(mails.length, 3);
    for (const m of mails) assert.doesNotMatch(plain(m), GERMAN, m.subject);
  });
});
