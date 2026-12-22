/**
 * Second factor in the profile, in jsdom. An admin must have one: for him „Abschalten“ means
 * „Neu einrichten“, a plain question without password or code (docs/SECURITY-DESIGN.md), and the setup
 * begins right away in the required field, with „Schlüssel kopieren“ and an otpauth:// link for the
 * phone. An ordinary account switches off as the text says, without a setup afterwards.
 *
 * Counter-checks (measured 16.11.2026, each on its own, bundle rebuilt):
 *   A  (26.11.2026) disableSecondFactor() sends `{ password: '' }` again → red: both
 *      tests (“the request carries no password”)
 *   B  in disableSecondFactor() `begonnen = null` instead of the setup → red: “admin” (no key in the
 *      required field)
 *   C  the otpauth link never made visible → red: “admin” (link hidden)
 *   D  button always „Abschalten“ → red: “admin” ('Abschalten' instead of 'Neu einrichten')
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, waitFor, SIGNED_IN } = require('../helpers/ui');

const OTPAUTH = 'otpauth://totp/BrickInventory:anna?secret=JBSWY3DPEHPK3PXP&issuer=BrickInventory';

/** @param {boolean} admin @param {string[]} copied */
function openIt(admin, copied) {
  return openUi(
    {
      '/v2/auth/me': {
        ...SIGNED_IN['/v2/auth/me'],
        user: { ...SIGNED_IN['/v2/auth/me'].user, is_admin: admin },
      },
      '/v2/auth/profile': {
        success: true,
        user: { username: 'anna', email: 'anna@example.org', email_verified: true },
      },
      '/v2/auth/second-factor': { success: true, active: true, codes_left: 5 },
      '/v2/auth/second-factor/disable': { success: true },
      '/v2/auth/second-factor/setup': { success: true, secret: 'JBSWY3DPEHPK3PXP', otpauth: OTPAUTH },
    },
    {
      before: w =>
        Object.defineProperty(w.navigator, 'clipboard', {
          value: { writeText: async (/** @type {string} */ t) => copied.push(t) },
        }),
    },
  );
}

/** @param {import('../helpers/ui').UiDocument} d */
const dialog = d => ({
  open: d.getElementById('confirm-modal').classList.contains('open'),
  title: d.getElementById('cd-title').textContent,
  text: d.getElementById('cd-msg').textContent,
  pw: !!d.querySelector('#confirm-modal input[type="password"]'),
  code: !!d.querySelector('#confirm-modal [autocomplete="one-time-code"]'),
});

test('administrator: set up again in one dialog, then key and link', async () => {
  /** @type {string[]} */
  const copied = [];
  const { w, d, calls } = await openIt(true, copied);
  try {
    await view(w, 'profile');
    await waitFor(() => d.querySelector('#sf-surface [data-click="disableSecondFactor"]'));
    const button = d.querySelector('#sf-surface [data-click="disableSecondFactor"]');
    assert.equal(button.textContent.trim(), 'Neu einrichten');
    button.click();
    await waitFor(() => dialog(d).open);
    const f = dialog(d);
    assert.deepEqual([f.title, f.pw, f.code], ['Neu einrichten', false, false], JSON.stringify(f));
    assert.match(f.text, /Administrator.*neuen ein/);
    d.getElementById('cd-confirm').click();
    await waitFor(() => calls.some(a => a.url.endsWith('/second-factor/setup')));
    const ab = calls.find(a => a.url.endsWith('/second-factor/disable'));
    assert.ok(ab);
    assert.deepEqual(JSON.parse(ab.body), {}, 'the request carries no password');
    const on = calls.find(a => a.url.endsWith('/second-factor/setup'));
    assert.ok(on);
    assert.deepEqual(JSON.parse(on.body), {});
    assert.ok(await waitFor(() => d.querySelector('#sf-required-surface #sf-key')), 'no key in the mandatory field');
    assert.equal(d.getElementById('panel-second-factor-required').hidden, false, 'mandatory field not open');
    assert.equal(d.getElementById('sf-start'), null, '„Einrichten“ once more');
    assert.equal(dialog(d).open, false, 'second password prompt');
    const link = d.getElementById('sf-otpauth');
    assert.equal(link.hidden, false, 'Link verborgen');
    assert.equal(link.getAttribute('href'), OTPAUTH);
    d.querySelector('[data-click="copySecondFactorKey"]').click();
    assert.ok(await waitFor(() => copied.length === 1));
    assert.equal(copied[0], 'JBSWY3DPEHPK3PXP');
  } finally {
    w.close();
  }
});

test('account without admin rights: switching off as announced, without setup', async () => {
  const { w, d, calls } = await openIt(false, []);
  try {
    await view(w, 'profile');
    await waitFor(() => d.querySelector('#sf-surface [data-click="disableSecondFactor"]'));
    d.querySelector('#sf-surface [data-click="disableSecondFactor"]').click();
    await waitFor(() => dialog(d).open);
    const f = dialog(d);
    assert.deepEqual([f.title, f.pw, f.code], ['Abschalten', false, false], JSON.stringify(f));
    assert.match(f.text, /Passwort allein/);
    d.getElementById('cd-confirm').click();
    await waitFor(() => calls.some(a => a.url.endsWith('/second-factor/disable')));
    const ab = calls.find(a => a.url.endsWith('/second-factor/disable'));
    assert.ok(ab);
    assert.deepEqual(JSON.parse(ab.body), {}, 'the request carries no password');
    await waitFor(() => !dialog(d).open);
    assert.equal(
      calls.some(a => a.url.endsWith('/second-factor/setup')),
      false,
      'setup without obligation',
    );
  } finally {
    w.close();
  }
});
