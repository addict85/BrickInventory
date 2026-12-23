/**
 * Small details, in the real app: the setup wizard asks for the currency first
 * and saves it for the account and as the default; the sort options come in pairs; the empty
 * collection points at the button on the page; German paths with the old ones as aliases; every
 * password field of the forced change and of the step-up can be revealed; a set's detail shows
 * its delete button itself and an unknown purchase price as such; the Merkliste carries a bookmark.
 *
 * Counter-checks (measured 01.12.2026, each alone, bundle rebuilt):
 *   A  'currency' removed from the wizard's steps (setup.js) → red: “the wizard asks for the
 *      currency first”
 *   B  saveCurrencyStep() without default_currency → red: “… and saves it as the default”
 *   C  name_desc hidden again in index.html → red: “sort options in pairs”
 *   D  the alias table removed from router.js → red: “old paths still open their view”
 *      (12.12.2026: also without its entry `einstellungen`, red at “#/einstellungen → settings”)
 *   E  (measured) the toggle next to required-new removed → red: “the start password can be revealed after
 *      signing out”
 *   F  (18.12.) btn-md back in the footer outside “Weitere Aktionen” → red: “deleting waits in More actions …”
 *   G  acquisitionPrice() returns '' for a missing price again → red: “unknown purchase price”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

test('UX details', { timeout: 240_000 }, async t => {
  const a = await startApp(t, {
    name: `uxdet_${process.pid}`,
    currency: null,
    holding: async db => {
      // The wizard opens over an empty collection while setup is not finished.
      await db.run(`DELETE FROM global_settings WHERE key IN ('einrichtung_erledigt', 'default_currency')`);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle, db, uid, furtherCodes } = a;
  /** @param {string} id */
  const open = id => `getComputedStyle(document.getElementById('${id}')).display !== 'none'`;

  await t.test('the wizard asks for the currency first and saves it as the default', async () => {
    await until(`document.getElementById('setup-modal').classList.contains('open')`, 'setup wizard', 300);
    const step = await b.evaluate(`document.querySelector('#setup-modal .wiz-step.active')?.dataset.step`);
    assert.equal(step, 'currency', 'the wizard asks for the currency first');
    assert.equal(await b.evaluate(`document.getElementById('wiz-currency').value`), 'CHF', 'CHF preselected');
    await b.evaluate(
      `document.getElementById('wiz-currency').value = 'EUR'; document.getElementById('wiz-next').click(); true`,
    );
    // The default currency is a global value: an administrator step that asks for the code once.
    await until(`document.getElementById('stepup-modal').classList.contains('open')`, 'step-up dialog');
    await b.evaluate(`document.getElementById('su-code').value = ${JSON.stringify(furtherCodes[0])};
      document.getElementById('su-confirm').click(); true`);
    await until(`document.querySelector('#setup-modal .wiz-step.active')?.dataset.step === 'rebrickable'`, 'next step');
    const own = await db.get(`SELECT value FROM user_settings WHERE user_id = $1 AND key = 'currency'`, [uid]);
    const def = await db.get(`SELECT value FROM global_settings WHERE key = 'default_currency'`);
    assert.equal(own?.value, 'EUR');
    assert.equal(def?.value, 'EUR', '… and saves it as the default');
    await b.evaluate(`document.getElementById('wiz-later').click(); true`);
    await until(`!document.getElementById('setup-modal').classList.contains('open')`, 'wizard closed');
  });

  await t.test('the empty collection names the import once', async () => {
    await until(`/Importieren/.test(document.getElementById('tab-gallery')?.textContent || '')`, 'empty state', 200);
    const hint = await b.evaluate(`document.querySelector('#tab-gallery .empty-state')?.textContent || ''`);
    assert.doesNotMatch(hint, /Mehr →/);
    // On the desktop the labelled menu at the top; the empty state's button is the phone's (only-phone).
    const visible = await b.evaluate(
      `[...document.querySelectorAll('#tab-gallery .empty-state [data-click="importInto"]')].filter(x => x.checkVisibility()).length`,
    );
    assert.equal(visible, 0, 'a second „Importieren“ next to the menu');
  });

  await t.test('sort options in pairs', async () => {
    const opts = await b.evaluate(
      `[...document.getElementById('gsort').options].map(o => (o.hidden ? 'HIDDEN ' : '') + o.textContent.trim())`,
    );
    assert.deepEqual(opts.slice(0, 6), [
      'Zuletzt hinzugefügt',
      'Zuerst hinzugefügt',
      'Name A–Z',
      'Name Z–A',
      'Nummer: aufsteigend',
      'Nummer: absteigend',
    ]);
    assert.ok(
      !opts.some((/** @type {string} */ o) => o.startsWith('HIDDEN')),
      `sort options in pairs: ${JSON.stringify(opts)}`,
    );
  });

  await t.test('old paths still open their view', async () => {
    for (const [path, view] of [
      ['#/papierkorb', 'trash'],
      ['#/trash', 'trash'],
      ['#/vergleich', 'comparison'],
      ['#/compare', 'comparison'],
      ['#/verwaltung', 'settings'],
      ['#/einstellungen', 'settings'],
    ]) {
      await b.evaluate(`location.hash = '${path}'; true`);
      await until(`document.getElementById('tab-${view}')?.classList.contains('active')`, `${path} → ${view}`, 100);
    }
  });

  /** The fields without a toggle. @param {string[]} ids */
  const withoutToggle = ids =>
    b.evaluate(
      `${JSON.stringify(ids)}.filter(id => !document.querySelector('[data-click="toggleSecret"][data-arg="' + id + '"]'))`,
    );
  await t.test('password fields can be revealed', async () => {
    // The start password's fields belong to the sign-in mask, which leaves the page after a login: last test.
    assert.deepEqual(
      await withoutToggle(['su-pw', 'wiz-pw-new', 'wiz-pw-repeat']),
      [],
      'password fields can be revealed',
    );
  });

  await t.test('Merkliste carries a bookmark', async () => {
    const d = await b.evaluate(`document.querySelector('#i-wanted path').getAttribute('d')`);
    assert.match(d, /^M19 21l-7-4-7 4V5/, 'bookmark, not star');
  });

  await t.test('deleting waits in More actions, unknown purchase price', async () => {
    await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10294-1') ON CONFLICT DO NOTHING`, [uid]);
    await db.run(
      `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition) VALUES ($1,'10294-1',1,NULL,'N')`,
      [uid],
    );
    await b.evaluate(`location.hash = '#/set/10294-1'; true`);
    await until(open('set-modal'), 'set detail', 200);
    await settle(3000);
    const r = await b.evaluate(`(() => {
      const del = document.getElementById('btn-md');
      return { inMenu: !!del.closest('details'), visible: del.getClientRects().length > 0,
        price: document.getElementById('m-acq-summary')?.textContent || '' };
    })()`);
    assert.equal(r.inMenu, true, 'deleting stands openly in the footer');
    assert.equal(r.visible, false);
    assert.match(r.price, /Kaufpreis unbekannt/, 'unknown purchase price');
  });

  await t.test('the start password can be revealed after signing out', async () => {
    await b.evaluate(`document.getElementById('btn-logout').click(); true`);
    await until(
      // The fields are in the page's markup: only the login script's handler says the clicks are heard.
      `!!document.getElementById('required-new') && typeof document.getElementById('btn-login')?.onclick === 'function'`,
      'sign-in mask',
      200,
    );
    assert.deepEqual(await withoutToggle(['required-new', 'required-repeat']), [], 'password fields can be revealed');
    await b.evaluate(`document.querySelector('[data-click="toggleSecret"][data-arg="required-new"]').click(); true`);
    assert.equal(await b.evaluate(`document.getElementById('required-new').type`), 'text');
  });
});
