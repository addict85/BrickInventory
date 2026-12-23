/**
 * The steps that create lasting access ask for a fresh proof in the real browser: joining a
 * household and creating a QR code open the step-up dialog, which for an account with a second
 * factor asks for its code; cancelling creates nothing, the code then lets the step through.
 * Real server, real Chrome; the account is an administrator with a second factor (startApp).
 *
 * Counter-checks (measured 01.12.2026, each alone, bundle rebuilt):
 *   A  household.js back to a bare api() call → red: “joining a household asks for the factor's
 *      code” (no dialog; the server refuses with second_factor_required)
 *   B  withStepUp() sending the code as `code` regardless of codeField → red: the same test (the
 *      invitation code is replaced by the factor's code), and the QR test after it
 *   C  accesses.js back to a bare api() call → red: “a QR code only after the proof”
 *   D  (01.12.2026) household.js asking with confirmDelete() before withStepUp() again → red:
 *      “joining a household asks for the factor's code” (a yes/no dialog before the proof)
 *   E  (01.12.2026) a passkey button without passkeys back visible (.btn[hidden] rule removed)
 *      → red: the same test („Stattdessen Passkey verwenden“ shown although the account has none),
 *      and the QR test after it
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { buildAndRequire } = require('../helpers/sources');

// Without APP_BASE_URL the server refuses the QR code; http, so that the session cookie applies without TLS.
process.env.APP_BASE_URL = 'http://lego.example.org';

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
const stepUpOpen = `document.getElementById('stepup-modal').classList.contains('open')`;
const confirmOpen = `getComputedStyle(document.getElementById('confirm-modal')).display !== 'none'`;

test('step-up before lasting access in the browser', { timeout: 180_000 }, async t => {
  const MAIN = `sula_${process.pid}`;
  const app = await startApp(t, { name: `sub_${process.pid}` });
  if (app.reason) return t.skip(app.reason);
  const { b, until, db, uid, furtherCodes, settle } = app;
  await settle();
  buildAndRequire();
  const household = require('../helpers/sources').testServices().household;
  const main = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [MAIN, `${MAIN}@example.org`],
    )
  ).id;
  t.after(() => db.run('DELETE FROM users WHERE id = $1', [main]).catch(() => {}));
  // Both accounts of a household keep one currency: the main account takes the sub-account's.
  await db.run(
    `INSERT INTO user_settings (user_id, key, value)
     SELECT $1, 'currency', COALESCE((SELECT value FROM user_settings WHERE user_id = $2 AND key = 'currency'),
       (SELECT value FROM global_settings WHERE key = 'currency'), 'CHF')`,
    [main, uid],
  );
  const linked = async () =>
    !!(await db.get('SELECT 1 FROM account_links WHERE main_user_id = $1 AND sub_user_id = $2', [main, uid]));

  await t.test("joining a household asks for the factor's code", async () => {
    const { code } = await require('../helpers/sources').asAccount(main, () => household.createInvitation(main));
    // The household page comes with its part; the More page too, so the address opens it.
    await app.openView('household', 'haushalt');
    await until(`document.getElementById('household-redeem-box')?.checkVisibility()`, 'Household');
    await b.evaluate(`document.getElementById('household-redeem-code').value = ${JSON.stringify(code)};
      document.querySelector('[data-click="redeemHouseholdInvite"]').click(); true`);
    // One dialog: the question naming the main account and the proof together.
    await until(stepUpOpen, 'Step-up dialog');
    assert.equal(await b.evaluate(confirmOpen), false, 'a yes/no dialog before the proof');
    assert.equal(
      await b.evaluate(`document.getElementById('su-title').textContent`),
      `Konto «${MAIN}» Zugriff auf deinen Bestand geben?`,
    );
    assert.equal(await b.evaluate(`document.getElementById('su-code-wrap').hidden`), false, 'the code field');
    assert.equal(await b.evaluate(`document.getElementById('su-pw-wrap').hidden`), true, 'no password field');
    assert.equal(
      await b.evaluate(`document.getElementById('su-passkey').checkVisibility()`),
      false,
      'a passkey offered to an account without one',
    );
    assert.equal(await linked(), false, 'linked before the proof');
    await b.evaluate(`document.getElementById('su-code').value = ${JSON.stringify(furtherCodes[0])};
      document.getElementById('su-confirm').click(); true`);
    await until(`!(${stepUpOpen})`, 'Step-up dialog closed');
    await until(
      `[...document.querySelectorAll('#toasts .toast')].some(x => x.textContent.includes(${JSON.stringify(`Mit ${MAIN} verknüpft`)}))`,
      'Toast after linking',
    );
    assert.equal(await linked(), true, 'linked after the code');
  });

  await t.test('a QR code only after the proof', async () => {
    const image = `document.querySelector('#qr-code img')?.getAttribute('src') || ''`;
    // The app page comes with its part: its button exists once the page is open.
    await b.evaluate(`location.hash = '#/android-app'; true`);
    await until(`typeof document.getElementById('btn-gen-qr')?.onclick === 'function'`, 'QR button wired');
    await b.evaluate(klick('#btn-gen-qr'));
    await until(stepUpOpen, 'Step-up dialog');
    await b.evaluate(klick('#su-cancel'));
    await until(`!document.getElementById('btn-gen-qr').disabled`, 'button free again after cancelling');
    assert.equal(await b.evaluate(image), '', 'a code without the proof');
    await b.evaluate(klick('#btn-gen-qr'));
    await until(stepUpOpen, 'Step-up dialog again');
    await b.evaluate(`document.getElementById('su-code').value = ${JSON.stringify(furtherCodes[1])};
      document.getElementById('su-confirm').click(); true`);
    await until(`(${image}).startsWith('data:image/png')`, 'QR code after the code');
  });
});
