/**
 * The capture bar of sets, parts and minifigures offers its imports as one menu next to the add button;
 * the link to the data page is no import of its own, and Escape closes the menu, on the real bundle in jsdom.
 *
 * Counter-checks (planned, verify in test phase):
 *   A  an import way again as its own button in .capture-bar → red: “import as one menu”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi } = require('../helpers/ui');

test('import as one menu', async () => {
  const { w, d } = await openUi({});
  try {
    for (const tab of ['gallery', 'parts', 'minifigs']) {
      const bar = d.querySelector(`#tab-${tab} .capture-bar`);
      assert.deepEqual(
        [...bar.children].map(e => e.tagName + '.' + e.className.replace(' button-floating', '')),
        ['BUTTON.btn btn-primary', 'DETAILS.import-menu'],
        tab,
      );
      const menu = bar.querySelector('details');
      // Plus in the set menu "last import" hidden as long as there is none; the link to
      // the data page closes the list and is no import of its own.
      assert.equal(
        menu.querySelectorAll('.import-toggle > :not([hidden]):not([data-arg="data"])').length,
        3,
        `${tab}: drei Importwege`,
      );
      assert.ok(menu.querySelector('.import-toggle > a[data-arg="data"]'), `${tab}: Weg zur Datenseite`);
      menu.open = true;
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.equal(menu.open, false, `${tab}: Escape closes the menu`);
    }
  } finally {
    w.close();
  }
});
