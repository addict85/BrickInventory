/**
 * On the phone sets and parts are only cards with the same toolbars, and switching to the phone width
 * redraws the collection, in real Chrome, in the household with a sub-account.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  tablesView() without phoneWidth() → red: “phone only cards, same toolbars” (the table stays)
 *   B  atPhoneSwitch() does not redraw the collection → red: “phone only cards, same toolbars” (timeout)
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
async function bars(_t, a) {
  const { b, until } = a;
  // Table chosen on the computer, then narrow: the collection shows cards without reloading.
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  await b.evaluate(`document.getElementById('vl').click(); true`);
  await until(`!!document.querySelector('#gallery table')`, 'Tabelle');
  await size(b, 390, true);
  try {
    await until(
      `!!document.querySelector('#gallery .sgrid') && !document.querySelector('#gallery table')`,
      'Karten am Telefon',
    );
    /** @type {Record<string, string[]>} */
    const rowList = {};
    for (const [hash, tab, ready] of [
      ['#/sammlung', 'gallery', '#gallery .sc'],
      ['#/teile', 'parts', '#tab-parts .part-card'],
    ]) {
      await go(a, hash, `!!document.querySelector('${ready}')`, tab);
      rowList[tab] =
        await b.evaluate(`[...document.querySelector('#tab-${tab} .filter-bar').children].filter(e => e.checkVisibility() && e.getBoundingClientRect().width > 2)
        .sort((x, y) => x.getBoundingClientRect().left - y.getBoundingClientRect().left).map(e => e.matches('.filter-button') ? 'Filter' + Math.round(e.getBoundingClientRect().width) : e.matches('.search-field') ? 'Suche' : e.className)`);
    }
    // Sets and parts both offer cards/list on the phone: a large collection is one tap from compact rows.
    assert.deepEqual(rowList.gallery, ['Filter44', 'Suche', 'vtgl']);
    assert.deepEqual(rowList.parts, rowList.gallery, 'Werkzeugleisten uneinheitlich');
  } finally {
    await size(b, 1280, false);
  }
  await until(`!!document.querySelector('#tab-parts .part-card')`, 'Teile am Rechner');
  const upper =
    await b.evaluate(`(() => { const r = s => Math.round(document.querySelector(s).getBoundingClientRect().top);
    return [r('#parts-search'), r('#tab-parts .filter-bar > .vtgl')]; })()`);
  assert.ok(Math.abs(upper[0] - upper[1]) < 4, `view toggle alone on the second line: ${upper}`);
  await b.evaluate(`document.getElementById('vg').click(); true`);
}

test('phone cards and toolbars', {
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
  const checks = [['phone only cards, same toolbars', bars]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
