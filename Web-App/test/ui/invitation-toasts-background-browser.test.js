/**
 * Findings of UI review 13 in the real browser: the household invitation names
 * the inviting account, the code is readable, dialogs and confirmation page
 * say what is confirmed, toasts and floating button cover nothing,
 * and finances show missing prices without alarm and the curve also at 200 %.
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  redeemHouseholdInvite again without a check route (title “Einladung annehmen”)
 *      → red: “invitation names the main account”
 *   B  createInvitation again with randomBytes(24).base64url → red: “invitation code
 *      in groups of four” (format) and “invitation names the main account”
 *      (entered in lower case without dashes: expired)
 *   C  (30.11.2026) btn-sav-prof without withStepUp() → red: “email change with the code in the step-up dialog, the new address waits for its link”
 *   D  discardToasts again “all with a button stay” → red: “the view's toast closes on a switch”
 *   E  (11.12.2026) Delete branch removed in js/core/roving-grid.js → red: “delete cross: Del on the card”
 *   F  priceRow again with gift in the price box → red: “gift as a badge”
 *   G  jobIconSvg without imgDl and pdfJobs → red: “background jobs: every service
 *      with an icon”
 *   H  (01.12.2026) priceStatusBadge without the branch for missing BrickLink access → red:
 *      “price missing without BrickLink access: grey, the reason under the value card” (1 red
 *      triangle)
 *   M  (01.12.2026) showAccessHint() not called → red: the same test (no hint under the card)
 *   I  the rules .button-floating > span { display: none } removed → red:
 *      “floating button: only icon” (measured again 05.11.2026 with waiting for the state:
 *      red after 5 s at “floating button: icon only”)
 *   K  referenceLine without the space test at the top → red: “sub-account: purchase price
 *      label in the chart” (cut off at the top)
 *   L  showConfirmationTarget not called → red: “confirmation page names
 *      account and address”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold, holdsSet } = require('../helpers/inventory');
const { buildAndRequire } = require('../helpers/sources');
const { openedUser } = require('../helpers/personal');
const { LAYOUT } = require('../helpers/layout-measurement');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
const open = `getComputedStyle(document.getElementById('confirm-modal')).display !== 'none'`;
const stepUpOpen = `document.getElementById('stepup-modal').classList.contains('open')`;
const CODE = /^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){3}$/;

test('invitation, toasts, background jobs, price status', { timeout: 280_000 }, async t => {
  const NAME = `r13_${process.pid}`,
    KIND = `${NAME}_kind`,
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
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };
  const others = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [OTHERS, `${OTHERS}@example.org`],
    )
  ).id;
  t.after(() => db.run('DELETE FROM users WHERE id = $1', [others]).catch(() => {}));

  await t.test('invitation code in groups of four', async () => {
    await b.evaluate(klick('#tab-more [data-more-id="household"]'));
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

  await t.test("the view's toast closes on a switch", async () => {
    await geh('sammlung/set/99999-9');
    await until(
      `[...document.querySelectorAll('#toasts .toast')].some(x => /nicht in deiner Sammlung/.test(x.textContent))`,
      'Toast',
    );
    await b.evaluate(klick('.ntab[data-tab="parts"]'));
    await until(`document.getElementById('tab-parts').classList.contains('active')`, 'Parts');
    assert.equal(
      await b.evaluate(
        `[...document.querySelectorAll('#toasts .toast')].filter(x => /nicht in deiner Sammlung/.test(x.textContent)).length`,
      ),
      0,
    );
  });

  await t.test('delete cross: Del on the card', async () => {
    await geh('sammlung');
    await until(`!!document.querySelector('#gallery .sc')`, 'Collection');
    // Only once the collection has finished loading: a later rebuild would replace the
    // focused card, and Delete would go to the body of the page.
    await settle();
    // An own set (not shared with the sub-account): restorable, so Del deletes at once and offers undo.
    const row =
      await b.evaluate(`(() => { const t = document.querySelector('#gallery .sc[data-arg="75192-1"]'), k = t.querySelector('.tile-open'); k.focus();
      return { taste: k.getAttribute('aria-keyshortcuts'), cross: t.querySelector('.delbtn').tagName,
        focused: document.activeElement === k }; })()`);
    assert.deepEqual(row, { taste: 'Delete', cross: 'BUTTON', focused: true });
    for (const type of ['rawKeyDown', 'keyUp'])
      await b.tab('Input.dispatchKeyEvent', { type, key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 });
    await until(`!document.querySelector('#gallery .sc[data-arg="75192-1"]')`, 'deleted');
    assert.equal(await b.evaluate(open), false, 'Confirmation before something restorable');
    await b.evaluate(`[...document.querySelectorAll('#toasts .toast-action')].at(-1).click(); true`);
    await until(`!!document.querySelector('#gallery .sc[data-arg="75192-1"]')`, 'restored');
    await settle();
  });

  await t.test('gift as a badge', async () => {
    const row =
      await b.evaluate(`(() => { const k = [...document.querySelectorAll('#gallery .sc')].find(x => x.textContent.includes('10300-1'));
      return { plakette: k.querySelector('.sbadges .gift-badge')?.textContent, price: k.querySelector('.price-badge').textContent }; })()`);
    assert.equal(row.plakette, 'Geschenk');
    assert.doesNotMatch(row.price, /Geschenk/);
  });

  await t.test('background jobs: every service with an icon', async () => {
    await b.evaluate(klick('.ntab[data-tab="monitor"]'));
    await until(`document.querySelectorAll('.mon-services .mon-name').length >= 6`, 'Services');
    const without = await b.evaluate(
      `[...document.querySelectorAll('.mon-services .mon-name')].filter(n => !n.querySelector('svg.mon-icon *')).map(n => n.textContent.trim())`,
    );
    assert.deepEqual(without, []);
  });

  await t.test('price missing without BrickLink access: grey, the reason under the value card', async () => {
    const count = `({ rot: document.querySelectorAll('#fin-tbl tbody .pst-err').length, grau: document.querySelectorAll('#fin-tbl [data-fin-kind="sets"] tbody .pst-empty').length })`;
    // The table of the previous visit is still there for a moment; wait until it marks all held sets.
    /** @param {number} sets */
    const chars = async sets => {
      await geh('sammlung');
      await geh('finanzen');
      await until(`(c => c.rot + c.grau === ${sets})(${count})`, `Finances with ${sets} sets marked`, 300);
      return b.evaluate(count);
    };
    // Without BrickLink access nothing is fetched, so nothing failed: no alarm, but the reason.
    await holdsSet(db, app.uid, '60001-1', 1, { price: 20, addedAt: '2026-06-03T10:00:00Z' });
    assert.deepEqual(await chars(1), { rot: 0, grau: 1 }, 'missing access is no failed fetch');
    assert.match(await b.evaluate(text('#fin-access-hint')), /Ohne BrickLink-Zugang gibt es keine Marktpreise/);
    assert.equal(
      await b.evaluate(`!!document.querySelector('#fin-access-hint [data-click="openBricklinkSettings"]')`),
      true,
      'an administrator gets the way to enter the access',
    );
    for (const nr of ['60002-1', '60003-1', '60004-1', '60005-1', '60006-1'])
      await holdsSet(db, app.uid, nr, 1, { price: 20, addedAt: '2026-06-03T10:00:00Z' });
    assert.deepEqual(await chars(6), { rot: 0, grau: 6 }, 'if it is missing almost everywhere, it is no alarm');
    await db.run(`DELETE FROM set_acquisitions WHERE user_id = $1 AND set_number LIKE '6000_-1'`, [app.uid]);
    await db.run(`DELETE FROM sets WHERE user_id = $1 AND set_number LIKE '6000_-1'`, [app.uid]);
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  await t.test('sub-account: purchase price label in the chart', async () => {
    const kid = (await db.get('SELECT id FROM users WHERE username = $1', [KIND])).id;
    await geh('sammlung');
    await geh('finanzen');
    await b.evaluate(
      `(() => { const s = document.getElementById('scope-finance'); s.value = '${kid}'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    );
    await until(
      `/Kaufpreis .*210[.,]00/.test(document.querySelector('#portfolio-chart .cost-basis-line')?.textContent || '')`,
      'Kaufpreislinie',
      200,
    );
    const findings = (await b.evaluate(LAYOUT(true))).filter((/** @type {string} */ f) => /Diagramm/.test(f));
    assert.deepEqual(findings, []);
    assert.doesNotMatch(
      await b.evaluate(text('#portfolio-chart .cost-basis-line')),
      /gesamt|bewertete/,
      'short on the phone',
    );
    await b.evaluate(
      `(() => { const s = document.getElementById('scope-finance'); s.value = 'all'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`,
    );
  });

  await t.test('floating button: icon only', async () => {
    const button = `(() => { const k = document.querySelector('#tab-gallery .button-floating');
      return { breit: Math.round(k.getBoundingClientRect().width), text: k.querySelector('span').checkVisibility(), name: k.getAttribute('aria-label') }; })()`;
    // Under load scroll event and recomputation come late: the wait is for
    // the state (at most 5 s), checked afterwards — a fixed pause tipped over.
    /** @param {string} condition */
    const sobald = async condition => {
      for (
        let i = 0;
        i < 50 && !(await b.evaluate(`(() => { const z = ${button}; return ${condition}; })()`).catch(() => false));
        i++
      )
        await sleep(100);
    };
    await geh('sammlung');
    await until(`document.querySelectorAll('#gallery .sc').length >= 4`, 'Kacheln');
    await b.evaluate(`scrollTo(0, 0); true`);
    await sobald('z.text');
    assert.equal((await b.evaluate(button)).text, true, 'at the top with a label');
    await b.evaluate(`scrollTo(0, 400); true`);
    await sobald('!z.text && z.breit === 56');
    assert.deepEqual(
      await b.evaluate(button),
      { breit: 56, text: false, name: 'Set hinzufügen' },
      'only the icon when scrolling',
    );
    await b.evaluate(`scrollTo(0, 0); document.documentElement.style.fontSize = '200%'; true`);
    await sobald('!z.text && z.breit <= 120');
    try {
      const row = await b.evaluate(button);
      assert.equal(row.text, false, 'only the icon at 200 %');
      assert.ok(row.breit <= 120, `schmal: ${row.breit} px`);
    } finally {
      await b.evaluate(`document.documentElement.style.fontSize = ''; true`);
    }
  });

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
