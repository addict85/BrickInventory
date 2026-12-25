/**
 * The user management in the real browser, in a household (sub-account with the same set): the delete dialog names the account it deletes, and on the phone a user card
 * starts with the name.
 *
 * Counter-checks (measured 04.11.2026, each alone, bundle or dist rebuilt):
 *   A  delUser again with tText('users.delete.title') and the button
 *      confirm.btn.account_delete → red: “delete dialog names the account”
 *   B  .user-tbl rules removed in mobile.css → red: “user card starts
 *      with the name”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

test('user management', { timeout: 280_000 }, async t => {
  const NAME = `r12_${process.pid}`,
    OTHERS = `r12x_${process.pid}`;
  const app = await startApp(t, { name: NAME, holding: patternHousehold });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db, settle } = app;
  // Startup loads settings and prices afterwards; only then is the state fixed.
  await settle();
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };
  /** @param {boolean} an */
  const phone = an =>
    b.tab(
      'Emulation.setDeviceMetricsOverride',
      an
        ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }
        : { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
    );

  await t.test('delete dialog names the account', async () => {
    await db.run(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true)`,
      [OTHERS, `${OTHERS}@example.org`],
    );
    await geh('verwaltung/benutzer');
    await until(
      `[...document.querySelectorAll('#users-tbl tr')].some(r => r.textContent.includes(${JSON.stringify(OTHERS)}))`,
      'Benutzerliste',
      100,
    );
    for (const [action, title] of /** @type {[string, RegExp][]} */ ([
      ['delUser', /^Konto «r12x_\d+» löschen\?$/],
      ['toggleAdmin', /^«r12x_\d+» zum Administrator machen\?$/],
      ['toggleActive', /^Konto «r12x_\d+» deaktivieren\?$/],
    ])) {
      await b.evaluate(`(() => { const z = [...document.querySelectorAll('#users-tbl tbody tr')].find(r => r.querySelector('strong')?.textContent === ${JSON.stringify(OTHERS)});
        z.querySelector('[data-click="${action}"]').click(); return true; })()`);
      await until(`getComputedStyle(document.getElementById('confirm-modal')).display !== 'none'`, `Dialog ${action}`);
      assert.match(await b.evaluate(text('#cd-title')), title);
      if (action === 'delUser')
        assert.match(await b.evaluate(text('#cd-confirm')), new RegExp(`${OTHERS}» endgültig löschen`));
      await b.evaluate(klick('#cd-cancel'));
      await until(`getComputedStyle(document.getElementById('confirm-modal')).display === 'none'`, 'Dialog zu');
    }
    await db.run('DELETE FROM users WHERE username = $1', [OTHERS]);
  });

  // ── Phone ─────────────────────────────────────────────────────────────────
  await phone(true);

  await t.test('user card starts with the name', async () => {
    await geh('verwaltung/benutzer');
    await until(`!!document.querySelector('#users-tbl tbody tr')`, 'Benutzerliste');
    const row = await b.evaluate(`(() => { const lines = [...document.querySelectorAll('#users-tbl tbody tr')];
      return { first: lines.map(r => [...r.cells].find(c => c.checkVisibility()).textContent.trim()), names: lines.map(r => r.querySelector('strong').textContent),
        ids: [...document.querySelectorAll('#users-tbl .user-id')].filter(c => c.checkVisibility()).length }; })()`);
    assert.ok(row.names.includes(NAME), 'Test data: the own account is in the list');
    assert.deepEqual(row.first, row.names, 'every card starts with the name');
    assert.equal(row.ids, 0, 'the ID is not shown on the phone');
  });
});
