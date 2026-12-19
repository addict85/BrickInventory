/**
 * Switching the language in the profile: the texts the profile draws by script (description of the colour
 * scheme, passkeys, second factor, devices) follow at once, not only after a reload. A page behind the menu
 * (trash) as well.
 *
 * Counter-checks (measured 06.12.2026, each alone, bundle rebuilt):
 *   A  languageChanged in view-filters.js back to the five tab names → red: “profile texts follow …”
 *      (design hint German), and “a page behind the menu …”
 *   B  the reload hook of passkeys.js removed → red: same place (only #pk-surface German)
 *   C  the language-change hook of second-factor.js without the guard → red: “a setup in progress …”
 *      (#sf-key gone)
 *   D  loadTokens delays its first load by 1.5 s, wait for #tokens-tbl removed → red: “profile texts
 *      follow …” (“test data: German first”, devices empty, as in CI); with the wait green (07.12.2026)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

const GERMAN =
  /Hell und sachlich|Noch kein Passkey|Passkeys sind auf diesem Server|Eingerichtet ·|Wiederherstellungs|Keine weiteren Geräte|Zuletzt benutzt|Papierkorb ist leer/;

test('language switch in the profile', { timeout: 180_000 }, async t => {
  const app = await startApp(t, {
    name: `sprachwechsel_${process.pid}`,
    holding: (db, uid) => db.run('UPDATE users SET is_admin = false WHERE id = $1', [uid]),
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until } = app;
  const texts = `({ design: document.getElementById('design-hint').textContent,
    pk: document.getElementById('pk-surface').textContent.replace(/\\s+/g, ' ').trim(),
    sf: document.getElementById('sf-surface').textContent.replace(/\\s+/g, ' ').trim(),
    devices: document.getElementById('tokens-tbl').textContent.replace(/\\s+/g, ' ').trim() })`;
  /** @param {string} l */
  const language = l => `(() => { const s = document.getElementById('lang-select'); s.value = '${l}';
    s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;

  await b.evaluate(`location.hash = '#/konto'; true`);
  await until(
    `!!document.querySelector('#sf-surface [data-click="setupSecondFactor"]') && !!document.querySelector('#pk-surface p')
      && /\\S/.test(document.getElementById('design-hint').textContent)
      && /\\S/.test(document.getElementById('tokens-tbl').textContent)`,
    'profile',
  );

  await t.test('profile texts follow the language at once', async () => {
    const before = await b.evaluate(texts);
    assert.match(
      JSON.stringify(before),
      /Hell und sachlich[\s\S]*Noch kein Passkey[\s\S]*Zuletzt benutzt/,
      `test data: German first ${JSON.stringify(before)}`,
    );
    await b.evaluate(language('en'));
    await until(`document.documentElement.lang === 'en'`, 'English');
    await app.settle();
    const after = await b.evaluate(texts);
    assert.equal(after.design, 'Light and plain, blue accents.', JSON.stringify(after));
    assert.doesNotMatch(JSON.stringify(after), GERMAN, JSON.stringify(after));
    assert.equal(after.sf, 'Set up');
  });

  await t.test('a setup in progress survives the switch', async () => {
    await b.evaluate(`document.querySelector('#sf-surface [data-click="setupSecondFactor"]').click(); true`);
    await until(`document.getElementById('stepup-modal').classList.contains('open')`, 'step-up');
    await b.evaluate(`document.getElementById('su-pw').value = 'app-Passwort-1';
      document.getElementById('su-confirm').click(); true`);
    await until(`!!document.getElementById('sf-key')`, 'key');
    await b.evaluate(language('de'));
    await until(`document.documentElement.lang === 'de'`, 'German');
    await app.settle();
    assert.equal(await b.evaluate(`!!document.getElementById('sf-key')`), true, '#sf-key gone');
  });

  await t.test('a page behind the menu follows as well', async () => {
    await b.evaluate(`location.hash = '#/papierkorb'; true`);
    await until(`document.getElementById('tab-trash')?.classList.contains('active')`, 'trash');
    await app.settle();
    const de = await b.evaluate(`document.getElementById('tab-trash').innerText`);
    assert.match(de, /Papierkorb ist leer/, 'test data: the empty trash in German');
    await b.evaluate(language('en'));
    await until(`document.documentElement.lang === 'en'`, 'English');
    await app.settle();
    const en = await b.evaluate(`document.getElementById('tab-trash').innerText`);
    assert.match(en, /The trash is empty/);
    assert.doesNotMatch(en, GERMAN, en);
  });
});
