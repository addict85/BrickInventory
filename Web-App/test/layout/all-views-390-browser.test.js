/**
 * Every view at 390 px with all drawers open is never wider than the window, in real Chrome, in the household with a sub-account.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  .mon-table td again a flex row without wrapping → red: “all views at 390 px” (407 > 390)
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

/** @param {number | boolean} width @param {boolean | number} phone
 * @param {import('../helpers/app-browser').App['b']} b
 */
async function size(b, width, phone) {
  await b.tab('Emulation.setDeviceMetricsOverride', {
    width: width,
    height: phone ? 844 : 900,
    deviceScaleFactor: 1,
    mobile: phone,
  });
}

/** Every view at 390 px, all drawers open: the page is never wider than the window. The general
 * check (helpers/ui-check.js) measures with closed „Einzelne Aufträge“ and without a
 * failed job; that is how the overflow of the background jobs slipped through.
 * @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function allViews(_t, a) {
  const { b } = a;
  const findings = [];
  await size(b, 390, true);
  try {
    for (const path of [
      'sammlung',
      'teile',
      'minifiguren',
      'bauliste',
      'finanzen',
      'merkliste',
      'katalog',
      'hintergrund',
      'verwaltung',
      'konto',
      'gutscheine',
      'alarme',
      'lagerorte',
      'haushalt',
      'daten',
      'app',
    ]) {
      await b.evaluate(CLOSE);
      await b.evaluate(`location.hash = '#/${path}'; true`);
      await a.settle(5000);
      await b.evaluate(`(() => { const t = document.querySelector('.tab.active');
        t?.querySelectorAll('details').forEach(d => { d.open = true; });
        t?.querySelectorAll('#global-settings-grid > .ssec').forEach(x => x.classList.add('settings-active')); return true; })()`);
      await a.settle(3000);
      const m = await b.evaluate(
        `({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth })`,
      );
      if (m.sw > m.cw) findings.push(`${path}: ${m.sw} > ${m.cw}`);
    }
  } finally {
    await size(b, 1280, false);
  }
  assert.deepEqual(findings, []);
}

test('all views at 390 px', {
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
  const checks = [['all views at 390 px', allViews]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
