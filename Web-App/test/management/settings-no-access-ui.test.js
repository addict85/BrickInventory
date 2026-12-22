/**
 * The settings tell a normal account it has no access; the administrator sees no such notice, on the real bundle in jsdom.
 *
 * Counter-checks (measured 02.11.2026, each on its own):
 *   A  showIssuingCountry() not called → red: “no access for a normal account, administrator sees none of it”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, tick } = require('../helpers/ui');

test('no access for a normal account, administrator sees none of it', async () => {
  const normal = await openUi({
    '/v2/auth/me': { loggedIn: true, user: { id: 2, username: 'bert', is_admin: false } },
  });
  try {
    normal.d.querySelector('.ntab[data-tab="settings"]').click();
    await tick(50);
    const f = normal.d.getElementById('settings-no-access');
    assert.equal(f.hidden, false);
    assert.match(f.textContent, /Kein Zugriff/);
  } finally {
    normal.w.close();
  }
  const chef = await openUi({});
  try {
    chef.d.querySelector('.ntab[data-tab="settings"]').click();
    await tick(50);
    assert.equal(chef.d.getElementById('settings-no-access').hidden, true);
  } finally {
    chef.w.close();
  }
});
