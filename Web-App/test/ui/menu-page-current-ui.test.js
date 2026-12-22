/**
 * A page behind the menu marks no tab as current, and its name stands in the header, on the real bundle in jsdom.
 *
 * Counter-checks (measured on 30.10.2026, each made exactly its own case red):
 *   A  markGroup(null) removed in openView → red: “menu page: …” (aria-current on
 *      “Sammlung”)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, view } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('menu page: no tab marked, name in the header', async () => {
  const { w, d } = await openUi({ '/v2/auth/profile': { success: true, user: { username: 'anna' } } });
  try {
    await view(w, 'profile');
    // Only the user menu leads to the account (WU-7): "More" is not the current page there.
    assert.deepEqual(
      [...d.querySelectorAll('.ntab[aria-current], .ntab.group-active, .ntab.active')].map(x => x.dataset.tab),
      [],
    );
    assert.equal(d.getElementById('header-view').hidden, false);
    assert.equal(text(d.getElementById('header-view')), 'Konto & Einstellungen');
    assert.match(d.title, /^Konto & Einstellungen – /);
    await switchTab(w, 'finance');
    assert.equal(d.getElementById('header-view').hidden, true, 'Name stays after the tab switch');
    assert.equal(d.querySelector('.ntab[aria-current="page"]')?.dataset.tab, 'finance');
    assert.match(d.title, /^Finanzen – /);
  } finally {
    w.close();
  }
});
