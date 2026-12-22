/**
 * Creating an account reports the name and password rule at the field before the password prompt comes,
 * real bundle in jsdom.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  in nutzerverwaltung the name check removed → red: “create
 *      account”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, tick, switchTab } = require('../helpers/ui');

test('create account: rules at the field before the password prompt', async () => {
  const o = await openUi({}, { browserLanguage: 'de-DE' });
  try {
    await switchTab(o.w, 'settings');
    o.d.getElementById('nu-n').value = 'Bert Müller';
    o.d.getElementById('nu-p').value = 'Lang-genug-Passwort-1';
    o.d.getElementById('btn-cu').click();
    await tick(30);
    assert.ok(
      !o.d.getElementById('nu-n-error')?.hidden && o.d.getElementById('nu-n-error')?.textContent.trim(),
      'Name without an error at the field',
    );
    assert.equal(
      o.d.getElementById('confirm-modal').classList.contains('open'),
      false,
      'Password prompt despite a wrong name',
    );
    o.d.getElementById('nu-n').value = 'bert';
    o.d.getElementById('nu-p').value = 'short';
    o.d.getElementById('btn-cu').click();
    await tick(30);
    assert.ok(
      !o.d.getElementById('nu-p-error')?.hidden && o.d.getElementById('nu-p-error')?.textContent.trim(),
      'Password without an error at the field',
    );
    assert.match(o.d.getElementById('nu-p').getAttribute('aria-describedby'), /nu-p-rule/, 'Rule hint stays linked');
    assert.ok(!o.calls.some(a => a.method === 'POST' && a.url.includes('/auth/users')));
  } finally {
    o.w.close();
  }
});
