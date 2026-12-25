/**
 * The user management offers no actions against the own account, in the real browser.
 *
 * Counter-checks (measured 04.11.2026, each on its own, bundle rebuilt):
 *   A  userActions() without the exception for the own account → red:
 *      “no actions against the own account”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

test('own account', { timeout: 280_000 }, async t => {
  const app = await startApp(t, { name: `r11_${process.pid}`, holding: patternCollection, allDesigns: true });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, db } = app;
  /** @param {string} path */
  const geh = async path => {
    await b.evaluate(`location.hash = '#/${path}'; true`);
    await sleep(300);
  };

  await t.test('no actions against the own account', async () => {
    const OTHERS = `r11_andere_${process.pid}`;
    await db.run(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, 'x', true, true)`,
      [OTHERS, `${OTHERS}@example.org`],
    );
    t.after(() => db.run('DELETE FROM users WHERE username = $1', [OTHERS]).catch(() => {}));
    await geh('verwaltung/benutzer');
    await until(
      `[...document.querySelectorAll('#users-tbl tr')].some(r => r.textContent.includes(${JSON.stringify(OTHERS)}))`,
      'Benutzerliste',
      100,
    );
    const row =
      await b.evaluate(`(() => { const line = n => [...document.querySelectorAll('#users-tbl tbody tr')].find(r => r.querySelector('strong')?.textContent === n);
      const owned = line(${JSON.stringify(`r11_${process.pid}`)}), others = line(${JSON.stringify(OTHERS)});
      return { owned: owned.querySelectorAll('button').length, otherDirect: others.querySelectorAll('.user-actions > button').length,
        otherMore: others.querySelectorAll('.v-more .more-list button').length }; })()`);
    assert.equal(row.owned, 0, 'no actions against the own account');
    assert.deepEqual(
      [row.otherDirect, row.otherMore],
      [1, 3],
      'password directly; deactivate, „Zum Administrator machen“ and delete behind „Weitere“',
    );
  });
});
