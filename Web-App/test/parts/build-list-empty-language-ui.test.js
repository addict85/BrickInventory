/**
 * The empty build list speaks the account language even when the browser started in another one: it is
 * drawn after the account language is known.
 *
 * Counter-checks (measured on 03.11.2026):
 *   A  plRenderSets() back with titel/text instead of titleKey/textKey → red:
 *      “build list in the account language” (“Noch keine Sets …”; measured again 13.11.2026
 *      with titel instead of titleKey: “Diese Bauliste ist noch leer”)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();

test('build list in the account language', async () => {
  const { w, d } = await openUi({
    '/v2/settings/raw': { success: true, settings: { currency: 'EUR', language: 'en', rebrickable_api_key: 'probe' } },
  });
  try {
    await switchTab(w, 'partslist');
    await waitFor(() => d.documentElement.lang === 'en');
    await tick(50);
    const empty = text(d.querySelector('#pl-sets .empty-state'));
    assert.doesNotMatch(empty, /Bauliste|Noch keine|Setnummer/, `deutsch: ${empty}`);
    assert.match(empty, /build list is still empty/i);
  } finally {
    w.close();
  }
});
