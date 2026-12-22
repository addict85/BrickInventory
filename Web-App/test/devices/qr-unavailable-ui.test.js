/**
 * Without APP_BASE_URL the server cannot make a pairing QR code. The Android page says so before the
 * password prompt: the button is disabled, the reason stands next to it, and the administrator sees the
 * variable to set. With the address the button stays enabled and nothing extra shows.
 *
 * Counter-checks:
 *   A  showPairingAvailability() not called in loadTls() → red “without the address the button …”
 *   B  the admin text passed for everyone → red “a standard account …” (operator variable for every user)
 *   C  `unavailable` read as `!d?.pairing_available` → red “an older server …” (button locked without the field)
 *   D  `tText('toast.error') + ': '` back in front of the QR error → red “a refused QR code …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, viewMounted, waitFor } = require('../helpers/ui');

/** @param {unknown} tls @param {boolean} admin */
async function appPage(tls, admin) {
  const o = await openUi({
    '/v2/auth/me': {
      success: true,
      loggedIn: true,
      user: { id: 1, username: 'anna', is_admin: admin, secondFactorRequired: false },
    },
    '/v2/settings/tls': tls,
    '/v2/settings/tokens': { success: true, tokens: [] },
  });
  await view(o.w, 'app');
  await waitFor(() => o.calls.some(c => c.url.includes('/v2/settings/tls')));
  return o;
}

test('without the address the button is disabled and says why, before any password', async () => {
  const o = await appPage({ success: true, https: true, pairing_available: false, fp: null }, true);
  try {
    const btn = o.d.getElementById('btn-gen-qr');
    assert.ok(await waitFor(() => btn.disabled));
    const note = o.d.getElementById('qr-unavailable');
    assert.equal(note.hidden, false);
    assert.match(note.textContent ?? '', /kennt seine eigene Adresse nicht/);
    assert.match(note.textContent ?? '', /APP_BASE_URL/, 'the administrator sees the variable');
    assert.equal(btn.getAttribute('aria-describedby'), 'qr-unavailable');
  } finally {
    o.w.close();
  }
});

test('a standard account sees the reason without the operator variable', async () => {
  const o = await appPage({ success: true, https: true, pairing_available: false, fp: null }, false);
  try {
    assert.ok(await waitFor(() => o.d.getElementById('btn-gen-qr').disabled));
    const text = o.d.getElementById('qr-unavailable').textContent ?? '';
    assert.match(text, /Bitte den Administrator/);
    assert.doesNotMatch(text, /APP_BASE_URL/);
  } finally {
    o.w.close();
  }
});

test('with the address the button stays enabled; an older server without the field too', async () => {
  for (const tls of [
    { success: true, https: true, pairing_available: true, fp: /** @type {null} */ (null) },
    {
      $contractViolating: 'a server before pairing_available',
      success: true,
      https: true,
      fp: /** @type {null} */ (null),
    },
  ]) {
    const o = await appPage(tls, true);
    try {
      assert.ok(await waitFor(() => o.d.getElementById('tls-surface')?.textContent));
      assert.equal(o.d.getElementById('btn-gen-qr').disabled, false);
      assert.equal(o.d.getElementById('qr-unavailable').hidden, true);
    } finally {
      o.w.close();
    }
  }
});

test('a refused QR code shows the reason in red, without a leading „Fehler:“', async () => {
  const o = await openUi({
    '/v2/auth/qr-token': { $status: 503, success: false, error: 'Der Server ist beschäftigt.', code: 'unavailable' },
  });
  try {
    await viewMounted(o.w, 'app');
    o.d.getElementById('btn-gen-qr').click();
    const hint = o.d.getElementById('qr-hint');
    assert.ok(await waitFor(() => /beschäftigt/.test(hint.textContent ?? '')));
    assert.equal(hint.textContent, 'Der Server ist beschäftigt.');
    assert.ok(hint.classList.contains('tone-error'), 'the colour says it is an error');
  } finally {
    o.w.close();
  }
});
