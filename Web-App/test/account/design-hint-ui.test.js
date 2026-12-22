/**
 * The profile describes the chosen design in one sentence, different for each design, on the real bundle in jsdom.
 *
 * Counter-checks (measured 02.11.2026, each on its own):
 *   A  description left out (only werkbank hint) → red: “design …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, waitFor } = require('../helpers/ui');

test('design: one sentence for the choice, Noppe and Hochglanz different', async () => {
  /** @type {Record<string, string>} */
  const texts = {};
  for (const design of ['noppe', 'hochglanz', 'werkbank']) {
    const o = await openUi({
      '/v2/settings/theme': { success: true, preset: 'classic', own: design, theme: design },
      '/v2/auth/profile': {
        success: true,
        user: { username: 'anna', email: 'anna@example.org', email_verified: true },
      },
    });
    try {
      await view(o.w, 'profile');
      await waitFor(() => o.d.getElementById('design-hint').textContent);
      texts[design] = o.d.getElementById('design-hint').textContent;
    } finally {
      o.w.close();
    }
  }
  assert.match(texts.noppe, /verspielt/);
  assert.match(texts.hochglanz, /glatte Flächen/);
  assert.match(texts.werkbank, /Messing/);
});
