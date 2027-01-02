/**
 * French and Italian are full languages of the server too: an account may choose them, its start page
 * loads that dictionary, error messages follow Accept-Language, and every mail it receives (notices,
 * sign-in, household, share invitation and code, price alert) speaks it.
 *
 * Counter-checks (seen red, each alone):
 *   A  mailTexts() back to `lang === 'en' ? MAIL_EN : MAIL_DE` → red “every mail of a French or Italian
 *      account …” (German notice for fr)
 *   B  USER_RULES.language back to de/en → red “an account may choose French and Italian”
 *   C  LANGS in indexHtml.ts back to ['de', 'en'] → red “the start page of a French account …”
 *   F  responseLanguage() taking the first listed language → red “error messages follow Accept-Language”
 *   G  accountLanguage() without the installation's fallback → red “an account without a language …”
 *   H  the share invitation with the date as YYYY-MM-DD → red “every mail of a French or Italian account …”
 *   D  responseLanguage() back to “en or else de” → red “error messages follow Accept-Language”
 *   E  emailTemplate() with a fixed <html lang="de"> again → red “every mail of a French or Italian
 *      account …” (the HTML names the wrong language)
 *   I  (02.01.2027) footer and link hint of template.ts fixed in German again → red “every mail of a French, Italian or
 *      English account …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { environment, asAccount, testArea } = require('../helpers/sources');
environment({ APP_BASE_URL: 'https://brick.example' });
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const sent = mailFake();
const _req = require('../helpers/sources').buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const mailer = _req('src/mail/mailer.js');

const GERMAN = /[äöüÄÖÜß„]|\b(der|die|das|und|dein|deines|Konto|wurde|nicht|Anmeldung|automatisch|Oder|diesen)\b/;
const ENGLISH = /\b(the|your|was|has|been|with)\b/i;
/** @type {Record<string, RegExp>} */
const OWN = { fr: /\b(ton|ta|tes|compte|connexion|pour)\b/, it: /\b(tuo|tua|tuoi|account|accesso|per)\b/, en: ENGLISH };
/** @type {Record<string, RegExp>} */
const DAY = { fr: /31 janvier 2027/, it: /31 gennaio 2027/, en: /31 January 2027/ };
const plain = (/** @type {import('../helpers/mail-fake').SentMail} */ m) =>
  `${m.subject}\n${m.text}\n${String(m.html).replace(/<[^>]+>/g, ' ')}`;
/** @param {string} lang */
const facts = lang => ({
  lang,
  actor: 'admin',
  account: 'carol',
  passkey: 'Phone',
  what: 'x',
  until: '2026-12-12T10:00:00Z',
  address: '203.0.113.9',
  household: ['bob'],
  resolved: { household: ['eve'], invitations: 1, address: 'x@example.org' },
  cancelToken: 'c',
});

test('an account may choose French and Italian, nothing unknown', () => {
  const { isValidUserValue } = _req('src/settings/settings.js');
  for (const lang of ['de', 'en', 'fr', 'it']) assert.equal(isValidUserValue('language', lang), true, lang);
  for (const lang of ['xx', 'es', '']) assert.equal(isValidUserValue('language', lang), false, lang);
});

test('error messages follow Accept-Language', () => {
  const { errorText, responseLanguage } = _req('src/infra/errorTexts.js');
  /** @param {string} header */
  const said = header => errorText('not_signed_in', responseLanguage({ headers: { 'accept-language': header } }));
  assert.equal(said('fr-CH,fr;q=0.9,en;q=0.8'), 'Non connecté');
  assert.equal(said('it-CH'), 'Non connesso');
  assert.equal(said('en-GB,en'), 'Not signed in');
  // The first language we have wins: a German browser that also lists English stays German.
  assert.equal(said('de-CH,en;q=0.5'), 'Nicht angemeldet');
  assert.equal(said('es,it;q=0.8'), 'Non connesso');
  // The weight decides, not the order; q=0 rules a language out, and one that only starts alike is another.
  assert.equal(said('de;q=0.3, fr;q=0.9'), 'Non connecté');
  assert.equal(said('de;q=0, it;q=0.1'), 'Non connesso');
  assert.equal(said('den, fr;q=0.2'), 'Non connecté');
  for (const none of ['', '*', 'es', 'de;q=0', 'de;q=x']) assert.equal(said(none), 'Not signed in', none);
});

