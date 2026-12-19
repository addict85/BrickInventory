/**
 * Role chip of the account management in the real browser: at 320 px (also with 200 % font)
 * the chip „Administrator“ stays inside the card and the page does not scroll sideways.
 * Revoking moved from the chip's X into „Weitere“ (UX review 6, W11); the menu and its
 * confirmation are checked in user-management-roles-ui.test.js.
 *
 * Counter-checks (measured 16.11.2026 and 02.12.2026, each on its own, bundle rebuilt):
 *   D  the chip with min-width:20rem and white-space:nowrap (02.12. on `.roles-cell .rb`) → red: “320 px, 200 %: nothing
 *      sticks out of the card” (100 %: the chip begins on the left outside the card). With the
 *      first version, which only checked the right edge, it stayed green.
 * Without the X the chip needs no breaking rule any more: removing the former
 * `.roles-cell .rb{max-width:100%;overflow-wrap:break-word}` stayed green (02.12.), so it went.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

test('role chip: 320 px and 200 %', { timeout: 200_000 }, async t => {
  const OTHERS = `rc_admin_${process.pid}`;
  const app = await startApp(t, { name: `rc_${process.pid}` });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db } = app;
  await db.run(
    `INSERT INTO users (username, email, password_hash, is_active, email_verified, is_admin) VALUES ($1, $2, 'x', true, true, true)`,
    [OTHERS, `${OTHERS}@example.org`],
  );
  t.after(() => db.run('DELETE FROM users WHERE username = $1', [OTHERS]).catch(() => {}));
  const CHIP = `[...document.querySelectorAll('#users-tbl tbody tr')].find(r => r.querySelector('strong')?.textContent === ${JSON.stringify(OTHERS)})?.querySelector('.roles-cell .rb')`;
  /** @param {number} width @param {boolean} phone */
  const metric = (width, phone) =>
    b.tab('Emulation.setDeviceMetricsOverride', {
      width: width,
      height: 800,
      deviceScaleFactor: 1,
      mobile: phone,
    });
  // Reload via another tab: the list then stands in the width that currently applies.
  const toList = async () => {
    await b.evaluate(`location.hash = '#/sammlung'; true`);
    await until(`document.getElementById('tab-gallery').classList.contains('active')`, 'Sammlung');
    await b.evaluate(`location.hash = '#/verwaltung/benutzer'; true`);
    await until(`!!(${CHIP})`, 'Chip am fremden Administrator');
  };
  const mass = () =>
    b.evaluate(`(() => { const el = ${CHIP}, card = el.closest('tr').getBoundingClientRect(), chip = el.getBoundingClientRect();
      return { text: el.textContent.trim(), page: document.documentElement.scrollWidth, win: innerWidth,
        ragt: chip.left < card.left - 0.5 || chip.right > card.right + 0.5 || el.scrollWidth > el.clientWidth + 1 }; })()`);

  await t.test('320 px, 200 %: nothing sticks out of the card', async () => {
    for (const font of ['', '200%']) {
      await b.evaluate(`document.documentElement.style.fontSize = '${font}'; true`);
      await metric(320, true);
      await toList();
      const m = await mass();
      assert.equal(m.text, 'Administrator');
      assert.equal(m.ragt, false, `${font || '100 %'}: the chip sticks out of the card`);
      assert.ok(m.page <= m.win, `${font || '100 %'}: page ${m.page} px wider than ${m.win} px`);
    }
    await b.evaluate(`document.documentElement.style.fontSize = ''; true`);
  });
});
