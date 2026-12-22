/**
 * One delete rule, in real Chrome on the real server (@serial: Chrome): what can be restored is
 * deleted at once with undo in the toast; what is gone for good asks first, and the dialog below the
 * question is inert.
 *
 * Counter-checks (22.11.2026, each alone, bundle rebuilt):
 *   A  deleteManualPart again with confirmDelete before → red: “delete rule” (question before
 *      a restorable delete)
 *   B  updateInert() returning at once → red: “delete rule” (dialog below not inert)
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
const SN = '75192-1';

test('delete rule', { concurrency: 1, timeout: 280_000 }, async t => {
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
  const closed = () =>
    b.evaluate(`(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      document.querySelectorAll('.ovl.open').forEach(o => o.querySelector('[data-dialog-close]')?.click());
      document.querySelectorAll('#toasts .toast').forEach(x => x.remove()); return true; })()`);
  const openSet = async () => {
    await b.evaluate(klick(`#gallery .sc[data-arg="${SN}"]`));
    await until(`document.querySelectorAll('#m-instr .ii').length === 3`, 'drei Anleitungen im Set-Detail');
    await settle();
  };

  await t.test('delete rule: restorable at once with undo, irreversible with a question', async () => {
    await b.evaluate(klick('.ntab[data-tab="parts"]'));
    await until(`!!document.querySelector('.man-tile[data-arg="part"][data-arg2="3001"] .delbtn')`, 'einzelnes Teil');
    await settle();
    await b.evaluate(klick('.man-tile[data-arg="part"][data-arg2="3001"] .delbtn'));
    await until(`!document.querySelector('.man-tile[data-arg="part"][data-arg2="3001"]')`, 'Teil gelöscht');
    assert.notEqual(
      await b.evaluate(`document.getElementById('confirm-modal').classList.contains('open')`),
      true,
      'confirmation prompt before something restorable',
    );
    await until(`!!document.querySelector('#toasts .toast-action')`, 'Rückgängig im Toast');
    await b.evaluate(klick('#toasts .toast-action'));
    await until(`!!document.querySelector('.man-tile[data-arg="part"][data-arg2="3001"]')`, 'Teil zurück');
    // A purchase is gone for good: that asks.
    await b.evaluate(klick('.ntab[data-tab="gallery"]'));
    await until(`!!document.querySelector('#gallery .sc[data-arg="${SN}"]')`, 'Sammlung');
    await openSet();
    await b.evaluate(klick('#set-modal [data-click="openAcqModal"]'));
    await until(`!!document.querySelector('#acq-modal [data-click="acqDelete"]')`, 'Kaufpreise');
    await b.evaluate(klick('#acq-modal [data-click="acqDelete"]'));
    await until(
      `document.getElementById('confirm-modal').classList.contains('open')`,
      'Rückfrage vor Unwiderruflichem',
    );
    // The dialog below is inert while the question is open (41).
    assert.equal(await b.evaluate(`document.getElementById('acq-modal').inert`), true, 'dialog below is operable');
    await b.evaluate(klick('#cd-cancel'));
    await until(`!document.getElementById('confirm-modal').classList.contains('open')`, 'abgebrochen');
    await closed();
    await settle();
  });
});