test('mails and start page in French and Italian', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const back = await enterMailServer(db);
  const NAME = `w4lang_${process.pid}`;
  t.after(async () => {
    await back();
    await db.run('DELETE FROM users WHERE username LIKE $1', [`${NAME}%`]).catch(() => {});
    await db.pool.end().catch(() => {});
    await require('../helpers/sources')
      .testAccess()
      .pool.end()
      .catch(() => {});
  });

  await t.test('the start page of a French account loads the French dictionary', async () => {
    const { startPageHtml } = _req('src/profile/indexHtml.js');
    const { id } = await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
       VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [`${NAME}_fr`, `${NAME}_fr@example.org`],
    );
    await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'language', 'fr')`, [id]);
    // Like the request: row security shows the account only its own settings.
    const html = await asAccount(id, () => startPageHtml(id));
    assert.match(html, /<script src="\/locales\/fr\.js[^"]*" data-i18n-locale>/);
    assert.match(html, /<html[^>]*\slang="fr"/);
  });

  await t.test('an account without a language reads the fallback of its installation, a new one English', async () => {
    const { id } = await db.get('SELECT id FROM users WHERE username = $1', [`${NAME}_fr`]);
    await db.run(`DELETE FROM user_settings WHERE user_id = $1 AND key = 'language'`, [id]);
    const language = () => asAccount(id, () => testArea('settings').accountLanguage(id));
    assert.equal(await language(), 'de', 'enterMailServer() poses an installation from before migration 0321');
    await db.run(`DELETE FROM global_settings WHERE key = 'fallback_language'`);
    assert.equal(await language(), 'en');
  });

  await t.test('every mail of a French, Italian or English account speaks its language', async () => {
    for (const lang of ['fr', 'it', 'en']) {
      const before = sent.length;
      for (const kind of Object.keys(_req(`src/i18n/mailEn.js`).MAIL_EN.notice))
        await mailer.sendAccountNoticeMail(`${kind}-${lang}@example.org`, 'carol', kind, facts(lang));
      await mailer.sendSignInNoticeMail(
        'in@example.org',
        'carol',
        [{ kind: 'token', label: 'Tablet', at: new Date() }],
        {
          lang,
          lockToken: 'l',
        },
      );
      await mailer.sendHouseholdLinkedMail('hh@example.org', 'carol', 'bob', lang, 'l');
      const share = { to: 'guest@example.org', inviteeName: 'Dana', ownerName: 'Carol', lang };
      await mailer.sendShareInviteMail({
        ...share,
        url: 'https://brick.example/share#t=x',
        views: ['sets', 'finances'],
        expiresAt: new Date('2027-01-31T00:00:00Z'),
      });
      assert.match(String(sent.at(-1)?.text), DAY[lang]);
      await mailer.sendShareCodeMail({ ...share, code: '123456' });
      const alert = await mailer.buildAlertMail({
        lang,
        username: 'carol',
        setNumber: '10294-1',
        setName: 'Titanic',
        condition: 'N',
        direction: 'below',
        price: 600,
        threshold: 650,
        currency: 'CHF',
      });
      const mails = [...sent.slice(before), alert];
      assert.ok(mails.length > 10, `${lang}: only ${mails.length} mails`);
      for (const m of mails) {
        const text = plain(m);
        assert.doesNotMatch(text, GERMAN, `${lang}: ${m.subject}`);
        if (lang !== 'en')
          assert.doesNotMatch(text.replace(/BrickInventory Manager|Titanic/g, ''), ENGLISH, `${lang}: ${m.subject}`);
        assert.match(String(m.html), new RegExp(`<html lang="${lang}"`), `${lang}: ${m.subject}`);
      }
      assert.match(mails.map(plain).join('\n'), OWN[lang], lang);
    }
  });
});
