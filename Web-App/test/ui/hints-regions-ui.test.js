/**
 * Hints and regions of the page, real bundle in jsdom: the price fields of the part and minifigure dialogs
 * say what an empty field means in visible text tied to the field (not only in the placeholder), the
 * messages sit in a named region, “Haushalt” is filed under the account on “Mehr”,
 * and “Mehr” shows every group of shared/more-menu.json, the account included (the phone shows no name
 * on the menu button, so “Mehr” is the one place every area is reachable from).
 *
 * Counter-checks (measured 11.12.2026, each alone, bundle rebuilt):
 *   A  aria-describedby removed from #ap-price-inline (index.html) → red: “an empty price field explains
 *      itself in visible text”
 *   B  the hint of the minifigure dialog deleted → red: the same test (af-price-inline)
 *   C  #toasts again a plain <div> without a name → red: “messages sit in a named region”
 *   D  “Haushalt” back in the group “Bestand” → red: “Haushalt is filed under the account”
 *   E  (16.12.2026) the section “Konto” removed from views/more/more.html → red: “Mehr shows the groups of
 *      shared/more-menu.json” (account group missing); Gutscheine before Preisalarme → red: the same test
 *   F  the logout button back in a card of its own, or household again in #umenu-pop → red: the same test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
    const group = o.d.querySelector('#tab-more [data-more-id="household"]').closest('.more-group');
    const title = o.d.getElementById(group.getAttribute('aria-labelledby'));
    assert.equal(title.textContent.trim(), 'Konto');
  } finally {
    o.w.close();
  }
});

test('Mehr shows the groups of shared/more-menu.json', async () => {
  const spec = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'shared', 'more-menu.json'), 'utf8'));
  /** @typedef {{ id: string, de: string, platforms?: string[] }} Entry */
  const expected = spec.groups.map((/** @type {{ de: string, items: Entry[] }} */ g) => [
    g.de,
    g.items.filter(i => !i.platforms || i.platforms.includes('web')).map(i => [i.id, i.de]),
  ]);
  const o = await openUi();
  try {
    const groups = [...o.d.querySelectorAll('#tab-more .more-group')]
      .filter(g => g.querySelector('.more-title'))
      .map(g => [
        g.querySelector('.more-title').textContent.trim(),
        [...g.querySelectorAll('.more-item:not(.more-logout)')].map(i => [i.dataset.moreId, i.textContent.trim()]),
      ]);
    assert.deepEqual(groups, expected);
    // „Abmelden“ closes the account group instead of standing alone in a card of its own.
    const logout = o.d.querySelector('#tab-more .more-logout');
    assert.equal(logout?.closest('.more-group')?.querySelector('.more-title')?.textContent?.trim(), 'Konto');
    assert.equal(logout?.textContent?.trim(), spec.logout.de);
    // The menu under the user name keeps only the profile as a shortcut; the rest would be a second copy.
    const inMenu = [...o.d.querySelectorAll('#umenu-pop [data-more-id]')].map(i => i.dataset.moreId);
    assert.deepEqual(inMenu, ['profile']);
  } finally {
    o.w.close();
  }
});
