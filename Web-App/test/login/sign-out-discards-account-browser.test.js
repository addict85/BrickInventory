/**
 * Signing out discards the previous account in real Chrome, in the household with a sub-account: the admin signs out, an English account signs in and
 * sees nothing of the household, in its own language.
 *
 * Counter-checks (measured 14.11.2026, each on its own, bundle rebuilt):
 *   A  logout without reloading (only showLogin) → red: “signing out discards the previous account”
 *      (r23_…_kind, „199,99“, „Alle Themen“, „Sets im Katalog“)
 *   B  bim_lang kept on logout → red: same place („Anmeldemaske nicht in der Browsersprache“)
 *   C  zoom button without data-i18n-aria → red: “signing out discards the previous account” (aria-label
 *      German)
 * Counter-check (planned, verify in test phase):
 *   D  login-panels.js without its languageChanged handler, the English file delayed until after the
 *      session check → red: same place (title „Anmelden – BrickInventory“; seen on CI, 1e2b7e30)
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

/** @param {import('node:test').TestContext} _t @param {string} name
 * @param {import('../helpers/app-browser').App} a
 */
async function signOut(_t, a, name) {
  const { b, until } = a;
  // State of the admin: users, background, set dialog with purchase prices, catalog, finances.
  await go(a, '#/verwaltung', `!!document.querySelector('#users-tbl .user-name')`, 'Benutzerverwaltung');
  await go(a, '#/hintergrund', `!!document.querySelector('#monitor-content .mon-services')`, 'Hintergrund');
  await go(a, '#/katalog', `!!document.querySelector('#catalog-grid .sc')`, 'Katalog');
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc[data-arg="21318-1"]')`, 'Sammlung');
  await b.evaluate(`document.querySelector('#gallery .sc[data-arg="21318-1"]').click(); true`);
  await until(`/199,99/.test(document.getElementById('m-det').textContent)`, 'Set-Dialog');
  await b.evaluate(CLOSE);
  await go(a, '#/finanzen', `document.getElementById('tab-finance').classList.contains('active')`, 'Finanzen');

  await b.evaluate(`window.__alt = true; document.getElementById('btn-logout').click(); true`);
  await until(
    `!window.__alt && typeof document.getElementById('btn-login')?.onclick === 'function' && getComputedStyle(document.getElementById('login-screen')).display !== 'none'`,
    'Anmeldemaske',
    300,
  );
  // The browser speaks English (Chrome without a language choice: en-US), the account before it German.
  const mask = { title: await b.evaluate(`document.title`), button: await b.evaluate(text('#btn-login')) };

  await b.evaluate(`document.getElementById('lu').value = ${JSON.stringify(`${name}_en`)};
    document.getElementById('lp').value = ${JSON.stringify(EN_PASS)}; document.getElementById('btn-login').click(); true`);
  await until(`getComputedStyle(document.getElementById('app')).display !== 'none'`, 'englisch angemeldet', 300);
  await until(
    `document.documentElement.lang === 'en' && !!document.querySelector('#gallery .empty')`,
    'leere Sammlung',
  );
  await a.settle();
  const dom = await b.evaluate(`({ html: document.body.innerHTML, title: document.title,
    live: document.getElementById('match-live').textContent, theme: document.querySelector('#gtheme option[value=""]').textContent,
    zoom: document.getElementById('pdf-viewer-zoom')?.getAttribute('aria-label') ?? null })`);
  const foreign = [`${name}_kind`, '199,99', 'Alle Themen', 'Sets im Katalog', 'Finanzen'].filter(s =>
    dom.html.includes(s),
  );
  assert.deepEqual(foreign, [], "the previous account's state in the document");
  assert.deepEqual(
    mask,
    { title: 'Sign in – BrickInventory', button: 'Sign in' },
    'login form not in the browser language',
  );
  assert.equal(dom.title, 'Sets – BrickInventory');
  assert.equal(dom.live, '');
  assert.equal(dom.theme, 'All themes');
  // The PDF viewer joins with its first opening; a mounted one speaks the new account's language.
  if (dom.zoom !== null) assert.equal(dom.zoom, '100% – reset zoom (key 0)');

  // Empty collection: one labelled import per width, in the language of the new account — the menu on the
  // desktop, the empty state's button on the phone (where the menu is only •••).
  const importButton = `[...document.querySelectorAll('#gallery .empty [data-click="importInto"]')].filter(x => x.checkVisibility()).map(x => x.innerText.trim())`;
  const menu = `document.querySelector('#tab-gallery .import-menu .import-text')`;
  await until(
    `${menu}.checkVisibility() && ${menu}.innerText.trim() === 'Import' && (${importButton}).length === 0`,
    'Import-Knopf am Rechner',
  );
  await size(b, 390, true);
  try {
    await until(`(${importButton}).join() === 'Import'`, 'Import-Knopf am Telefon');
  } finally {
    await size(b, 1280, false);
  }
}

test('signing out', {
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
  const checks = [['signing out discards the previous account', signOut]];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), name));
});
