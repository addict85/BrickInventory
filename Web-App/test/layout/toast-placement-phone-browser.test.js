/**
 * On the phone the toasts sit at the bottom, where a form ends in its primary button. Setting up the second
 * factor at 390 px showed "Zweiter Faktor eingerichtet" right over "Ich habe die Codes gesichert".
 *
 * Counter-checks (measured 06.12.2026, each alone, bundle rebuilt):
 *   A  placeSoon() never called (after appending, on focusin, on scroll) → red: “the confirmation does
 *      not cover the next button” (toast 723–768 px over #sf-saved 736–780 px)
 *   B  rule #toasts…toasts-top removed from mobile.css → red: same place
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { buildAndRequire } = require('../helpers/sources');

test('toasts on the phone leave the focused button free', { timeout: 180_000 }, async t => {
  const app = await startApp(t, {
    name: `toastplatz_${process.pid}`,
    phone: true,
    // A normal account sets up its factor itself; administrators already have one.
    holding: (db, uid) => db.run('UPDATE users SET is_admin = false WHERE id = $1', [uid]),
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until } = app;
  await b.evaluate(`location.hash = '#/konto'; true`);
  await until(`!!document.querySelector('#sf-surface [data-click="setupSecondFactor"]')`, 'profile');
  // On the phone the account shows one section at a time.
  await b.evaluate(`document.querySelector('.account-nav a[data-arg="account-t-sf"]').click(); true`);
  await b.evaluate(`document.querySelector('#sf-surface [data-click="setupSecondFactor"]').click(); true`);
  await until(`document.getElementById('stepup-modal').classList.contains('open')`, 'step-up');
  await b.evaluate(`document.getElementById('su-pw').value = 'app-Passwort-1';
    document.getElementById('su-confirm').click(); true`);
  await until(`!!document.getElementById('sf-key')`, 'key');

  await t.test('the confirmation does not cover the next button', async () => {
    const zf = buildAndRequire()('src/factors/secondFactor.js');
    const secret = (await b.evaluate(`document.getElementById('sf-key').textContent`)).replace(/\s+/g, '');
    const code = zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now()));
    await b.evaluate(`document.getElementById('sf-code').value = ${JSON.stringify(String(code))};
      document.getElementById('sf-confirm').click(); true`);
    await until(
      `!!document.getElementById('sf-saved') && document.getElementById('toasts').children.length > 0`,
      'codes',
    );
    // Scrolled as far as the button goes: the worst case, the button at the bottom edge.
    await b.evaluate(`document.getElementById('sf-saved').scrollIntoView({ block: 'end' });
      new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
    const m = await b.evaluate(`(() => {
      const r = e => { const x = e.getBoundingClientRect(); return { top: x.top, bottom: x.bottom, left: x.left, right: x.right }; };
      const button = document.getElementById('sf-saved');
      return { focus: document.activeElement?.id, button: r(button),
        toasts: [...document.getElementById('toasts').children].map(e => ({ text: e.textContent.trim(), ...r(e) })) };
    })()`);
    assert.equal(m.focus, 'sf-saved');
    assert.ok(
      m.toasts.some((/** @type {{ text: string; }} */ x) => /Zweiter Faktor eingerichtet/.test(x.text)),
      `test data: confirmation shown ${JSON.stringify(m)}`,
    );
    /** @param {{ bottom: number; top: number; }} x */
    const covers = x => x.bottom > m.button.top && x.top < m.button.bottom;
    assert.deepEqual(m.toasts.filter(covers), [], JSON.stringify(m));
  });
});
