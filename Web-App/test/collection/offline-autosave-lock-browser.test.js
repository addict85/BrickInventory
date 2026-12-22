/**
 * Without a connection the fields that save themselves are locked, and free again once online, in
 * real Chrome on the real server (@serial: Chrome).
 *
 * Counter-checks (22.11.2026, each alone, bundle rebuilt):
 *   A  SERVED without [data-change] → red: “offline” (#m-qty free)
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

/** @param {string} sel */
const klick = sel => `document.querySelector(${JSON.stringify(sel)})?.click(); true`;
const SN = '75192-1';

test('offline autosave fields', { concurrency: 1, timeout: 280_000 }, async t => {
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

  await t.test('offline locks autosave fields', async () => {
    await openSet();
    await b.evaluate(`window.dispatchEvent(new Event('offline')); true`);
    await until(`document.getElementById('m-qty').disabled`, 'Mengenfeld gesperrt');
    await b.evaluate(`window.dispatchEvent(new Event('online')); true`);
    await until(`!document.getElementById('m-qty').disabled`, 'Mengenfeld wieder frei');
    await closed();
  });
});
