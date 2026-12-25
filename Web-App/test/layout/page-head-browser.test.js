/**
 * Every page has the same head, a title and a subtitle, including the rarely used pages the menu
 * mounts on demand, in real Chrome on the real server (@serial: Chrome).
 *
 * Counter-checks (22.11.2026, each alone, bundle rebuilt):
 *   A  in views/alerts/alerts.html `ptitle-sub` renamed → red: “every page head: title and
 *      subtitle” (the alerts page is mounted by its part and checked)
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
const SN = '75192-1';

test('page heads', { concurrency: 1, timeout: 280_000 }, async t => {
  const NAME = `uxw1_${process.pid}`;
  const EXTERNAL = `https://example.org/anleitung-${process.pid}.pdf`;
  const LOCAL = `/anleitungen/geteilt-${process.pid}.pdf`;
  const app = await startApp(t, {
    name: NAME,
    allDesigns: true,
    holding: async (db, uid) => {
      await patternCollection(db, uid);
      // One instruction of each kind: imported from outside, imported and stored, uploaded by hand.
      // Shared rows outlive the account; those of an earlier run would add to the three.
      await db.run(`DELETE FROM shared_instructions WHERE url LIKE 'https://example.org/anleitung-%'`);
      await db.run(`INSERT INTO shared_instructions (set_number, url, description) VALUES ($1, $2, 'Buch 1')`, [
        SN,
        EXTERNAL,
      ]);
      await db.run(
        `INSERT INTO shared_instructions (set_number, url, description, local_path) VALUES ($1, $2, 'Buch 2', $3)`,
        [SN, `${EXTERNAL}?2`, LOCAL],
      );
      await db.run(
        `INSERT INTO instructions (user_id, set_number, url, description, local_path) VALUES ($1, $2, $3, 'Eigene', $3)`,
        [uid, SN, `/anleitungen/eigen-${process.pid}.pdf`],
      );
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  // Without a Rebrickable key the setup wizard opens after startup (if it does, within two seconds).
  await until(`!!document.querySelector('#setup-modal.open')`, 'Setup', 20).catch(() => {});
  await b.evaluate(klick('#setup-modal.open [data-click="setupLater"]'));
  await settle();

  await t.test('every page head: title and subtitle', async () => {
    // The menu's rarely used pages come with their parts (generic/templates.js): each is opened first.
    await b.evaluate(klick('.ntab[data-tab="monitor"]'));
    await until(
      `!!document.querySelector('#tab-monitor > .ph') && !!document.querySelector('#tab-settings > .ph')`,
      'Hintergrundarbeiten',
    );
    for (const [path, tab] of [
      ['katalog', 'catalog'],
      ['merkliste', 'wanted'],
      ['teile', 'parts'],
      ['minifiguren', 'minifigs'],
      ['finanzen', 'finance'],
      ['bauliste', 'partslist'],
      ['mehr', 'more'],
      ['konto', 'profile'],
      ['gutscheine', 'vouchers'],
      ['freigaben', 'shares'],
      ['alarme', 'alerts'],
      ['lagerorte', 'locations'],
      ['haushalt', 'household'],
      ['daten', 'data'],
      ['papierkorb', 'trash'],
      ['vergleich', 'comparison'],
      ['android-app', 'app'],
    ]) {
      await b.evaluate(`location.hash = '#/${path}'; true`);
      await until(`!!document.querySelector('#tab-${tab} > .ph')`, tab);
    }
    const without = await b.evaluate(`[...document.querySelectorAll('#app .tab')].filter(t => {
      const ph = t.querySelector(':scope > .ph'); return !ph?.querySelector('h1.ptitle') || !ph.querySelector('.ptitle-sub')?.textContent.trim();
    }).map(t => t.id)`);
    assert.deepEqual(without, []);
  });
});
