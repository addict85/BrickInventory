/**
 * The checks before publishing (`release-check.py`), run against outputs in the format of
 * `apksigner verify --print-certs` and against descriptions like version-signiert.json of a release.
 * Runs in android.yml, job contract.
 *
 * Counter-checks:
 *   A  in certificate() `foreign = []` → red “a foreign certificate …”
 *   B  in version() `newValue >= alt_code` without commit comparison → red “an older or equally old state …”
 *   C  the pattern on `SHA256 digest` instead of `SHA-256 digest` → red “the stored certificate is accepted”
 *   D  release-certificate.sha256 without a value → red “the stored file names …”
 *   E  in description() `apkSha256` deleted from `should` → red “the signed description must name exactly this APK”
 *   F  in description() the line `wrong += deadline(…)` deleted → red “a description without a valid deadline …”
 *   G  in key() the check `if geliefert[0] not in app` with its return deleted → red “a description key the app
 *      does not know …”
 *   H  the transition path again with exit 0 → red “a description key the app does not know …”
 *   (01.12.2026, after the move from JUnit: B and E repeated against this file, seen red)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const TOOLS = __dirname;
const RELEASE = 'a51ff2f425d94b6f31a06b7805013cc801791b28e58404dc26c7c8298380af06';
const FOREIGN = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const DAY = 86_400;
const now = Math.floor(Date.now() / 1000);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-check-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
function file(content) {
  const f = path.join(dir, `f${n++}.txt`);
  fs.writeFileSync(f, content);
  return f;
}

function check(...args) {
  const r = spawnSync('python3', [path.join(TOOLS, 'release-check.py'), ...args], { encoding: 'utf8', timeout: 30_000 });
  assert.equal(r.error, undefined, String(r.error));
  return r.status;
}

/** A public EC key as PEM, as `openssl pkey -pubout` writes it. */
const pem = () => crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'pem' });

const apksigner = (...sha) =>
  file(sha.map((s, i) => `Signer #${i + 1} certificate DN: CN=Brickfan\nSigner #${i + 1} certificate SHA-256 digest: ${s}\n` +
    `Signer #${i + 1} certificate SHA-1 digest: 00\nSigner #${i + 1} certificate MD5 digest: 00\n`).join(''));

test('the stored certificate is accepted', () => {
  assert.equal(check('certificate', apksigner(RELEASE), file(`# comment\n${RELEASE}\n`)), 0);
  const likeKeytool = RELEASE.toUpperCase().match(/../g).join(':');
  assert.equal(check('certificate', apksigner(RELEASE), file(likeKeytool)), 0, 'with colons like keytool');
});

test('a foreign certificate is rejected, even next to the real one', () => {
  assert.equal(check('certificate', apksigner(FOREIGN), file(RELEASE)), 1);
  assert.equal(check('certificate', apksigner(RELEASE, FOREIGN), file(RELEASE)), 1);
  assert.equal(check('certificate', file('DOES NOT VERIFY'), file(RELEASE)), 2, 'without a certificate in the output');
  assert.equal(check('certificate', apksigner(RELEASE), file('# empty\n')), 2, 'without an expected value');
});

test('the stored file names the release certificate', () => {
  assert.equal(check('certificate', apksigner(RELEASE), path.join(TOOLS, 'release-certificate.sha256')), 0);
});

test('a description key the app does not know is rejected', () => {
  const old = pem();
  const newValue = pem();
  const app = file(`# comment\n${old}${newValue}`);
  assert.equal(check('key', file(newValue), app), 0, "one of the app's two keys");
  assert.equal(check('key', file(pem()), app), 1, 'a foreign key');
  assert.equal(check('key', '/does/not/exist.pem', app), 1, 'no description signature although the app requires one');
  assert.equal(check('key', file(newValue), file('# empty\n')), 3, 'the app knows none yet: reported separately');
  assert.equal(check('key', file(newValue), file('-----BEGIN PUBLIC KEY-----\n%%%\n-----END PUBLIC KEY-----')), 2, 'a broken block');
});

