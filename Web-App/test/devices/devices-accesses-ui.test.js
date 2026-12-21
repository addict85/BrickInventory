/**
 * The device page (views/app/accesses.js) on the real bundle in jsdom: the sign-in code's hints and
 * countdown, the key comparison, the pairing's other end states, the device list with every kind of
 * access, signing devices out, and the certificate panel.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   C  in showCompareCode() the six-digit check removed → red: “the comparison code …” (request sent)
 *   F  in signedInDevices() the sessions refusal ignored → red: “a refused list says so”
 *
 * Counter-checks (19.12.2026, intended):
 *   B  in startQrCountdown() the `left <= 0` block removed → red: “an expired code disappears”
 *   D  in checkPairing() the `confirmed` branch removed → red: “a confirmed pairing waits for the app”
 *   E  in tokenRow() `tk.never_expires ?` swapped → red: “every kind of access is listed”
 *   G  in revokeToken() `showError(d)` removed → red: “signing devices out”
 *   H  in loadTls() `d.https ?` swapped → red: “the certificate panel”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, viewMounted, waitFor, tick } = require('../helpers/ui');

const FP_HEX = 'AB:'.repeat(31) + 'CD';
const QR = {
  success: true,
  url: 'http://192.168.1.5:3000',
  token: 'bim:xyz',
  pairing: 9,
  expires_in: 2,
  token_days: 0,
  fp: 'ZmluZ2VycHJpbnQ=',
  cert_sha256: 'AA:BB:CC',
};
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;

test('the code names its lifetime, the certificate and the plain address', async () => {
  for (const [days, expected] of /** @type {const} */ ([
    [0, /nie ab/],
    [30, /30/],
  ])) {
    const o = await openUi({ '/v2/auth/qr-token': { ...QR, expires_in: 300, token_days: days } });
    try {
      await viewMounted(o.w, 'app');
      o.d.getElementById('btn-gen-qr').click();
      assert.ok(await waitFor(() => o.d.getElementById('qr-code').textContent.includes('bim:xyz')));
      assert.match(o.d.getElementById('qr-access-hint').textContent, expected);
      assert.equal(o.d.getElementById('qr-ca-fp').hidden, false);
      assert.match(o.d.getElementById('qr-ca-fp').textContent, /AA:BB:CC/);
      assert.equal(o.d.getElementById('qr-tls-hint').hidden, false, 'a plain http address is pointed out');
      assert.equal(o.d.getElementById('qr-compare').hidden, false, 'a pinned code offers the comparison');
    } finally {
      o.w.close();
    }
  }
});

test('a refused code shows the reason instead of a code', async () => {
  const o = await openUi({
    '/v2/auth/qr-token': { $status: 429, success: false, error: 'Zu viele Codes', code: 'rate_limited' },
  });
  try {
    await viewMounted(o.w, 'app');
    o.d.getElementById('btn-gen-qr').click();
    assert.ok(await waitFor(() => o.d.getElementById('qr-hint').textContent.includes('Zu viele Codes')));
    assert.equal(o.d.getElementById('qr-code').textContent, '');
  } finally {
    o.w.close();
  }
});

test('an expired code disappears', async () => {
  const o = await openUi({
    '/v2/auth/qr-token': { ...QR, expires_in: 1 },
    '/v2/auth/qr-pairing/9': { success: true, state: 'open', device: null, ip_range: null },
  });
  try {
    await viewMounted(o.w, 'app');
    o.d.getElementById('btn-gen-qr').click();
    assert.ok(await waitFor(() => o.d.getElementById('qr-code').textContent.includes('bim:xyz')));
    assert.ok(await waitFor(() => /abgelaufen/i.test(o.d.getElementById('qr-hint').textContent), 3000));
    assert.equal(o.d.getElementById('qr-code').textContent, '');
  } finally {
    o.w.close();
  }
});

test('the comparison code: six digits, a refusal, the answer', async () => {
  let refuse = true;
  const sent = /** @type {unknown[]} */ ([]);
  const o = await openUi({
    '/v2/auth/qr-token': { ...QR, expires_in: 300 },
    '/v2/auth/qr-pairing/9': { success: true, state: 'open', device: null, ip_range: null },
    '/v2/auth/qr-pairing/9/compare-code': (/** @type {string} */ _u, /** @type {any} */ r) => {
      sent.push(JSON.parse(r.body));
      return refuse
        ? { $status: 409, success: false, error: 'Kopplung vorbei', code: 'pairing_over' }
        : { success: true, code: '482913' };
    },
  });
  try {
    await viewMounted(o.w, 'app');
    o.d.getElementById('btn-gen-qr').click();
    assert.ok(await waitFor(() => !o.d.getElementById('qr-compare').hidden));
    const field = o.d.getElementById('qr-compare-nonce');
    const out = o.d.getElementById('qr-compare-result');
    const show = o.d.querySelector('[data-click="showCompareCode"]');
    field.value = '12 34';
    show.click();
    await tick(20);
    assert.ok(out.textContent.trim(), 'too short is said at the field');
    assert.equal(sent.length, 0, 'nothing sent');
    field.value = '123 456';
    show.click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Kopplung vorbei')));
    assert.equal(out.textContent, '');
    refuse = false;
    show.click();
    assert.ok(await waitFor(() => out.textContent.includes('482 913')), out.textContent);
    assert.deepEqual(sent, [{ nonce: '123456' }, { nonce: '123456' }]);
  } finally {
    o.w.close();
  }
});

