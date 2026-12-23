/**
 * Confirming a new address while signed in in the real browser, in the household on the phone: the confirmation page offers confirming as the main step
 * and the way back to the collection, the toast names the address, and without a pending address
 * confirming is no longer the suggested step.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  confirmedSignedIn() again location.replace('/') → red: “confirmation logged in” (no toast)
 *   B  „Registrieren“ again <p> / confirming stays btn-primary without a pending
 *      address → each red: “confirmation logged in”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold, holdsPart } = require('../helpers/inventory');
const { buildAndRequire } = require('../helpers/sources');
const { openedUser } = require('../helpers/personal');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

test('email confirmation', { timeout: 300_000 }, async t => {
  const NAME = `r14_${process.pid}`,
    WAITING = `${NAME}_wartet`;
  const app = await startApp(t, {
    name: NAME,
    holding: async (db, uid) => {
      await patternHousehold(db, uid);
      await db.run(
        `INSERT INTO part_catalog (part_number, part_name, category_name) VALUES ('99901', 'Rätselteil', '999') ON CONFLICT DO NOTHING`,
      );
      await holdsPart(db, uid, '99901', { setNumber: '10294-1', colorId: 0, quantity: 3 });
      await db.run(
        `INSERT INTO part_catalog (part_number, part_name, category_name) VALUES ('99902', 'Kennstein', 'Bricks') ON CONFLICT DO NOTHING`,
      );
      await holdsPart(db, uid, '99902', { setNumber: '10294-1', colorId: 0, quantity: 2 });
      await db.run(
        `INSERT INTO users (username, new_email, password_hash, is_active, email_verified, registration_pending)
      VALUES ($1, $2, 'x', true, false, true)`,
        [WAITING, `${WAITING}@example.org`],
      );
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, port, uid, settle } = app;
  // The startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  const smtpBefore = await db.all(
    "SELECT key, value FROM global_settings WHERE key IN ('smtp_host', 'smtp_user', 'registration_enabled')",
  );
  await db.run("DELETE FROM global_settings WHERE key IN ('smtp_host', 'smtp_user', 'registration_enabled')");
  /** @param {number} width @param {number} height */
  const phone = (width, height) =>
    b.tab('Emulation.setDeviceMetricsOverride', { width: width, height: height, deviceScaleFactor: 1, mobile: true });
  /** @param {string} percentValue */
  const font = percentValue => b.evaluate(`document.documentElement.style.fontSize = '${percentValue}'; true`);

  await phone(390, 844);

  await phone(320, 640);
  await font('200%');

  await font('');
  await b.tab('Emulation.clearDeviceMetricsOverride');
  await settle();

  await t.test('confirmation logged in', async () => {
    const { tokenDigest } = buildAndRequire()('src/account/deviceAuth/deviceToken.js');
    const NEW = `${NAME}-neu@example.org`,
      TOKEN = `r14-${process.pid}-${Date.now()}`;
    await db.run(
      `UPDATE users SET new_email = $2, new_email_token = $3, new_email_until = NOW() + INTERVAL '1 hour' WHERE id = $1`,
      [uid, NEW, tokenDigest(TOKEN)],
    );
    await b.tab('Page.navigate', { url: `http://127.0.0.1:${port}/verify?token=${TOKEN}` });
    await until(
      `(document.getElementById('verify-target')?.textContent || '').includes(${JSON.stringify(NEW)})`,
      'Ziel genannt',
    );
    const row =
      await b.evaluate(`({ main: document.getElementById('btn-verify').classList.contains('btn-primary'), back: ${text('#link-verify-to-login')},
      formular: { title: ${text('#panel-register h1')}, required: ['reg-user', 'reg-email', 'reg-pass', 'reg-pass2'].every(id => document.getElementById(id).required && document.getElementById(id).getAttribute('aria-required') === 'true'),
        rule: document.getElementById(document.getElementById('reg-pass').getAttribute('aria-describedby'))?.textContent } })`);
    assert.deepEqual(row, {
      main: true,
      back: '← Zurück zur Sammlung',
      formular: {
        title: 'Registrieren',
        required: true,
        rule: 'Mindestens 12 Zeichen, kein häufig verwendetes Passwort.',
      },
    });
    await b.evaluate(klick('#btn-verify'));
    await until(`getComputedStyle(document.getElementById('app')).display !== 'none'`, 'App offen');
    await until(
      `[...document.querySelectorAll('#toasts .toast')].some(x => x.textContent.includes(${JSON.stringify(`Neue Adresse ${NEW} bestätigt.`)}))`,
      'Toast',
    );
    assert.equal((await openedUser(buildAndRequire(), db, uid))?.email, NEW);
    // Nothing pending: confirming is no longer the suggested step.
    await b.tab('Page.navigate', { url: `http://127.0.0.1:${port}/verify?token=veraltet` });
    await until(
      `/wartet keine neue Adresse/.test(document.getElementById('verify-target')?.textContent || '')`,
      'nichts ausstehend',
    );
    assert.deepEqual(
      await b.evaluate(
        `[...document.getElementById('btn-verify').classList].filter(k => k === 'btn-primary' || k === 'btn-secondary')`,
      ),
      ['btn-secondary'],
    );
  });

  // Clean up here, not in t.after: there the pool from startApp ends first.
  for (const row of smtpBefore)
    await db.run('INSERT INTO global_settings (key, value) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
      row.key,
      row.value,
    ]);
});
