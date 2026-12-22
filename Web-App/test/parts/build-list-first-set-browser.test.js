/**
 * The build list without a set says why it is locked and hides its generate button, in real Chrome, in the household with a sub-account.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  pl.first_set again without a reason → red: “build list” (lock without a reason); btn-pl-gen not
 *      hidden → red: same place (visible without a set)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;
const EN_PASS = 'en-Passwort-1';

/** @param {string} hash @param {string} ready @param {string} was
 * @param {import('../helpers/app-browser').App} a
 */
async function go(a, hash, ready, was) {
  await a.b.evaluate(CLOSE);
  await a.b.evaluate(`location.hash = ${JSON.stringify(hash)}; true`);
  await a.until(ready, was, 200);
  await a.settle(5000);
}

/** Since round 24 (N11) „Neu berechnen“ is missing entirely without a set; the empty state says once what to do.
 * @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function buildList(_t, a) {
  await go(a, '#/bauliste', `document.getElementById('tab-partslist').classList.contains('active')`, 'Bauliste');
  const k = await a.b.evaluate(`({ button: document.getElementById('btn-pl-gen').checkVisibility(),
    empty: document.getElementById('pl-sets').textContent.replace(/\\s+/g, ' ') })`);
  assert.equal(k.button, false, '„Neu berechnen“ visible without a set');
  assert.match(k.empty, /entsteht sofort/, 'empty state without instructions');
}

test('build list', {
  concurrency: 1,
  timeout: 600_000,
}, async t => {
  const name = `r23_${process.pid}`;
  const a = await startApp(t, {
    name,
    holding: async (db, uid) => {
      await require('../helpers/inventory').bricklinkAccess();
      await patternHousehold(db, uid);
      // Two open runs of one kind, one after errors: label and long hint on the phone.
      await db.run(`INSERT INTO jobs (type, due_at, attempts, max_attempts, error_message)
        VALUES ('exchange_rates', NOW() + interval '5 hours', 4, 6, 'getaddrinfo ENOTFOUND www.ecb.europa.eu https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist.zip')`);
      await db.run(`INSERT INTO jobs (type, due_at) VALUES ('exchange_rates', NOW() + interval '6 hours')`);
      const bcrypt = require(path.join(__dirname, '..', '..', 'node_modules', 'bcryptjs'));
      const en = await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified, is_admin)
         VALUES ($1, $2, $3, true, true, false) RETURNING id`,
        [`${name}_en`, `${name}_en@example.org`, await bcrypt.hash(EN_PASS, 4)],
      );
      await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'language', 'en')`, [en.id]);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  t.after(() => a.db.run(`DELETE FROM jobs WHERE type = 'exchange_rates' AND status = 'pending'`).catch(() => {}));
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App, name: string) => Promise<void>][]} */
  const checks = [['build list', buildList]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
