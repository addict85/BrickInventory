/**
 * The second factor in the profile (views/profile/second-factor.js) for an account without
 * administration rights, in jsdom: setting it up (key, app link, code at the field, recovery codes as
 * text and file), refusals at every step, a clipboard that refuses, new codes and switching it off.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  in setupSecondFactor() `showError(d)` removed → red: “a refused setup is reported”
 *   C  in confirmSecondFactor() the empty-code check removed → red: same test (a request without code)
 *
 * Counter-checks (19.12.2026, intended):
 *   B  in showSetup() the otpauth link never shown → red: “setting it up: key, app link …”
 *   D  in confirmSecondFactor() the error not put at the field → red: same test
 *   E  copySecondFactorKey() without the catch toast → red: “a clipboard that refuses says so”
 *   F  newRecoveryCodes() shows codes on a refusal → red: “new codes and switching off …”
 *   G  disableSecondFactor() without reloading for a non-admin → red: same test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick } = require('../helpers/ui');

const ME = {
  success: true,
  loggedIn: true,
  user: { id: 2, username: 'bert', is_admin: false, secondFactorRequired: false },
};
const SETUP = { success: true, secret: 'JBSWY3DPEHPK3PXP', otpauth: 'otpauth://totp/BIM:bert?secret=JBSWY3DPEHPK3PXP' };
const NO = { $status: 400, success: false, error: 'Nicht erlaubt', code: 'refused' };
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

/** @param {Record<string, unknown>} answers */
async function profile(answers) {
  const o = await openUi({ '/v2/auth/me': ME, ...answers });
  o.d.querySelector('#umenu-pop [data-more-id="profile"]').click();
  return o;
}
const click = (/** @type {import('../helpers/ui').UiDocument} */ d, /** @type {string} */ action) =>
  d.querySelector(`#sf-surface [data-click="${action}"]`).click();

test('setting it up: key, app link, code at the field, recovery codes', async () => {
  let codeOk = false;
  const o = await profile({
    '/v2/auth/second-factor': { success: true, active: false, codes_left: 0, old_codes_until: null },
    '/v2/auth/second-factor/setup': SETUP,
    '/v2/auth/second-factor/confirm': () =>
      codeOk ? { success: true, codes: ['aaaa-1111', 'bbbb-2222'] } : { ...NO, error: 'Code falsch' },
  });
  try {
    /** @type {string[]} */
    const copied = [];
    Object.defineProperty(o.w.navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (/** @type {string} */ t) => {
          copied.push(t);
        },
      },
    });
    assert.ok(await waitFor(() => o.d.getElementById('sf-start')), 'set up offered');
    o.d.getElementById('sf-start').click();
    assert.ok(await waitFor(() => o.d.getElementById('sf-key')), 'key shown');
    assert.equal(o.d.getElementById('sf-key').textContent, 'JBSW Y3DP EHPK 3PXP');
    const link = o.d.getElementById('sf-otpauth');
    assert.equal(link.hidden, false, 'the app link is offered');
    assert.equal(link.getAttribute('href'), SETUP.otpauth);
    click(o.d, 'copySecondFactorKey');
    assert.ok(await waitFor(() => toasts(o.d).includes('Schlüssel kopiert')));
    assert.deepEqual(copied, ['JBSWY3DPEHPK3PXP']);

    o.d.getElementById('sf-confirm').click();
    await tick(20);
    assert.match(o.d.getElementById('sf-error').textContent, /sechsstelligen Code/);
    assert.equal(o.calls.filter(c => c.url.endsWith('/second-factor/confirm')).length, 0, 'no request without code');
    o.d.getElementById('sf-code').value = '000000';
    o.d.getElementById('sf-confirm').click();
    assert.ok(await waitFor(() => o.d.getElementById('sf-error').textContent.includes('Code falsch')));
    codeOk = true;
    o.d.getElementById('sf-code').value = '123456';
    o.d.getElementById('sf-confirm').click();
    assert.ok(await waitFor(() => o.d.getElementById('sf-codes')), 'codes shown');
    assert.equal(o.d.getElementById('sf-codes').textContent, 'aaaa-1111\nbbbb-2222');

    click(o.d, 'copyRecoveryCodes');
    assert.ok(await waitFor(() => copied.length === 2));
    /** @type {string[]} */
    const saved = [];
    o.w.URL.createObjectURL = () => 'blob:codes';
    o.w.URL.revokeObjectURL = () => {};
    o.w.HTMLAnchorElement.prototype.click = function () {
      saved.push(this.download);
    };
    click(o.d, 'saveRecoveryCodes');
    assert.deepEqual(saved, ['brickinventory-wiederherstellungscodes.txt']);
    o.d.getElementById('sf-saved').click();
    assert.ok(await waitFor(() => o.d.getElementById('sf-start')), 'back to the state');
  } finally {
    o.w.close();
  }
});

