/**
 * The set detail in real Chrome, in the household with a sub-account: the price line names the mean of several purchases as „Ø Kaufpreis“.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  „Ø Kaufpreis“ never chosen → red: “set detail”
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
async function setDetail(_t, a) {
  const { b, until } = a;
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc[data-arg="21318-1"]')`, 'Sammlung');
  await b.evaluate(`document.querySelector('#gallery .sc[data-arg="21318-1"]').click(); true`);
  await until(`!!document.querySelector('#m-sparkline-content svg')`, 'Preisverlauf');
  assert.match(await b.evaluate(text('#m-sparkline-content')), /Ø Kaufpreis 205,00/, 'mean of two purchases');
  // The alert is folded in „Preise“; open it like a user before typing.
  await b.evaluate(`(() => { document.getElementById('m-alert-fold').open = true; const f = document.getElementById('m-alert-val'); f.value = '150';
    f.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until(`/aktiv/.test(${text('#m-alert-state')})`, 'Alarm gespeichert');
  const situation =
    await b.evaluate(`(() => { const s = document.getElementById('m-alert-state'), l = s.parentElement.querySelector('.close-view');
    return { mark: s.classList.contains('alert-badge'), lower: s.getBoundingClientRect().bottom, link: l.getBoundingClientRect().top }; })()`);
  assert.ok(situation.mark, 'condition as a badge');
  assert.ok(
    situation.link >= situation.lower - 1,
    `„Alle Preisalarme“ not on a row of its own: ${JSON.stringify(situation)}`,
  );
  const field = await b.evaluate(`(() => { const f = document.getElementById('instr-desc');
    return { style: f.getAttribute('style'), height: f.getBoundingClientRect().height, balken: getComputedStyle(document.querySelector('#set-modal .modal')).scrollbarWidth }; })()`);
  assert.equal(field.style, null, 'Inline-Stil am Beschreibungsfeld');
  assert.ok(field.height >= 36, `description field ${field.height} px high`);
  assert.equal(field.balken, 'thin', 'scrollbar in the dialog like the one of the page');
  await b.evaluate(`(() => { const f = document.getElementById('m-alert-val'); f.value = '';
    f.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await a.settle(3000);
  await b.evaluate(CLOSE);
}

test('set detail', {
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
  const checks = [['set detail', setDetail]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
