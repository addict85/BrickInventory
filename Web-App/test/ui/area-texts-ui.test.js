/**
 * The texts of a rarely used part (public/locales/<area>/<lang>.js) arrive with the part, not with the
 * page: the core dictionary lacks them, the administration's templates show them in the interface's
 * language as soon as the part is open, and a language switch afterwards fetches them in the new
 * language too. Real bundle in jsdom.
 *
 * Counter-checks (seen 15.12.2026, each on its own, bundle rebuilt):
 *   A  withTexts() in main.js calls the part's import() alone → red: “the administration shows its texts …”
 *      (the key monitor.danger_zone instead of the text)
 *   B  loadLang() without areas() for an already loaded core → red: “after a switch to German …”
 *      (the English text stays)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');
const L = require('../../scripts/generate/locales');

test('the core dictionaries do not carry the administration texts', () => {
  for (const lang of ['de', 'en']) assert.equal(L.core(lang)['monitor.danger_zone'], undefined, lang);
});

test('the administration shows its texts once open; after a switch to German they follow', async () => {
  // The account remembers the language it was last set to, as the server does.
  let language = 'en';
  const { w, d } = await openUi(
    {
      '/v2/settings/raw': () => ({ success: true, settings: { currency: 'EUR', language, rebrickable_api_key: 'x' } }),
      '/v2/settings': (/** @type {string} */ _url, /** @type {import('../helpers/ui').UiRequest} */ o) => {
        language = JSON.parse(String(o.body ?? '{}')).language ?? language;
        return { success: true };
      },
    },
    { language: 'en' },
  );
  try {
    await switchTab(w, 'settings');
    const title = () => d.getElementById('mon-danger-title')?.textContent;
    assert.ok(await waitFor(() => title() === 'Clear caches'), `heading reads ${title()}`);
    const select = /** @type {HTMLSelectElement} */ (d.getElementById('lang-select'));
    select.value = 'de';
    select.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => title() === 'Zwischenspeicher leeren'), `heading reads ${title()}`);
  } finally {
    w.close();
  }
});
