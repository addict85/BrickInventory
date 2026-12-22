/**
 * Changing the email address in the real browser, in the household: the code goes into the step-up dialog, the new address waits for its
 * link, and the confirmation page names account and address.
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  (30.11.2026) btn-sav-prof without withStepUp() → red: “email change with the code in the step-up
 *      dialog, the new address waits for its link”
 *   B  showConfirmationTarget not called → red: “confirmation page names
 *      account and address”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { buildAndRequire } = require('../helpers/sources');
const { openedUser } = require('../helpers/personal');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
const open = `getComputedStyle(document.getElementById('confirm-modal')).display !== 'none'`;

test('email change', { timeout: 280_000 }, async t => {
  const NAME = `r13_${process.pid}`,
    OTHERS = `r13x_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, port, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  buildAndRequire();
  const others = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [OTHERS, `${OTHERS}@example.org`],
    )
  ).id;
  t.after(() => db.run('DELETE FROM users WHERE id = $1', [others]).catch(() => {}));

  await t.test('email change with the code in the step-up dialog, the new address waits for its link', async () => {
    await b.evaluate(klick('.umenu-item[data-arg="profile"]'));
    await until(`!!document.getElementById('prof-email').value`, 'Profile');
    await b.evaluate(
      `document.getElementById('prof-email').value = 'neu-${process.pid}@example.org'; document.getElementById('btn-sav-prof').click(); true`,
    );
    await until(`document.getElementById('stepup-modal').classList.contains('open')`, 'Step-up');
    await b.evaluate(`document.getElementById('su-code').value = ${JSON.stringify(app.furtherCodes[0])};
      document.getElementById('su-confirm').click(); true`);
    const fresh = async () => (await openedUser(buildAndRequire(), db, app.uid))?.new_email;
    for (let i = 0; i < 50 && (await fresh()) !== `neu-${process.pid}@example.org`; i++) await sleep(100);
    assert.equal(await fresh(), `neu-${process.pid}@example.org`, 'the new address waits for its link');
    assert.equal(await b.evaluate(open), false, 'a dialog opened');
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  await t.test('confirmation page names account and address', async () => {
    const raw = `r13-${process.pid}-link`;
    await db.run(
      `UPDATE users SET new_email = $2, new_email_token = encode(sha256($3::bytea), 'hex'),
      new_email_until = NOW() + INTERVAL '1 hour' WHERE id = $1`,
      [app.uid, `neu-${process.pid}@example.org`, raw],
    );
    await b.tab('Page.navigate', { url: `http://127.0.0.1:${port}/verify?token=${raw}` });
    await until(
      `/neu-${process.pid}@example\\.org/.test(document.getElementById('verify-target')?.textContent || '')`,
      'Target named',
    );
    assert.match(await b.evaluate(text('#verify-target')), new RegExp(`Konto «${NAME}»`));
  });
});
