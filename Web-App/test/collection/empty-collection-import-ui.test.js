/**
 * An empty collection offers an import button for the phone (where the menu is only •••), with the menu's
 * own word and icon, that opens the import menu; real bundle in jsdom.
 *
 * Counter-checks (measured 08.12.2026, each alone, bundle rebuilt):
 *   A  `second:` removed from galleryEmpty (set-cards.js) → red: “empty collection: own import button”
 *   B  (11.12.2026) the button again with its own text and the import icon → red: the same test (two
 *      different „Importieren“)
 *   C  (17.12.2026) gallery.empty_hint again with „oder einer BrickLink-XML-Liste“ → red: the same test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

test('empty collection: own import button', async () => {
  const o = await openUi();
  try {
    assert.ok(await waitFor(() => o.d.querySelector('#gallery .empty')), 'no empty state');
    const btn = o.d.querySelector('#gallery .empty [data-click="importInto"]');
    assert.ok(btn, 'no import button in the empty state');
    const menu = o.d.querySelector('#tab-gallery .import-menu > summary');
    assert.equal(
      btn.textContent.trim(),
      menu.querySelector('.import-text').textContent.trim(),
      'another word than the menu',
    );
    assert.equal(
      btn.querySelector('use').getAttribute('href'),
      menu.querySelector('.import-file use').getAttribute('href'),
    );
    assert.ok(btn.classList.contains('only-phone'), 'shown next to the labelled menu on wide screens');
    // The sets import reads CSV only; the hint promises no BrickLink XML.
    const hint = o.d.querySelector('#gallery .empty p').textContent;
    assert.match(hint, /CSV-Datei/);
    assert.doesNotMatch(hint, /BrickLink-XML/);
    btn.click();
    assert.ok(await waitFor(() => o.d.querySelector('#tab-gallery details.import-menu').open), 'menu stays shut');
  } finally {
    o.w.close();
  }
});
