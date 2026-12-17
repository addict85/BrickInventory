/**
 * At 390 px a tap in the middle of the set dialog must reach the control below it. The toast
 * container is fixed above everything; with a dialog open on the collection tab it got both top and
 * bottom and covered 56–708 px, so "+" at the quantity did nothing.
 *
 * Counter-check:
 *   A  `pointer-events:none` on #toasts removed and the dialog rule in mobile.css back to one id
 *      → red: “+ at the quantity is reached” (elementFromPoint: SECTION#toasts) and “the tap raises it”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { holdsSet, catalogSet, quantityOf } = require('../helpers/inventory');

test('phone: taps in the set dialog reach the quantity stepper', { timeout: 180_000 }, async t => {
  const app = await startApp(t, {
    name: `dialogtap_${process.pid}`,
    phone: true,
    holding: async (
      /** @type {ReturnType<typeof import('../helpers/sources').testData>} */ db,
      /** @type {number} */ uid,
    ) => {
      await catalogSet(db, '10305-1', { name: 'Löwenritterburg', theme: 'Icons', year: 2022, pieces: 4514 });
      await holdsSet(db, uid, '10305-1', 1);
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle, db, uid } = app;
  await b.evaluate(`location.hash = '#/sammlung'; true`);
  await until(`document.querySelectorAll('#gallery .sc').length >= 1`, 'tiles');
  await b.evaluate(`document.querySelector('#gallery [data-click="openModal"]').click(); true`);
  await until(`!!document.querySelector('#set-modal.open [data-click="mQtyInc"]')`, 'set detail');
  await settle();
  await b.evaluate(`document.querySelector('#set-modal [data-click="mQtyInc"]').scrollIntoView({ block: 'center' });
    new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
  const p = await b.evaluate(`(() => {
    const r = document.querySelector('#set-modal [data-click="mQtyInc"]').getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return { x, y, hit: hit.tagName + (hit.id ? '#' + hit.id : '') + ' ' + (hit.dataset.click || '') };
  })()`);

  await t.test('+ at the quantity is reached', () => {
    assert.match(p.hit, /mQtyInc/, JSON.stringify(p));
  });

  await t.test('the tap raises it', async () => {
    for (const type of ['mousePressed', 'mouseReleased'])
      await b.tab('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await until(`document.getElementById('m-qty').value === '2'`, 'field at 2', 30);
    for (let i = 0; i < 50 && (await quantityOf(db, uid, '10305-1')) !== 2; i++) await app.sleep(100);
    assert.equal(await quantityOf(db, uid, '10305-1'), 2);
  });
});
