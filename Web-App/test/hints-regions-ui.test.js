/**
 * Hints and regions of the page, real bundle in jsdom: the price fields of the part and minifigure dialogs
 * say what an empty field means in visible text tied to the field (not only in the placeholder), the
 * messages sit in a named region, and “Haushalt” is filed under the account on the “Mehr” page.
 *
 * Counter-checks (measured 11.12.2026, each alone, bundle rebuilt):
 *   A  aria-describedby removed from #ap-price-inline (index.html) → red: “an empty price field explains
 *      itself in visible text”
 *   B  the hint of the minifigure dialog deleted → red: the same test (af-price-inline)
 *   C  #toasts again a plain <div> without a name → red: “messages sit in a named region”
 *   D  “Haushalt” back in the group “Bestand” → red: “Haushalt is filed under the account”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi } = require('./helpers/ui');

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
    const group = o.d.querySelector('.more-item[data-more-id="household"]').closest('.more-group');
    assert.equal(group.querySelector('.more-title').textContent.trim(), 'Konto');
  } finally {
    o.w.close();
  }
});
