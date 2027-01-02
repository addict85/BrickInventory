/**
 * The free Android build is optional: without any stored key sign-apk.sh signs nothing and stays green, and
 * publish.sh records the release without an attachment. A half stored key, or an APK nobody vouches for, stops the run.
 *
 * Counter-checks (measured 25.12.2026, each alone):
 *   A  sign-apk.sh without the early end for a missing key → red “no key at all …”
 *   B  that early end also when only the keystore is missing → red “a half stored key …”
 *   C  publish.sh without the check for an APK beside an empty checksum → red “an APK without a checksum …”
 *   D  publish.sh taking the first certificate of the file (27.12.2026) → red “a release without a free build …”
 *   E  publish.sh without the comparison of the attached file (02.01.2027) → red “a rerun with another build …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const W = require('../helpers/workflows');

const KEY = {
  FOSS_BASE64: 'eA==',
  FOSS_KS_PASS: 'x',
  FOSS_ALIAS: 'foss',
  FOSS_PASS: 'x',
  EXPECTED_CERT: 'a'.repeat(64),
};
const sha256 = (/** @type {string} */ s) => crypto.createHash('sha256').update(s).digest('hex');

/** @param {import('node:test').TestContext} t @param {Partial<typeof KEY>} key */
function sign(t, key) {
  const temp = W.scratch(t, 'foss-');
  fs.mkdirSync(path.join(temp, 'foss-in'));
  fs.writeFileSync(path.join(temp, 'foss-in', 'app-release-unsigned.apk'), 'apk');
  return W.runScript(t, 'foss/sign-apk.sh', { env: { RUNNER_TEMP: temp, IN_SUM: sha256('apk'), ...key } });
}

/**
 * publish.sh in a folder like Android-App; `gh` keeps what a release was created with and names its files.
 * @param {import('node:test').TestContext} t @param {{ apk?: string, sum: string, before?: string }} o
 *   before: the APK an earlier run attached under the same name
 */
function publish(t, { apk, sum, before }) {
  const dir = W.scratch(t, 'android-app-');
  const meta = path.join(dir, 'app/build/outputs/apk/release');
  fs.mkdirSync(meta, { recursive: true });
  fs.writeFileSync(
    path.join(meta, 'output-metadata.json'),
    JSON.stringify({ elements: [{ versionCode: 7, versionName: '2026.12.25.1' }] }),
  );
  fs.mkdirSync(path.join(dir, 'tools'));
  fs.writeFileSync(path.join(dir, 'tools/release-certificate.sha256'), `${'c'.repeat(64)}\n${'d'.repeat(64)} # play\n`);
  const foss = path.join(dir, 'foss');
  fs.mkdirSync(foss);
  if (apk) fs.writeFileSync(path.join(foss, 'BrickInventory-foss-2026.12.25.1.apk'), apk);
  if (before) {
    fs.writeFileSync(path.join(dir, 'files'), 'BrickInventory-foss-2026.12.25.1.apk\n');
    fs.writeFileSync(path.join(dir, 'attached'), before);
  }
  const bin = W.fakeBin(t, {
    gh: `case "$1 $2" in
  "release view") [ -f files ] || exit 1; cat files ;;
  "release download") cat attached ;;
  "release create") for last; do :; done; printf '%s\\n' "$@" > created
    case "$last" in *.apk) basename "$last" > files; cp "$last" attached ;; *) : > files ;; esac ;;
  *) exit 9 ;;
esac`,
  });
  const env = {
    FOSS_DIR: foss,
    FOSS_SUM: sum,
    SOURCE: 'android-v1',
    COMMIT: 'abc',
    AAB_SUM: 'b'.repeat(64),
    TRACK: 'internal',
    GITHUB_RUN_ID: '1',
  };
  const r = W.runScript(t, 'release/publish.sh', { cwd: dir, bin, env });
  const created = path.join(dir, 'created');
  return { ...r, created: fs.existsSync(created) ? fs.readFileSync(created, 'utf8') : '' };
}

test('no key at all: nothing is signed and the run stays green', t => {
  const r = sign(t, {});
  assert.equal(r.status, 0, r.log);
  assert.equal(r.out.sum_apk, undefined);
  assert.match(r.log, /ships through Google Play only/);
});

test('a half stored key stops the run', t => {
  for (const missing of /** @type {(keyof typeof KEY)[]} */ (Object.keys(KEY))) {
    const r = sign(t, { ...KEY, [missing]: '' });
    assert.notEqual(r.status, 0, missing);
    assert.equal(r.out.sum_apk, undefined, missing);
  }
});

test('a release without a free build carries no attachment and says so', t => {
  const r = publish(t, { sum: '' });
  assert.equal(r.status, 0, r.log);
  assert.match(r.created, /This release has no version without Google services/);
  assert.doesNotMatch(r.created, /\.apk/);
  // The file also lists the former key; the notes name the one Play signs with.
  assert.ok(r.created.includes(`SHA-256: \`${'d'.repeat(64)}\``));
  assert.ok(!r.created.includes('c'.repeat(64)));
});

test('a signed free build is attached and named', t => {
  const r = publish(t, { apk: 'signed', sum: sha256('signed') });
  assert.equal(r.status, 0, r.log);
  assert.match(r.created, /BrickInventory-foss-2026\.12\.25\.1\.apk\n$/);
  assert.ok(r.created.includes(sha256('signed')));
});

test('a rerun with another build of the same name stops, with the same one it passes', t => {
  const other = publish(t, { apk: 'signed', sum: sha256('signed'), before: 'signed earlier' });
  assert.notEqual(other.status, 0);
  assert.match(other.log, new RegExp(`has SHA-256 ${sha256('signed earlier')} instead of ${sha256('signed')}`));
  const same = publish(t, { apk: 'signed', sum: sha256('signed'), before: 'signed' });
  assert.equal(same.status, 0, same.log);
  assert.equal(same.created, '', 'the release stays as it is');
});

test('an APK without a checksum or with another one is not published', t => {
  for (const sum of ['', sha256('other')]) {
    const r = publish(t, { apk: 'signed', sum });
    assert.notEqual(r.status, 0, sum);
    assert.equal(r.created, '', sum);
  }
});
