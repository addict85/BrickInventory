/**
 * UX check 28 on the real bundle in jsdom: singular and plural of the metrics and their explanation (M1), the
 * optional code in the second login step (M2), all field errors of the password rule at once (N6), no duplicate
 * sums in the finances (N7) and the hint without HTTPS in user language (N10).
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  kennzahl() writes only the number (label stays „Sets“) → red: “M1 a set …” („Set“ ≠ „Sets“)
 *   B  #bstat-hinweis not filled → red: “M1 a set …” (explanation missing below the bar)
 *   C  (01.12.2026) lc back in the required check of loginFieldsFilled → red: “M2 …” (no second
 *      request: the code is optional since the server asks every account without one for it)
 *   D  lc-status not set → red: “M2 …” (sentence „Code aus der Authenticator-App eingeben …“ missing)
 *   I  (06.12.2026) askSecondFactor() focuses and marks lp again instead of lc → red: “M2 …” (the
 *      focus goes to the code field)
 *   H  (01.12.2026) the sets metric back to the number of copies → red: “M1 several sets …”
 *      (4 instead of 3, no „4 Exemplare“ below)
 *   E  btn-sav-pw again with return after the error at the first field → red: “N6 …” (repetition without message)
 *   F  summenTabelle again with area rows in the tbody → red: “N7 …” („Bereichssummen doppelt“)
 *   G  auth.without_https again with COOKIE_SECURE=0 → red: “N10 …” (operator hint up front)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, SIGNED_IN, switchTab, view, waitFor, tick } = require('./helpers/ui');

const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
/** @param {Document} d */
const labels = d =>
  ['bstat-sets', 'bstat-parts', 'bstat-minifigs', 'bstat-instr'].map(id =>
    text(d.getElementById(id)?.parentElement?.querySelector('.bstat-l')),
  );
/** @param {Record<string, number>} s */
const stats = s => ({
  '/v2/stats': {
    success: true,
    stats: { ...SIGNED_IN['/v2/stats'].stats, ...s },
  },
});

test('M1 a set without a parts list: singular, explanation below the bar', async () => {
  const { w, d } = await openUi(
    stats({ total_sets: 1, total_quantity: 1, total_parts: 0, total_minifigs: 1, total_instructions: 1 }),
  );
  try {
    await waitFor(() => text(d.getElementById('bstat-sets')) === '1');
    assert.deepEqual(labels(d), ['Set', 'Teile', 'Minifigur', 'Anleitung']);
    assert.equal(text(d.getElementById('bstat-hint')), 'Teileliste für das Set fehlt noch');
    assert.equal(d.querySelector('.bstat-erklaert'), null, 'the metric itself is no longer rebuilt');
  } finally {
    w.close();
  }
});

test('M1 several sets with parts: plural, no explanation', async () => {
  const { w, d } = await openUi(
    stats({ total_sets: 3, total_quantity: 4, total_parts: 120, set_parts: 120, total_minifigs: 2 }),
  );
  try {
    assert.ok(await waitFor(() => text(d.getElementById('bstat-sets')) === '3'), 'Sets count distinct numbers');
    assert.deepEqual(labels(d), ['Sets', 'Teile', 'Minifiguren', 'Anleitungen']);
    assert.equal(text(d.getElementById('bstat-sets-sub')), '4 Exemplare');
    assert.equal(text(d.getElementById('bstat-hint')), '');
  } finally {
    w.close();
  }
});

test('M2 empty code in the second step: optional, the request goes without it', async () => {
  const { w, d, calls } = await openUi(
    {
      '/v2/auth/login': {
        $status: 401,
        success: false,
        error: 'Code aus der Authenticator-App nötig',
        code: 'second_factor_required',
        second_factor: true,
      },
    },
    { loggedIn: false },
  );
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    const logins = () => calls.filter(a => a.url.includes('/v2/auth/login'));
    d.getElementById('lu').value = 'anna';
    d.getElementById('lp').value = 'richtig-Passwort-1';
    d.getElementById('btn-login').click();
    await waitFor(() => d.getElementById('lc-row').style.display === '');
    assert.equal(logins().length, 1);
    const status = d.getElementById('lc-status');
    assert.equal(status.getAttribute('role'), 'status');
    assert.match(
      text(status),
      /^Code aus der Authenticator-App eingeben\. Kein zweiter Faktor eingerichtet\? Dann Passwort prüfen\./,
    );
    assert.match(d.getElementById('lc').getAttribute('aria-describedby') || '', /\blc-status\b/);
    assert.equal(text(d.getElementById('lerr')), '', 'without a code, no combined message yet');
    // The code step is the next step, not an error: the password field stays unmarked.
    assert.equal(d.activeElement?.id, 'lc', 'the focus goes to the code field');
    assert.notEqual(d.getElementById('lp').getAttribute('aria-invalid'), 'true');

    d.getElementById('btn-login').click();
    await waitFor(() => logins().length === 2);
    assert.equal(JSON.parse(logins()[1].body).code, undefined, 'an empty code field sends no code');
    assert.equal(text(d.getElementById('lc-error')), '');

    // The answer to the second request empties the field again; only then type the code.
    await tick(50);
    d.getElementById('lc').value = '123456';
    d.getElementById('btn-login').click();
    await waitFor(() => logins().length === 3);
    assert.equal(JSON.parse(logins()[2].body).code, '123456');
  } finally {
    w.close();
  }
});

