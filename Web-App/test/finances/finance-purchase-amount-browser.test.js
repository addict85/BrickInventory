/**
 * The finances in real Chrome, in the household with a sub-account: a purchase of one copy shows its amount without „je …“.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  (14.11.2026, without the column „Stückpreis“ since) purchaseAmount() also at quantity 1 with
 *      „je …“ → red: “finances”
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;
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

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function finances(_t, a) {
  const { b } = a;
  await go(a, '#/finanzen', `!!document.querySelector('#fin-tbl [data-fin-kind="sets"] tbody tr')`, 'Finanzen');
  // Since UX check 25 the unit price stands below the market value („je …“), only for more than one piece.
  const f = await b.evaluate(`(() => {
    const lines = [...document.querySelectorAll('[data-fin-kind="sets"] tbody tr')].map(z => ({
      menge: z.querySelector('.qbadge')?.textContent, per: z.querySelector('.fin-value .fin-per')?.textContent || '' }));
    return { lines, card: document.getElementById('fin-cost-basis-sub').textContent, line: ${text('#portfolio-chart')} }; })()`);
  const single = f.lines.filter((/** @type {{ menge: string; }} */ row) => row.menge === '×1');
  assert.ok(single.length >= 2, 'test data: rows with quantity 1');
  assert.deepEqual(
    single.filter((/** @type {{ per: unknown }} */ row) => row.per),
    [],
    'at quantity 1 the unit price is still next to the market value',
  );
  assert.doesNotMatch(f.card, /Verglichen wird nur/, 'explanation in the card twice');
  assert.doesNotMatch(f.line, /der Positionen mit Marktpreis/, 'explanation at the chart twice');
}

test('finances', {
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
  const checks = [['finances', finances]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
