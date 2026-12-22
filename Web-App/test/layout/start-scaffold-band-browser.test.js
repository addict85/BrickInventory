/**
 * The start scaffold leaves room for the Rebrickable band when the account has no key, in real Chrome, in the household with a sub-account.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  theme-boot.js does not set data-rb-band → red: “start scaffold”
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const EN_PASS = 'en-Passwort-1';

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function startupScaffold(_t, a) {
  const { b, until } = a;
  // The scaffold measures itself before the app removes it; it is compared with the finished page.
  const { identifier } = await b.tab('Page.addScriptToEvaluateOnNewDocument', {
    source: `document.addEventListener('DOMContentLoaded', () => { const r = s => document.querySelector(s)?.getBoundingClientRect().top;
      window.__sg = { tile: r('#start-skeleton .sg-tiles i'), band: document.documentElement.hasAttribute('data-rb-band'),
        extra: getComputedStyle(document.querySelector('#start-skeleton .sg-extra')).display }; });`,
  });
  try {
    await b.evaluate(
      `localStorage.removeItem('bim_rb_hint_dismissed:' + ${a.uid}); window.__alt = true; location.reload(); true`,
    );
    await until(
      `!window.__alt && !!document.querySelector('#gallery .sc') && !document.getElementById('start-skeleton')`,
      'App nach Neuladen',
      300,
    );
    await a.settle();
    const m =
      await b.evaluate(`({ sg: window.__sg, card: document.querySelector('#gallery .sc').getBoundingClientRect().top,
      band: !document.getElementById('rb-hint').hidden })`);
    assert.ok(m.band, 'test data: band without a Rebrickable key');
    assert.ok(m.sg.band, 'scaffold without room for the band');
    assert.notEqual(m.sg.extra, 'none', '„Manager“ is missing in the scaffold');
    assert.ok(Math.abs(m.sg.tile - m.card) < 30, `Kacheln springen um ${Math.round(m.card - m.sg.tile)} px`);
  } finally {
    await b.tab('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}

test('start scaffold', {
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
  const checks = [['start scaffold', startupScaffold]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
