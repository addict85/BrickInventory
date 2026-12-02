/**
 * Adding a set while the catalog cannot answer: the hint must not send a normal user to the
 * server administration, which shows them only „Kein Zugriff“. An administrator also gets the
 * place where the Rebrickable key is entered. Real bundle in jsdom.
 *
 * Counter-checks (measured 02.12.2026, each alone, bundle rebuilt):
 *   A  the admin addition appended for every account → red: “a normal user is not sent to the
 *      server administration”
 *   B  the admin addition dropped → red: “an administrator is told where the key goes”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, SIGNED_IN } = require('./helpers/ui');

const NOT_LOADED = {
  '/v2/catalog/sets/99999-1': {
    $status: 404,
    success: false,
    code: 'catalog_not_loaded',
    error: 'Der Set-Katalog ist noch nicht geladen',
  },
};
const asUser = isAdmin => ({
  '/v2/auth/me': {
    ...SIGNED_IN['/v2/auth/me'],
    user: { ...SIGNED_IN['/v2/auth/me'].user, is_admin: isAdmin },
  },
});

async function unknownHint(isAdmin) {
  const { w, d } = await openUi({ ...NOT_LOADED, ...asUser(isAdmin) });
  try {
    d.querySelector('button[data-click="openCapture"][data-arg="set"]').click();
    d.getElementById('add-num').value = '99999';
    d.getElementById('btn-add').click();
    assert.ok(await waitFor(() => !d.getElementById('add-unknown').hidden), 'no hint');
    assert.equal(d.getElementById('btn-add').textContent.trim(), 'Trotzdem anlegen');
    return d.getElementById('add-unknown').textContent;
  } finally {
    w.close();
  }
}

test('a normal user is not sent to the server administration', async () => {
  const text = await unknownHint(false);
  assert.match(text, /Set 99999-1 lässt sich gerade nicht prüfen, weil Rebrickable nicht erreichbar ist/);
  assert.doesNotMatch(text, /Server-Verwaltung|Einstellungen/);
});

test('an administrator is told where the key goes', async () => {
  const text = await unknownHint(true);
  assert.match(text, /weil Rebrickable nicht erreichbar ist/);
  assert.match(text, /Mehr → Server-Verwaltung → Rebrickable/);
});
