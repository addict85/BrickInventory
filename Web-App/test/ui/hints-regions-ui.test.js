/**
 * Hints and regions of the page, real bundle in jsdom: the price fields of the part and minifigure dialogs
 * say what an empty field means in visible text tied to the field (not only in the placeholder), the
 * messages sit in a named region, “Haushalt” is filed under the account in the menu under the user name,
 * and “Mehr” lists only what has no other place, the most used entries first.
 *
 * Counter-checks (measured 11.12.2026, each alone, bundle rebuilt):
 *   A  aria-describedby removed from #ap-price-inline (index.html) → red: “an empty price field explains
 *      itself in visible text”
 *   B  the hint of the minifigure dialog deleted → red: the same test (af-price-inline)
 *   C  #toasts again a plain <div> without a name → red: “messages sit in a named region”
 *   D  “Haushalt” back in the group “Bestand” → red: “Haushalt is filed under the account”
 *   E  (12.12.2026) the old “Mehr” page (account group, Gutscheine before Preisalarme) → red: “Mehr: no
 *      account entries, price alerts and trash first”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi } = require('../helpers/ui');

for (const [language, words] of /** @type {[string, RegExp][]} */ ([
  ['de', /Marktpreis/],
  ['en', /market price/],
])) {
  test(`an empty price field explains itself in visible text (${language})`, async () => {
    const o = await openUi({}, { language });
    try {
      for (const id of ['ap-price-inline', 'af-price-inline', 'add-price']) {
        const field = o.d.getElementById(id);
        const hint = o.d.getElementById(field.getAttribute('aria-describedby') ?? '');
        assert.ok(hint, `${id}: no description`);
        assert.ok(!hint.hidden && !hint.closest('[hidden]:not(.ovl)'), `${id}: description hidden`);
        assert.match(hint.textContent, words, `${id}: ${hint.textContent}`);
      }
    } finally {
      o.w.close();
    }
  });
}

test('messages sit in a named region', async () => {
  const o = await openUi({}, { language: 'en' });
  try {
    const toasts = o.d.getElementById('toasts');
    assert.equal(toasts.tagName, 'SECTION');
    assert.equal(toasts.getAttribute('aria-label'), 'Messages');
  } finally {
    o.w.close();
  }
});

test('Haushalt is filed under the account', async () => {
  const o = await openUi();
  try {
    const group = o.d.querySelector('#umenu-pop [data-more-id="household"]').closest('.umenu-group');
    const title = o.d.getElementById(group.getAttribute('aria-labelledby'));
    assert.equal(title.textContent.trim(), 'Konto');
  } finally {
    o.w.close();
  }
});

test('Mehr: no account entries, price alerts and trash first', async () => {
  const o = await openUi();
  try {
    const groups = [...o.d.querySelectorAll('#tab-more .more-group:not(.admin-only)')]
      .filter(g => g.querySelector('.more-title'))
      .map(g => [...g.querySelectorAll('.more-item')].map(i => i.dataset.moreId));
    assert.deepEqual(groups, [
      ['alerts', 'vouchers', 'comparison'],
      ['trash', 'locations', 'data', 'partslist'],
    ]);
    // What the menu under the user name offers is not repeated here.
    const inMenu = [...o.d.querySelectorAll('#umenu-pop [data-more-id]')].map(i => i.dataset.moreId);
    assert.deepEqual(inMenu, ['profile', 'household', 'shares', 'app']);
    for (const id of inMenu) assert.equal(o.d.querySelector(`#tab-more [data-more-id="${id}"]`), null, id);
  } finally {
    o.w.close();
  }
});
