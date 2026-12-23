/**
 * The announced next TLS key (TLS_NEXT_SPKI): the Android app reads it from the header on /api over the
 * pinned connection and later accepts that key without asking; the well-known document shows it to the operator.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  the header line in startup/app.ts removed → red: “an announced key goes out on every API answer”
 * Counter-checks (planned, verify in test phase):
 *   B  the 32-byte check in the spkiList rule (src/infra/config.ts) removed → red:
 *      “a value that is no SPKI hash is a startup error with a name”
 *   C  the length guard in routes/wellKnown.ts dropped (always 200) → red: “without an announcement …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { buildAndRequire, environment } = require('../helpers/sources');
const { testServer } = require('../helpers/server');

const _req = buildAndRequire();
const { loadConfig, ConfigError } = _req('src/infra/config.js');

const NEXT = crypto.randomBytes(32).toString('base64');
const RESERVE = crypto.randomBytes(32).toString('base64');

/** @param {import('node:test').TestContext} t @param {Record<string, string | undefined>} values */
function withEnvironment(t, values) {
  const prior = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]));
  environment(values);
  t.after(() => {
    for (const [k, v] of Object.entries(prior)) environment({ [k]: v });
  });
}

test('without an announcement there is no header and no document', async t => {
  withEnvironment(t, { TLS_NEXT_SPKI: '' });
  const { base } = testServer(_req, { t });
  const api = await fetch(`${base}/api/v2/no-such-route`);
  assert.equal(api.headers.get('x-tls-next-spki'), null);
  assert.ok(api.headers.get('x-api-version'), 'the probe did not reach the /api headers');
  const r = await fetch(`${base}/.well-known/brickinventory-next-key.json`);
  assert.equal(r.status, 404);
  assert.match(await r.text(), /TLS_NEXT_SPKI/);
});

test('an announced key goes out on every API answer and in the document', async t => {
  withEnvironment(t, { TLS_NEXT_SPKI: `${NEXT}, ${RESERVE};${NEXT}` });
  const { base } = testServer(_req, { t });
  const api = await fetch(`${base}/api/v2/no-such-route`);
  assert.equal(api.headers.get('x-tls-next-spki'), `${NEXT},${RESERVE}`);
  const r = await fetch(`${base}/.well-known/brickinventory-next-key.json`);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { next_spki: [NEXT, RESERVE] });
});

test('a value that is no SPKI hash is a startup error with a name', () => {
  /** @param {Record<string, string | undefined>} env */
  const error = env => {
    try {
      loadConfig(env);
      return [];
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      return /** @type {{ error: string[] }} */ (e).error;
    }
  };
  const short = crypto.randomBytes(31).toString('base64');
  assert.match(error({ TLS_NEXT_SPKI: short }).join(), /TLS_NEXT_SPKI=.*is not an SPKI SHA-256/);
  assert.match(error({ TLS_NEXT_SPKI: 'AB:CD' }).join(), /is not an SPKI SHA-256/);
  const five = Array.from({ length: 5 }, () => crypto.randomBytes(32).toString('base64')).join(',');
  assert.match(error({ TLS_NEXT_SPKI: five }).join(), /at most 4 keys/);
  assert.deepEqual(error({ TLS_NEXT_SPKI: NEXT }), []);
});