test('M2 first step without a code field: the code is not required', async () => {
  const { w, d, calls } = await openUi(
    {
      '/v2/auth/login': {
        $status: 401,
        success: false,
        error: 'Benutzername oder Passwort falsch',
        code: 'credentials_invalid',
      },
    },
    { loggedIn: false },
  );
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    d.getElementById('lu').value = 'anna';
    d.getElementById('lp').value = 'wrong';
    d.getElementById('btn-login').click();
    await waitFor(() => text(d.getElementById('lerr')));
    assert.equal(calls.filter(a => a.url.includes('/v2/auth/login')).length, 1);
    assert.equal(text(d.getElementById('lc-error')), '');
  } finally {
    w.close();
  }
});

test('N6 change password: length and repetition reported at once', async () => {
  const { w, d, calls } = await openUi({
    '/v2/auth/profile': { success: true, user: { username: 'anna', email: 'anna@example.org', email_verified: true } },
  });
  try {
    await view(w, 'profile');
    d.getElementById('pw-n').value = 'short';
    d.getElementById('pw-r').value = 'anders';
    d.getElementById('btn-sav-pw').click();
    await tick(30);
    assert.match(text(d.getElementById('pw-n-error')), /mindestens \d+ Zeichen/);
    assert.equal(text(d.getElementById('pw-r-error')), 'Passwörter stimmen nicht überein');
    assert.equal(d.activeElement?.id, 'pw-n');
    assert.equal(
      d.getElementById('confirm-modal').style.display === 'flex',
      false,
      'confirmation prompt despite an error',
    );
    assert.equal(calls.filter(a => a.url.endsWith('/v2/auth/change-password')).length, 0);

    // Only the repetition wrong: only there a message, the old one at the first field is gone.
    d.getElementById('pw-n').value = 'lang-genug-Passwort-1';
    d.getElementById('btn-sav-pw').click();
    await tick(30);
    assert.equal(text(d.getElementById('pw-n-error')), '');
    assert.equal(text(d.getElementById('pw-r-error')), 'Passwörter stimmen nicht überein');
    assert.equal(d.activeElement?.id, 'pw-r');
  } finally {
    w.close();
  }
});

test('N7 finances: sum per area below the area, at the bottom only the grand total', async () => {
  const { w, d } = await openUi({
    '/v2/finance/valuation': {
      success: true,
      currency: 'EUR',
      totals: { min: '650', avg: '700', max: '760' },
      sets: [
        {
          set_number: '10294-1',
          name: 'Titanic',
          quantity: 1,
          purchase_price: 629,
          avg_price: 700,
          total_avg: '700',
          value_total: 700,
          acquisitions: [{ id: 1, condition: 'N', quantity: 1, purchase_price: 629, avg_price: 700, value_total: 700 }],
        },
      ],
    },
    '/v2/finance/parts-valuation': {
      success: true,
      currency: 'EUR',
      value_total: 0,
      parts: [
        {
          part_number: '3001',
          part_name: 'Brick 2 x 4',
          color_name: 'Red',
          quantity: 7,
          purchase_price: 9.99,
          avg_price: 0,
          acquisitions: [{ id: 3, condition: 'U', quantity: 7, purchase_price: 9.99 }],
        },
      ],
    },
  });
  try {
    await switchTab(w, 'finance');
    await waitFor(() => d.querySelector('#fin-tbl .dt-sum tfoot'));
    // Below everything only the grand total and the comparable pair, no section sum again.
    const bottom = [...d.querySelectorAll('#fin-tbl .dt-sum tbody tr')].map(text);
    assert.ok(
      bottom.every(r => /^Vergleichbar/.test(r)),
      `section totals twice: ${bottom}`,
    );
    assert.match(text(d.querySelector('#fin-tbl .dt-sum tfoot')), /^Total/);
    assert.ok(d.querySelector('[data-fin-kind="sets"] tfoot'), 'total below the sets is missing');
    assert.ok(d.querySelector('[data-fin-kind="parts"] tfoot'), 'total below the parts is missing');
  } finally {
    w.close();
  }
});

test('N10 without HTTPS: up front only "unencrypted", the operator hint only with a missing cookie', async () => {
  const { w, d } = await openUi(
    {
      '/v2/auth/login': {
        success: true,
        user: { id: 1, username: 'anna', is_admin: false },
        cookie_missing: true,
      },
    },
    { loggedIn: false, url: 'http://192.168.1.20/' },
  );
  try {
    await waitFor(() => typeof d.getElementById('btn-login')?.onclick === 'function');
    const upfront = d.getElementById('login-without-https');
    assert.equal(upfront.hidden, false);
    assert.equal(text(upfront), 'Verbindung unverschlüsselt: Passwort und Sitzung gehen ungeschützt durchs Netz.');
    assert.doesNotMatch(text(d.getElementById('login-screen')), /COOKIE_SECURE/);
    d.getElementById('lu').value = 'anna';
    d.getElementById('lp').value = 'richtig-Passwort-1';
    d.getElementById('btn-login').click();
    await waitFor(() => !d.getElementById('login-hint').hidden);
    assert.match(text(d.getElementById('login-hint')), /COOKIE_SECURE=0/);
  } finally {
    w.close();
  }
});
