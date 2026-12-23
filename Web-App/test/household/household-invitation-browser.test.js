/**
 * The household invitation in the real browser, in the household: the code is readable in groups of four, also typed in lower case without
 * dashes, and the step-up dialog names the inviting account and what it gets.
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  redeemHouseholdInvite again without a check route (title “Einladung annehmen”)
 *      → red: “invitation names the main account”
 *   B  createInvitation again with randomBytes(24).base64url → red: “invitation code
 *      in groups of four” (format) and “invitation names the main account”
 *      (entered in lower case without dashes: expired)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { buildAndRequire } = require('../helpers/sources');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
const stepUpOpen = `document.getElementById('stepup-modal').classList.contains('open')`;
const CODE = /^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/;

test('household invitation', { timeout: 280_000 }, async t => {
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
  const household = require('../helpers/sources').testServices().household;
  const others = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [OTHERS, `${OTHERS}@example.org`],
    )
  ).id;
  t.after(() => db.run('DELETE FROM users WHERE id = $1', [others]).catch(() => {}));

  await t.test('invitation code in groups of four', async () => {
    // The household page comes with its part; the More page too, so the address opens it.
    await app.openView('household', 'haushalt');
    await until(`document.getElementById('household-invite-box')?.checkVisibility()`, 'Household');
    await b.evaluate(klick('[data-click="createHouseholdInvite"]'));
    await until(`!!document.getElementById('household-invite-code').value`, 'Code created');
    assert.match(await b.evaluate(`document.getElementById('household-invite-code').value`), CODE);
  });

  await t.test('invitation names the main account', async () => {
    const { code } = await require('../helpers/sources').asAccount(others, () => household.createInvitation(others));
    assert.match(code, CODE);
    assert.match(
      await b.evaluate(text('#household-redeem-box')),
      /sieht und bearbeitet danach deine Sammlung; du kannst die Verknüpfung jederzeit lösen/,
    );
    // As typed: lower case and without dashes.
    await b.evaluate(`document.getElementById('household-redeem-code').value = ${JSON.stringify(code.replace(/-/g, '').toLowerCase())};
      document.querySelector('[data-click="redeemHouseholdInvite"]').click(); true`);
    await until(stepUpOpen, 'Confirmation with the proof');
    assert.equal(await b.evaluate(text('#su-title')), `Konto «${OTHERS}» Zugriff auf deinen Bestand geben?`);
    assert.match(
      await b.evaluate(text('#su-msg')),
      new RegExp(
        `Das Konto «${OTHERS}» erhält Lese- und Schreibzugriff auf deinen ganzen Bestand.*Mehr → Haushalt mit «Verknüpfung lösen»`,
      ),
    );
    await b.evaluate(klick('#su-cancel'));
    await until(`!(${stepUpOpen})`, 'Dialog zu');
    // A wrong code opens no dialog, and without login the route reveals nothing.
    await b.evaluate(`document.getElementById('household-redeem-code').value = 'AAAA-BBBB-CCCC-DDDD';
      document.querySelector('[data-click="redeemHouseholdInvite"]').click(); true`);
    await until(
      `/abgelaufen|ungültig/i.test(document.getElementById('household-redeem-code-error')?.textContent || '')`,
      'Refusal at the code field',
    );
    assert.equal(await b.evaluate(stepUpOpen), false);
    const foreign = await fetch(`http://127.0.0.1:${port}/api/v2/settings/household/redeem/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    });
    assert.equal(foreign.status, 401);
    assert.doesNotMatch(await foreign.text(), new RegExp(OTHERS));
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
});