test('a refused setup is reported; a clipboard that refuses says so', async () => {
  let refuse = true;
  const o = await profile({
    '/v2/auth/second-factor': { success: true, active: false, codes_left: 0, old_codes_until: null },
    '/v2/auth/second-factor/setup': () => (refuse ? NO : { ...SETUP, otpauth: /** @type {null} */ (null) }),
  });
  try {
    Object.defineProperty(o.w.navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async () => Promise.reject(new Error('denied')) },
    });
    assert.ok(await waitFor(() => o.d.getElementById('sf-start')));
    o.d.getElementById('sf-start').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Nicht erlaubt')));
    refuse = false;
    o.d.getElementById('sf-start').click();
    assert.ok(await waitFor(() => o.d.getElementById('sf-key')));
    assert.equal(o.d.getElementById('sf-otpauth').hidden, true, 'no link without an otpauth address');
    click(o.d, 'copySecondFactorKey');
    assert.ok(await waitFor(() => toasts(o.d).includes('Kopieren nicht möglich')));
  } finally {
    o.w.close();
  }
});

test('new codes and switching off, each refused once', async () => {
  let refuse = true;
  let active = true;
  const o = await profile({
    '/v2/auth/second-factor': () => ({
      success: true,
      active,
      codes_left: 7,
      old_codes_until: /** @type {null} */ (null),
    }),
    '/v2/auth/second-factor/codes': () => (refuse ? NO : { success: true, codes: ['cccc-3333'] }),
    '/v2/auth/second-factor/disable': () => {
      if (refuse) return { ...NO, error: 'Abschalten verweigert' };
      active = false;
      return { success: true };
    },
  });
  try {
    assert.ok(await waitFor(() => /7 Wiederherstellungs/.test(o.d.getElementById('sf-surface').textContent)));
    click(o.d, 'newRecoveryCodes');
    assert.ok(await waitFor(() => toasts(o.d).includes('Nicht erlaubt')));
    assert.equal(o.d.getElementById('sf-codes'), null, 'no codes on a refusal');
    click(o.d, 'disableSecondFactor');
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
    o.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Abschalten verweigert')));
    refuse = false;
    click(o.d, 'newRecoveryCodes');
    assert.ok(await waitFor(() => o.d.getElementById('sf-codes')?.textContent === 'cccc-3333'));
    o.d.getElementById('sf-saved').click();
    assert.ok(await waitFor(() => o.d.querySelector('#sf-surface [data-click="disableSecondFactor"]')));
    click(o.d, 'disableSecondFactor');
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
    o.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('abgeschaltet')));
    assert.ok(await waitFor(() => o.d.getElementById('sf-start')), 'reloaded: set up offered again');
  } finally {
    o.w.close();
  }
});

test('a state that cannot be read says so', async () => {
  const o = await profile({ '/v2/auth/second-factor': { $status: 500, success: false, error: 'x', code: 'internal' } });
  try {
    assert.ok(await waitFor(() => o.d.querySelector('#sf-surface .voucher-empty')), 'the error stands in the area');
  } finally {
    o.w.close();
  }
});
