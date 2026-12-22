/**
 * The finance placeholder names no button that does not exist, in real Chrome on the real server
 * (@serial: Chrome).
 *
 * Counter-checks (22.11.2026, each alone, bundle rebuilt):
 *   A  index.html placeholder back to „Klicke auf «Preise laden»“ → red: “finance placeholder”
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
const SN = '75192-1';

test('finance placeholder', { concurrency: 1, timeout: 280_000 }, async t => {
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

  await t.test('finance placeholder names no missing button', async () => {
    const text = await b.evaluate(`document.querySelector('#fin-tbl .empty p')?.textContent ?? 'geladen'`);
    // Either the tab already loaded (then no placeholder), or the placeholder says what happens.
    assert.doesNotMatch(text, /Preise laden/);
    if (text !== 'loaded') assert.equal(text, 'Die Preise werden geladen, sobald dieser Reiter offen ist.');
  });
});