test('a confirmed pairing waits for the app; a refused confirmation is reported; expired ends it', async () => {
  let state = 'waiting';
  const o = await openUi({
    '/v2/auth/qr-token': { ...QR, expires_in: 300 },
    '/v2/auth/qr-pairing/9': () => ({
      success: true,
      state,
      device: /** @type {null} */ (null),
      ip_range: /** @type {null} */ (null),
    }),
    '/v2/auth/qr-pairing/9/confirm': () => {
      state = 'confirmed';
      return { $status: 400, success: false, error: 'Code falsch', code: 'code_wrong' };
    },
  });
  try {
    await viewMounted(o.w, 'app');
    o.d.getElementById('btn-gen-qr').click();
    assert.ok(await waitFor(() => !o.d.getElementById('qr-pairing').hidden, 4000), 'the question appears');
    assert.match(o.d.getElementById('qr-pairing-text').textContent, /—/);
    o.d.getElementById('qr-pairing-code').value = '000000';
    o.d.querySelector('[data-click="confirmQrPairing"]').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Code falsch')));
    assert.ok(await waitFor(() => o.d.getElementById('qr-pairing-field').hidden), 'the field goes');
    const confirmed = o.d.getElementById('qr-pairing-text').textContent;
    state = 'expired';
    assert.ok(await waitFor(() => o.d.getElementById('qr-pairing-text').textContent !== confirmed, 4000));
    assert.match(o.d.getElementById('qr-pairing-text').textContent, /abgelehnt|abgelaufen/);
  } finally {
    o.w.close();
  }
});

const sessions = [
  {
    session_id: 's-own',
    device: 'Firefox · Linux',
    signed_in_at: '2026-12-01T09:00:00Z',
    last_used: '2026-12-02T09:35:00Z',
    expires_at: '2026-12-09T09:00:00Z',
    current: true,
  },
  {
    session_id: 's-other',
    device: '',
    signed_in_at: '2026-12-01T09:00:00Z',
    last_used: '2026-12-02T09:35:00Z',
    expires_at: '2026-12-09T09:00:00Z',
    current: false,
  },
];
const token = (/** @type {object} */ o) => ({
  token_id: 't1',
  label: 'Pixel 9',
  created_at: '2026-11-01T09:00:00Z',
  last_used: /** @type {null} */ (null),
  expires_at: '2027-01-01T00:00:00Z',
  never_expires: false,
  current: false,
  token_prefix: 'bim_',
  hard_expires_at: /** @type {null} */ (null),
  scope: 'app',
  ip_range: /** @type {null} */ (null),
  rotated_at: '2026-11-01T09:00:00Z',
  request_bound: true,
  ...o,
});
const tokens = [
  token({}),
  token({
    token_id: 't2',
    label: null,
    never_expires: true,
    scope: 'voll',
    ip_range: '10.0.0.0/24',
    request_bound: false,
  }),
  token({ token_id: 't3', label: 'Tablet', hard_expires_at: '2027-06-01T00:00:00Z' }),
];

/** @param {import('../helpers/ui').Answers} answers */
async function profile(answers) {
  const o = await openUi(answers);
  o.d.querySelector('#umenu-pop [data-more-id="profile"]').click();
  return o;
}

test('every kind of access is listed', async () => {
  const o = await profile({
    '/v2/settings/tokens': { success: true, tokens },
    '/v2/settings/sessions': { success: true, sessions },
  });
  try {
    assert.ok(await waitFor(() => o.d.querySelectorAll('#tokens-tbl tbody tr').length === 5));
    const text = o.d.getElementById('tokens-tbl').textContent;
    assert.match(text, /10\.0\.0\.0\/24/, 'the network column appears with a bound token');
    assert.match(text, /nie/i, 'an unlimited token says never');
    assert.equal(o.d.querySelectorAll('#tokens-tbl [data-click="revokeSession"]').length, 1, 'not the own session');
    assert.equal(o.d.querySelectorAll('#tokens-tbl [data-click="revokeToken"]').length, 3);
    assert.equal(o.d.querySelector('#tokens-tbl [data-click="revokeToken"][data-arg="t2"]').dataset.arg2, '');
  } finally {
    o.w.close();
  }
});

