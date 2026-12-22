/**
 * The background jobs in real Chrome, in the household with a sub-account: on the phone label and long hint of a run wrap inside the table, and the
 * overview names how many runs follow an error.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  .mon-table td again a flex row without wrapping → red: “background jobs” (407 > 390)
 *   B  „davon N nach Fehler“ never shown → red: “background jobs”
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
async function background(_t, a) {
  const { b, until } = a;
  await size(b, 390, true);
  try {
    await go(a, '#/hintergrund', `!!document.querySelector('#jobs-card .mon-single')`, 'Hintergrund');
    await b.evaluate(`document.querySelectorAll('#tab-monitor details').forEach(d => { d.open = true; }); true`);
    await a.settle(1000);
    const m = await b.evaluate(`({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
      role: !!document.querySelector('#jobs-card .mon-role')?.checkVisibility() })`);
    assert.ok(m.role, 'test data: label „Wiederholung nach Fehler“');
    assert.ok(m.sw <= m.cw, `page wider than the window: ${m.sw} > ${m.cw}`);
  } finally {
    await size(b, 1280, false);
  }
  await go(a, '#/hintergrund', `!!document.querySelector('.mon-services .mon-name')`, 'Dienste');
  const bunt = await b.evaluate(
    `[...document.querySelectorAll('.mon-services .mon-name')].filter(n => !n.querySelector('svg.mon-icon > use') || n.querySelector('[fill^="#"]')).length`,
  );
  assert.equal(bunt, 0, 'coloured pictograms instead of line icons');
  await until(`!!document.querySelector('.mon-kinds')`, 'Auftragsarten');
  const row = await b.evaluate(
    `[...document.querySelectorAll('.mon-kinds tbody tr')].find(z => /Wechselkurse/.test(z.textContent))?.textContent.replace(/\\s+/g, ' ')`,
  );
  assert.match(row, /davon \d+ nach Fehler/, 'failed attempt is missing in the overview');
  assert.notEqual(
    await b.evaluate(text('#settings-background h2')),
    await b.evaluate(text('#tab-monitor h1')),
    'section is named like the page',
  );
}

test('background jobs', {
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
  const checks = [['background jobs', background]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
