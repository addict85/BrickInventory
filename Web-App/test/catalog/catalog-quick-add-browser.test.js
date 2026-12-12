/**
 * UX review 24: a catalog card adds a set without first reading its detail. The plus in the card's corner
 * (mouse) and the key „+“ on the focused card (keyboard) open the detail with the cursor in the quantity;
 * „Hinzufügen“ there is the existing add flow. Closing returns the focus to the card.
 *
 * Counter-checks (measured red here):
 *   A  catCard without the .ca plus → red: “the plus opens the add form”
 *   B  (11.12.2026) js/core/roving-grid.js reacting only to Delete → red: “+ on the focused card” (detail stays closed)
 *   C  quickAddCatalogSet without qty.focus() and qty.select() → red: “the plus opens the add form” (focus on the panel)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

const CARD = `#catalog-grid .sc[data-sn="75192-1"]`;
const OPEN = `document.getElementById('cat-modal').classList.contains('open')`;
const CLOSE = `document.querySelectorAll('.ovl.open [data-dialog-close]').forEach(x => x.click()); true`;

test('catalog cards: quick add by mouse and keyboard', { timeout: 180000 }, async t => {
  const a = await startApp(t, {
    name: 'quickadd',
    holding: async db => {
      await db.run(`INSERT INTO rb_themes (id, name) VALUES (158,'Star Wars') ON CONFLICT DO NOTHING`);
      await db.run(
        `INSERT INTO rb_sets (set_num,name,year,theme_id,num_parts,source) VALUES ('75192-1','Millennium Falcon',2017,158,7541,'csv') ON CONFLICT DO NOTHING`,
      );
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle } = a;
  await b.evaluate(`location.hash = '#/katalog'; true`);
  await until(`!!document.querySelector(${JSON.stringify(CARD)})`, 'catalog card', 200);
  await settle(5000);

  await t.test('the plus opens the add form', async () => {
    const plus = await b.evaluate(`(() => {
      const p = document.querySelector(${JSON.stringify(CARD + ' > .ca > .delbtn')});
      return p ? { tag: p.tagName, named: !!p.getAttribute('aria-label'), hint: p.dataset.keyHint } : null;
    })()`);
    assert.deepEqual(plus, { tag: 'BUTTON', named: true, hint: '+ fügt hinzu' }, 'plus in the corner, a real button');
    await b.evaluate(`document.querySelector(${JSON.stringify(CARD + ' > .ca > .delbtn')}).click(); true`);
    await until(`${OPEN} && document.activeElement?.id === 'cat-m-qty'`, 'detail open, cursor in the quantity');
    assert.equal(await b.evaluate(`document.getElementById('cat-m-tit').textContent`), 'Millennium Falcon');
    await b.evaluate(CLOSE);
    await until(`!(${OPEN})`, 'detail closed');
  });

  await t.test('+ on the focused card, focus back on the card afterwards', async () => {
    await b.evaluate(`document.querySelector(${JSON.stringify(CARD + ' .tile-open')}).focus(); true`);
    await b.tab('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: '+',
      code: 'Equal',
      text: '+',
      windowsVirtualKeyCode: 187,
    });
    await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', key: '+', code: 'Equal', windowsVirtualKeyCode: 187 });
    await until(
      `${OPEN} && document.activeElement?.id === 'cat-m-qty'`,
      '+ opens the detail with the cursor in the quantity',
    );
    await b.evaluate(CLOSE);
    await until(`!(${OPEN})`, 'detail closed');
    await until(`document.activeElement?.matches(${JSON.stringify(CARD + ' .tile-open')})`, 'focus back on the card');
  });
});