test('a refused list says so', async () => {
  for (const refused of ['/v2/settings/tokens', '/v2/settings/sessions']) {
    const o = await profile({
      '/v2/settings/tokens': { success: true, tokens },
      '/v2/settings/sessions': { success: true, sessions },
      [refused]: { $status: 503, success: false, error: 'Liste nicht lesbar', code: 'unavailable' },
    });
    try {
      assert.ok(
        await waitFor(() => o.d.getElementById('tokens-tbl').textContent.includes('Liste nicht lesbar')),
        refused,
      );
    } finally {
      o.w.close();
    }
  }
});

test('signing devices out', async () => {
  let refuse = true;
  const deleted = /** @type {string[]} */ ([]);
  const o = await profile({
    '/v2/settings/tokens': { success: true, tokens },
    '/v2/settings/sessions': { success: true, sessions },
    '/v2/settings/tokens/t1': () => {
      deleted.push('t1');
      return refuse ? { $status: 404, success: false, error: 'Zugang weg', code: 'not_found' } : { success: true };
    },
    '/v2/settings/sessions/s-other': () => {
      deleted.push('s-other');
      return { $status: 404, success: false, error: 'Sitzung weg', code: 'not_found' };
    },
    '/v2/settings/sessions/end-others': { success: true, accesses: 3, deleted: 1 },
  });
  const yes = async () => {
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')), 'asks first');
    o.d.getElementById('cd-confirm').click();
  };
  try {
    assert.ok(await waitFor(() => o.d.querySelector('#tokens-tbl [data-click="revokeToken"]')));
    o.d.querySelector('#tokens-tbl [data-click="revokeToken"][data-arg="t1"]').click();
    await yes();
    assert.ok(await waitFor(() => toasts(o.d).includes('Zugang weg')));
    refuse = false;
    o.d.querySelector('#tokens-tbl [data-click="revokeToken"][data-arg="t1"]').click();
    await yes();
    assert.ok(await waitFor(() => /abgemeldet/i.test(toasts(o.d))), toasts(o.d));
    o.d.querySelector('#tokens-tbl [data-click="revokeSession"]').click();
    await yes();
    assert.ok(await waitFor(() => toasts(o.d).includes('Sitzung weg')));
    o.d.querySelector('[data-click="revokeOtherTokens"]').click();
    await yes();
    assert.ok(await waitFor(() => /4/.test(toasts(o.d)) && o.calls.some(c => c.url.includes('end-others'))));
    assert.deepEqual(deleted, ['t1', 't1', 's-other']);
  } finally {
    o.w.close();
  }
});

test('signing all others out stops at a refused list or a refused request', async () => {
  for (const [path, message] of [
    ['/v2/settings/sessions', 'Liste nicht lesbar'],
    ['/v2/settings/sessions/end-others', 'Nicht möglich'],
  ]) {
    const o = await profile({
      '/v2/settings/tokens': { success: true, tokens },
      '/v2/settings/sessions': { success: true, sessions },
    });
    try {
      assert.ok(await waitFor(() => o.d.querySelector('#tokens-tbl [data-click="revokeToken"]')));
      o.w.fetch = (real => async (/** @type {string} */ url, /** @type {any} */ init) => {
        if (String(url).split('?')[0].endsWith(path))
          return {
            ok: false,
            status: 503,
            headers: { get: () => 'application/json' },
            json: async () => ({ success: false, error: message, code: 'unavailable' }),
          };
        return real(url, init);
      })(o.w.fetch);
      o.d.querySelector('[data-click="revokeOtherTokens"]').click();
      if (path.endsWith('end-others')) {
        assert.ok(await waitFor(() => o.d.getElementById('confirm-modal').classList.contains('open')));
        o.d.getElementById('cd-confirm').click();
      }
      assert.ok(await waitFor(() => toasts(o.d).includes(message)), path);
    } finally {
      o.w.close();
    }
  }
});

test('the certificate panel', async () => {
  const cases = /** @type {const} */ ([
    [{ $status: 500, success: false, error: 'TLS unlesbar', code: 'internal' }, /TLS unlesbar/],
    [{ success: true, https: true, fp: /** @type {null} */ (null) }, /CA|Zertifikat/],
    [
      {
        success: true,
        https: true,
        fp: 'ZmluZ2VycHJpbnQ=',
        fp_hex: FP_HEX,
        subject: 'CN=BrickInventory CA',
        valid_until: '2030-01-01T00:00:00Z',
        download: '/api/v2/settings/tls/ca.crt',
      },
      /ABAB ABAB/,
    ],
  ]);
  for (const [answer, expected] of cases) {
    const o = await openUi({ '/v2/settings/tls': answer });
    try {
      o.d.querySelector('#tab-more [data-more-id="app"]').click();
      assert.ok(
        await waitFor(() => expected.test(o.d.getElementById('tls-surface')?.textContent ?? '')),
        String(expected),
      );
    } finally {
      o.w.close();
    }
  }
});
