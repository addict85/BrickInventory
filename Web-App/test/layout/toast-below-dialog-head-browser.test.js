/**
 * On a phone a message over an open dialog leaves its title and ✕ free: it hangs below the dialog's head, and back
 * in its usual place once the dialog is closed.
 *
 * Counter-check (02.01.2027, bundle rebuilt): placeToasts() without belowDialogHead() → red: “a message leaves the
 * title and ✕ of the set dialog free”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { holdsSet, catalogSet } = require('../helpers/inventory');

test('messages over a dialog on the phone', { timeout: 180_000 }, async t => {
  const app = await startApp(t, {
    name: `toasthead_${process.pid}`,
    phone: true,
    holding: async (db, uid) => {
      await catalogSet(db, '21318-1', { name: 'Baumhaus', year: 2019 });
      await holdsSet(db, uid, '21318-1', 1, { price: 224.99 });
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await settle();
  await b.evaluate(`location.hash = '#/sammlung/set/21318-1'; true`);
  await until(
    `document.getElementById('set-modal')?.classList.contains('open') && !!document.getElementById('m-qty')`,
    'set detail',
  );
  await b.evaluate(`document.querySelector('#set-modal [data-click="mQtyInc"]').click(); true`);
  await until(`document.querySelectorAll('#toasts .toast').length > 0`, 'a message');
  await settle();

  await t.test('a message leaves the title and ✕ of the set dialog free', async () => {
    const m = await b.evaluate(`(() => {
      const r = e => { const x = e.getBoundingClientRect(); return { top: x.top, bottom: x.bottom }; };
      return { head: r(document.querySelector('#set-modal .mhd')), toast: r(document.querySelector('#toasts .toast')), high: innerHeight }; })()`);
    assert.ok(m.toast.top >= m.head.bottom, `message over the dialog's head: ${JSON.stringify(m)}`);
    assert.ok(m.toast.bottom < m.high / 2, 'still at the top: the fields of a dialog are at its bottom');
  });
});