test("the app's key file is readable for the workflow", () => {
  const key = path.join(TOOLS, '..', 'core-resources/src/main/res/raw/description_key.pem');
  assert.notEqual(check('key', '/does/not/exist.pem', key), 2, 'the workflow cannot read res/raw/description_key.pem');
});

const version = (code, commit) => file(JSON.stringify({ versionCode: code, versionName: 'x', commit }));

test('only a newer state becomes the newest APK', () => {
  assert.equal(check('version', version(200001444, 'aaa'), '200001445', 'bbb'), 0);
  assert.equal(check('version', '-', '200001445', 'bbb'), 0, 'nothing published yet');
  assert.equal(check('version', version(200001444, 'aaa'), '200001444', 'aaa'), 0, 'the same commit once more');
});

test('an older or equally old state of another commit is rejected', () => {
  assert.equal(check('version', version(200001444, 'aaa'), '200001443', 'bbb'), 1);
  assert.equal(check('version', version(200001444, 'aaa'), '200001444', 'bbb'), 1);
  assert.equal(check('version', file('broken'), '200001445', 'bbb'), 2);
  assert.equal(check('version', version(200001444, 'aaa'), 'abc', 'bbb'), 2);
});

const STORE = 'https://github.com/addict85/BrickInventory/releases/download/android-v1.2.3';
const META = () => file(JSON.stringify({ elements: [{ versionCode: 200001445, versionName: '1.2.3' }] }));
// sha256("apk-inhalt"), length 10
const SHA = crypto.createHash('sha256').update('apk-inhalt').digest('hex');

test('the signed description must name exactly this APK', () => {
  const apk = file('apk-inhalt');
  const other = file('anderes-apk');
  const meta = META();
  const data = ({ code = 200001445, url = `${STORE}/BrickInventory-200001445.apk`, checksum = SHA } = {}) => file(JSON.stringify({
    versionCode: code, versionName: '1.2.3', commit: 'bbb', apkUrl: url, apkSize: 10, apkSha256: checksum,
    ausgestellt: now, gueltigBis: now + 30 * DAY,
  }));
  assert.equal(check('description', data(), apk, meta, 'bbb', STORE), 0);
  assert.equal(check('description', data(), other, meta, 'bbb', STORE), 1, 'another APK');
  assert.equal(check('description', data({ checksum: '0'.repeat(64) }), apk, meta, 'bbb', STORE), 1, 'a wrong checksum');
  assert.equal(check('description',
    data({ url: 'https://github.com/addict85/BrickInventory/releases/latest/download/BrickInventory.apk' }),
    apk, meta, 'bbb', STORE), 1, 'the fixed link instead of the version attachment');
  assert.equal(check('description', data({ code: 200001444 }), apk, meta, 'bbb', STORE), 1, 'another version');
  assert.equal(check('description', data(), apk, meta, 'ccc', STORE), 1, 'another commit');
  assert.equal(check('description', file('broken'), apk, meta, 'bbb', STORE), 2);
});

test('a description without a valid deadline is not published', () => {
  const apk = file('apk-inhalt');
  const meta = META();
  const base = `{"versionCode":200001445,"versionName":"1.2.3","commit":"bbb","apkUrl":"${STORE}/BrickInventory-200001445.apk",` +
    `"apkSize":10,"apkSha256":"${SHA}"`;
  const withDeadline = (deadline) => check('description', file(`${base}${deadline}}`), apk, meta, 'bbb', STORE);
  assert.equal(withDeadline(`,"ausgestellt":${now},"gueltigBis":${now + 30 * DAY}`), 0);
  assert.equal(withDeadline(''), 1, 'without a deadline');
  assert.equal(withDeadline(`,"ausgestellt":${now - 2 * DAY},"gueltigBis":${now + 28 * DAY}`), 1, 'issued two days ago');
  assert.equal(withDeadline(`,"ausgestellt":${now},"gueltigBis":${now + 100 * DAY}`), 1, 'valid for 100 days');
  assert.equal(withDeadline(`,"ausgestellt":${now},"gueltigBis":${now - 1}`), 1, 'valid until before issuing');
  assert.equal(withDeadline(`,"ausgestellt":"${now}","gueltigBis":${now + DAY}`), 1, 'as text instead of a number');
});
