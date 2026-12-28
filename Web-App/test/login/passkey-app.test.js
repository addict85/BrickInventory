/**
 * The Android app as a party of the passkeys: /.well-known/assetlinks.json and the
 * origin `android:apk-key-hash:…` come from the published app's certificates and PASSKEY_ANDROID_CERTIFICATES.
 * Whether the server accepts the response of an app is checked by passkeys-db.test.js.
 *
 * Counter-checks (measured on 31.10.2026):
 *   A  in assetlinks() the colons left out (`hex` instead of `AB:CD:…`) →
 *      red: “the document names package and fingerprint …”
 *   B  in androidOrigins() base64 instead of base64url → red: “the origin is …”
 *   C  in the androidCertificates rule (src/infra/config.ts) the form check removed → red: “a wrong fingerprint or package name is a startup error with a name”
 *   D  the router in routes/wellKnown.ts without the path `.well-known` → red: “without
 *      an accepted app there is no document” and “the document names …”
 *   E  in acceptedApp() (src/infra/configFields.ts) `builtIn` always [] → red: “the published app counts without a
 *      setting, …”; `own.only ||` removed → red: “only: replaces the built-in certificates”
 *   F  appBindingHint() without the look at the certificates → red: “the start names an empty list …”
 */
const test = require('node:test');
const { environment } = require('../helpers/sources');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { buildAndRequire } = require('../helpers/sources');
const { testServer } = require('../helpers/server');

const _req = buildAndRequire();
const { appBindingHint, loadConfig, ConfigError } = _req('src/infra/config.js');
const { androidOrigins: origins } = _req('src/factors/androidApp.js');
const androidOrigins = () => origins(_req('src/infra/config.js').config());

/** A hash whose base64 contains a „+“ and a „/“: base64url must replace them. */
const HASH = Buffer.from('fbff' + '00'.repeat(28) + 'fbff', 'hex');
const WITH_COLON = HASH.toString('hex').toUpperCase().match(/../g).join(':');

/** @param {import('node:test').TestContext} t @param {Record<string, string | undefined>} values */
function withEnvironment(t, values) {
  const prior = Object.fromEntries(Object.keys(values).map(k => [k, process.env[k]]));
  environment(values);
  t.after(() => {
    for (const [k, v] of Object.entries(prior)) {
      if (v === undefined) environment({ [k]: undefined });
      else environment({ [k]: v });
    }
  });
}

/** The certificates the published app is signed with, as the release run knows them. */
const PUBLISHED = fs
  .readFileSync(path.join(__dirname, '../../../Android-App/tools/release-certificate.sha256'), 'utf8')
  .split('\n')
  .filter(line => /^[0-9a-f]{64}/.test(line))
  .map(line => line.slice(0, 64).toUpperCase());

test('the published app counts without a setting, and the variable adds to it', () => {
  assert.equal(PUBLISHED.length, 2);
  assert.deepEqual(loadConfig({}).androidCertificates, PUBLISHED);
  assert.deepEqual(loadConfig({ PASSKEY_ANDROID_CERTIFICATES: WITH_COLON }).androidCertificates, [
    ...PUBLISHED,
    HASH.toString('hex').toUpperCase(),
  ]);
  assert.deepEqual(
    loadConfig({ PASSKEY_ANDROID_PACKAGE: 'org.example.fork' }).androidCertificates,
    [],
    'the built-in certificates vouch for no other package',
  );
});

test('only: replaces the built-in certificates', () => {
  const own = HASH.toString('hex').toUpperCase();
  assert.deepEqual(loadConfig({ PASSKEY_ANDROID_CERTIFICATES: `only:${own}` }).androidCertificates, [own]);
  assert.deepEqual(loadConfig({ PASSKEY_ANDROID_CERTIFICATES: 'only:' }).androidCertificates, []);
});

test('the start names an empty list only while signatures are required', () => {
  const env = { NODE_ENV: 'production', PASSKEY_ANDROID_CERTIFICATES: 'only:' };
  assert.equal(appBindingHint(loadConfig({ NODE_ENV: 'production' })), null);
  assert.match(appBindingHint(loadConfig(env)) ?? '', /PASSKEY_ANDROID_CERTIFICATES.*must be signed/);
  assert.equal(appBindingHint(loadConfig({ ...env, REQUEST_PROOF_REQUIRED_FROM: 'off' })), null);
});

test('without an accepted app there is no document and no app origin', async t => {
  withEnvironment(t, { PASSKEY_ANDROID_CERTIFICATES: 'only:' });
  const { base } = testServer(_req, { t });
  const r = await fetch(`${base}/.well-known/assetlinks.json`);
  assert.equal(r.status, 404);
  assert.match(await r.text(), /PASSKEY_ANDROID_CERTIFICATES/);
  assert.deepEqual(androidOrigins(), []);
});

test('the document names package and fingerprint, only for the credentials', async t => {
  withEnvironment(t, {
    PASSKEY_ANDROID_CERTIFICATES: HASH.toString('hex'),
    PASSKEY_ANDROID_PACKAGE: 'ch.brickinventoryapp.debug',
  });
  const { base } = testServer(_req, { t });
  const r = await fetch(`${base}/.well-known/assetlinks.json`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(await r.json(), [
    {
      relation: ['delegate_permission/common.get_login_creds'],
      target: {
        namespace: 'android_app',
        package_name: 'ch.brickinventoryapp.debug',
        sha256_cert_fingerprints: [WITH_COLON],
      },
    },
  ]);
});

test('the origin is base64url of the hash, regardless of the notation it is entered in', t => {
  withEnvironment(t, { PASSKEY_ANDROID_CERTIFICATES: `only:${WITH_COLON.toLowerCase()}, ${HASH.toString('hex')}` });
  const expected =
    'android:apk-key-hash:' + HASH.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  assert.match(HASH.toString('base64'), /[+/]/, 'The probe does not cover the replacement');
  assert.deepEqual(androidOrigins(), [expected], 'entered twice counts once');
});

test('a wrong fingerprint or package name is a startup error with a name', () => {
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
  assert.match(
    error({ PASSKEY_ANDROID_CERTIFICATES: 'AB:CD' }).join(),
    /PASSKEY_ANDROID_CERTIFICATES="AB:CD" AB:CD is not/,
  );
  assert.match(
    error({ PASSKEY_ANDROID_CERTIFICATES: crypto.randomBytes(32).toString('hex') + 'x' }).join(),
    /is not a SHA-256/,
  );
  assert.match(error({ PASSKEY_ANDROID_PACKAGE: 'kein paket' }).join(), /PASSKEY_ANDROID_PACKAGE/);
  assert.deepEqual(error({ PASSKEY_ANDROID_CERTIFICATES: crypto.randomBytes(32).toString('hex') }), []);
});
