/**
 * What the sign-in QR code carries: address and token always, the root pin `fp` and the
 * server certificate `leaf` only when the server names them. Without the QR library the
 * page writes the payload as text, so the test reads exactly what the app would scan.
 *
 * Counter-checks (29.11.2026):
 *   A  `...(d.leaf ? { leaf: d.leaf } : {})` removed in accesses.js → red: “fp and leaf
 *      travel in the code …”
 *   B  `fp` spread removed → red: the same check
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, viewMounted, waitFor } = require('../helpers/ui');

const FP = '6a2+vi4vM1RWOxXv8B8h4GIn8x0V+ELcjAp3DATfCE8=';
const LEAF = 'N3/8TmZexexJN1wTiG1qcdjYhdQ/Bm3Gds0Om73H7wQ=';

/** @param {{ fp?: string, leaf?: string }} extra */
async function payload(extra) {
  const o = await openUi({
    '/v2/auth/qr-token': {
      success: true,
      url: 'https://lego.example.org',
      token: 'bim:abc',
      expires_in: 300,
      token_days: null,
      ...extra,
    },
  });
  try {
    await viewMounted(o.w, 'app');
    o.d.getElementById('btn-gen-qr').click();
    await waitFor(() => o.d.getElementById('qr-code').textContent.includes('bim:abc'));
    return JSON.parse(o.d.getElementById('qr-code').textContent);
  } finally {
    o.w.close();
  }
}

test('fp and leaf travel in the code when the server names them', async () => {
  assert.deepEqual(await payload({ fp: FP, leaf: LEAF }), {
    url: 'https://lego.example.org',
    token: 'bim:abc',
    fp: FP,
    leaf: LEAF,
  });
});

test('without them the code stays as before', async () => {
  assert.deepEqual(await payload({}), { url: 'https://lego.example.org', token: 'bim:abc' });
});
