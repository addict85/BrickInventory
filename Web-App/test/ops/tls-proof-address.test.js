/**
 * Where the server asks for its own certificate before it proves itself to an app (TLS_PROOF_ADDRESS,
 * src/infra/configFields.ts): what the operator names, otherwise the trusted proxy's address, marked as guessed
 * (src/infra/ownLeaf.ts says what that changes), and never the public name, whose DNS the proof guards against.
 *
 * Counter-checks (measured 25.12.2026, patches in test-counterchecks/):
 *   A  trustedProxy() without the UPSTREAM_PROXY condition → red: “behind another proxy …” (that certificate is
 *      not the one the app sees, and the app would report a machine in between)
 *   C  (02.01.2027) trustedProxy() without the guess → red: “without a word from the operator …”
 *   B  the comparison with the public name in proofAddress() dropped → red: “the public name is refused”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const _req = require('../helpers/sources').buildAndRequire();
const { loadConfig } = _req('src/infra/config.js');

const DIRECT = {
  NODE_ENV: 'development',
  APP_BASE_URL: 'https://lego.example.org',
  TRUST_PROXY: '172.28.73.10',
  UPSTREAM_PROXY: 'none',
};
const address = (/** @type {Record<string, string>} */ env) => loadConfig({ ...DIRECT, ...env }).tlsProofAddress;

test('under an old compose file with Caddy reached directly, its address is asked', () => {
  assert.deepEqual(address({}), { host: '172.28.73.10', port: 443 });
  assert.deepEqual(address({ UPSTREAM_PROXY: 'keiner' }), { host: '172.28.73.10', port: 443 });
});

test('without a word from the operator it is the trusted proxy, as a guess', () => {
  /** @type {Record<string, string | undefined>} */
  const now = { ...DIRECT, UPSTREAM_PROXY: undefined };
  assert.deepEqual(loadConfig(now).tlsProofAddress, { host: '172.28.73.10', port: 443, guessed: true });
  assert.equal(loadConfig(now).tlsProofOff, false);
  const off = loadConfig({ ...now, TLS_PROOF_ADDRESS: 'off' });
  assert.deepEqual([off.tlsProofAddress, off.tlsProofOff], [null, true]);
  const named = loadConfig({ ...now, TLS_PROOF_ADDRESS: '172.28.73.10:443' });
  assert.deepEqual(
    named.tlsProofAddress,
    { host: '172.28.73.10', port: 443 },
    'named, it counts without a second look',
  );
  assert.equal(loadConfig({ ...now, TRUST_PROXY: '172.28.73.10, 172.28.73.11' }).tlsProofAddress, null);
});

test('behind another proxy or without a fixed address nothing is guessed', () => {
  assert.equal(address({ UPSTREAM_PROXY: '172.28.73.20' }), null);
  assert.equal(address({ UPSTREAM_PROXY: '' }), null);
  assert.equal(address({ TRUST_PROXY: '172.28.73.8/29' }), null);
  assert.equal(address({ TRUST_PROXY: '' }), null);
});

test('the operator names the address or switches it off', () => {
  const behind = { UPSTREAM_PROXY: '172.28.73.20' };
  assert.deepEqual(address({ ...behind, TLS_PROOF_ADDRESS: '172.28.73.20' }), { host: '172.28.73.20', port: 443 });
  assert.deepEqual(address({ ...behind, TLS_PROOF_ADDRESS: 'npm:8443' }), { host: 'npm', port: 8443 });
  assert.deepEqual(address({ ...behind, TLS_PROOF_ADDRESS: '[fd00::2]:443' }), { host: 'fd00::2', port: 443 });
  assert.equal(address({ TLS_PROOF_ADDRESS: 'off' }), null);
  for (const wrong of ['https://npm', 'npm:0', 'npm:70000', 'a b', '::1'])
    assert.throws(() => address({ TLS_PROOF_ADDRESS: wrong }), /TLS_PROOF_ADDRESS/, wrong);
});

test('the public name is refused', () => {
  assert.throws(() => address({ TLS_PROOF_ADDRESS: 'LEGO.example.org:443' }), /TLS_PROOF_ADDRESS is the host/);
});
