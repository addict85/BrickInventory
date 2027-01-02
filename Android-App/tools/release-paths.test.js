/**
 * The app's release paths: the scripts of .github/scripts/release run in bash against simulated
 * stores (the release record, Google Play, the tag rulesets, bypass actors) and, for the signing,
 * against the real keytool and jarsigner. What the workflows declare (fixed runner images, which job
 * holds which secret, proposals as pull requests) is checked by .github/scripts/release-guard.js.
 * Runs in android.yml, job contract.
 *
 * Counter-checks (each alone, then reverted):
 *   A  (26.12.2026) publish.sh: `--latest=false` removed → red “the badge stays with the web app”
 *   B  (17.12.2026) publish.sh: the attachment check after creating removed → red “a release carrying an APK stops”
 *      (planned, verify in test phase; now “… another APK than the free build stops”)
 *   J  (planned, verify in test phase) publish.sh: the `sha256sum -c` of FOSS_SUM removed → red “a free build
 *      with other bytes than signed stops”
 *   K  (planned, verify in test phase) publish.sh: `"$FOSS"` dropped from `gh release create` → red “the release
 *      of a tag … carries the free build”
 *   L  (2.1.2027) publish.sh: the comparison of KEPT with FOSS_SUM removed → red “a release keeping an older APK …”
 *   C  (17.12.2026) play-upload.sh: `-le "$HIGHEST"` → `-lt "$HIGHEST"` → red “an equal versionCode on another track”
 *   D  (17.12.2026) play-upload.sh: the branch for a code already on the track removed → red “a rerun delivers nothing again”
 *   E  (17.12.2026) play-key.sh: the check for an empty secret removed → red “without the service account the release stops”
 *   F  (17.12.2026) sign.sh: the comparison with UPLOAD_EXPECTED removed → red “a bundle with another upload certificate stops”
 *   G  (01.12.2026) repo-protected.sh: `deletion` dropped from the required tag rules → red “without deletion protection”
 *   H  (01.12.2026) repo-protected.sh: the `exclude` loop removed → red “an excluded tag counts as protected”
 *   I  (01.12.2026) rulesets-no-bypass.sh: FOREIGN for branch rulesets fixed to 0 → red “a bypass right on main”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const W = require('../../Web-App/test/helpers/workflows');

const C = 'c'.repeat(40);
const write = (dir, rel, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), content);
};
const readBack = (dir, rel) => (fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel), 'utf8') : '');
const meta = code => JSON.stringify({ elements: [{ versionCode: code, versionName: '1.6' }] });

/** A `gh` stand-in with releases as folders (remote/<tag>/<attachment>); like GitHub, a new one takes LATEST unless told not to. */
function releaseStore(t) {
  const dir = W.scratch(t, 'release-');
  const bin = W.fakeBin(t, {
    gh: `D="$GH_STAND_IN"; echo "$*" >> "$D/gh.log"
case "$1 $2" in
  "release view")
    [ -d "$D/remote/$3" ] || exit 1
    case "$*" in *--json*) ls -A "$D/remote/$3" | paste -sd, - ;; esac ;;
  "release create")
    E=$3; shift 3; mkdir -p "$D/remote/$E"
    while [ $# -gt 0 ]; do case $1 in --title) shift 2 ;; --notes) printf '%s' "$2" > "$D/notes"; shift 2 ;; --*) echo "$1" >> "$D/flags"; shift ;; *) cp "$1" "$D/remote/$E/"; shift ;; esac; done
    if ! grep -qx -- --latest=false "$D/flags"; then echo "$E" > "$D/LATEST"; fi ;;
  "release download") [ "$4 $6 $7" = "--pattern --output -" ] && cat "$D/remote/$3/$5" ;;
  *) echo "unknown: $*" >&2; exit 9 ;;
esac`,
  });
  write(dir, 'work/tools/release-certificate.sha256', `${'f'.repeat(64)} # play\n`);
  write(dir, 'work/app/build/outputs/apk/release/output-metadata.json', meta(6));
  write(dir, 'foss/BrickInventory-foss-1.6.apk', 'free apk');
  const fossSum = crypto.createHash('sha256').update('free apk').digest('hex');
  fs.writeFileSync(path.join(dir, 'LATEST'), 'v1.0.0\n');
  const run = (env = {}) =>
    W.runScript(t, 'release/publish.sh', {
      cwd: path.join(dir, 'work'),
      bin,
      env: {
        GH_STAND_IN: dir,
        GITHUB_RUN_ID: '7',
        SOURCE: 'android-v2',
        COMMIT: C,
        TRACK: 'internal',
        AAB_SUM: 'a'.repeat(64),
        FOSS_DIR: path.join(dir, 'foss'),
        FOSS_SUM: fossSum,
        ...env,
      },
    });
  return { dir, run, fossSum, read: rel => readBack(dir, rel) };
}

// Google Play gets the bundle; the release of a tag records it and carries exactly one thing to install: the
// free build (distribution foss), signed with its own key.
test('the release of a tag records the version, carries the free build and leaves Latest to the web app', t => {
  const fresh = releaseStore(t);
  const r = fresh.run();
  assert.equal(r.status, 0, r.log);
  assert.deepEqual(fs.readdirSync(path.join(fresh.dir, 'remote', 'android-v2')), ['BrickInventory-foss-1.6.apk']);
  assert.equal(fresh.read('LATEST').trim(), 'v1.0.0', 'the badge stays with the web app');
  const notes = fresh.read('notes');
  assert.match(notes, /play\.google\.com\/store\/apps\/details\?id=ch\.brickinventoryapp/);
  assert.ok(notes.includes('f'.repeat(64)), 'the app signing certificate is named');
  assert.ok(notes.includes('a'.repeat(64)), 'the bundle checksum is named');
  assert.ok(notes.includes(fresh.fossSum), 'the checksum of the free build is named');
  assert.match(notes, /android-foss-attestation\.yml/);

  const again = releaseStore(t);
  write(again.dir, 'remote/android-v2/BrickInventory-foss-1.6.apk', 'free apk');
  const rerun = again.run();
  assert.equal(rerun.status, 0, `a rerun on an existing record ${rerun.log}`);
  assert.doesNotMatch(again.read('gh.log'), /release create/);

  const broken = releaseStore(t);
  write(broken.dir, 'work/app/build/outputs/apk/release/output-metadata.json', meta('x'));
  assert.notEqual(broken.run().status, 0, 'a versionCode that is no number');
  assert.doesNotMatch(broken.read('gh.log'), /release create/);
});

test('a release keeping an older APK of the same name stops', t => {
  const older = releaseStore(t);
  write(older.dir, 'remote/android-v2/BrickInventory-foss-1.6.apk', 'an earlier build');
  const r = older.run();
  assert.notEqual(r.status, 0, r.log);
  assert.match(r.log, /has SHA-256 [0-9a-f]{64} instead of/);
});

test('a release carrying another APK than the free build stops', t => {
  const carrying = releaseStore(t);
  write(carrying.dir, 'remote/android-v2/BrickInventory.apk', 'apk');
  const stopped = carrying.run();
  assert.notEqual(stopped.status, 0, 'a release carrying an APK stops');
  assert.match(stopped.stdout, /BrickInventory\.apk/);
});

test('a free build with other bytes than signed stops', t => {
  const swapped = releaseStore(t);
  const r = swapped.run({ FOSS_SUM: 'b'.repeat(64) });
  assert.notEqual(r.status, 0);
  assert.doesNotMatch(swapped.read('gh.log'), /release create/);

  const two = releaseStore(t);
  write(two.dir, 'foss/BrickInventory-foss-1.7.apk', 'other');
  assert.notEqual(two.run().status, 0, 'two free builds');
  assert.doesNotMatch(two.read('gh.log'), /release create/);
});

/**
 * Google Play as a `curl` stand-in: answers by method and address, tracks.json holds the tracks of the
 * edit, upload.json the answer to the bundle upload. Every call lands in curl.log.
 */
function playStore(t, { tracks, uploaded = '201', code = 201 }) {
  const dir = W.scratch(t, 'play-');
  const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/p';
  const bin = W.fakeBin(t, {
    curl: `D="$PLAY_STAND_IN"; M=GET; U=
for a in "$@"; do case $a in https://*) U=$a ;; esac; done
while [ $# -gt 0 ]; do case $1 in -X) M=$2; shift 2 ;; *) shift ;; esac; done
echo "$M $U" >> "$D/curl.log"
case "$M $U" in
  "GET https://oauth2.example/token") echo '{"access_token":"tok"}' ;;
  "POST ${API}/edits") echo '{"id":"e1"}' ;;
  "GET ${API}/edits/e1/tracks") cat "$D/tracks.json" ;;
  "POST https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/p/edits/e1/bundles?uploadType=media") cat "$D/upload.json" ;;
  "PUT ${API}/edits/e1/tracks/"*) cat > "$D/put.json"; echo '{}' ;;
  "POST ${API}/edits/e1:commit") echo '{"id":"e1"}' ;;
  "DELETE ${API}/edits/e1") ;;
  *) echo "unknown: $M $U" >&2; exit 22 ;;
esac`,
  });
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify({ tracks }));
  fs.writeFileSync(path.join(dir, 'upload.json'), JSON.stringify({ versionCode: uploaded }));
  write(dir, 'signed/app-release.aab', 'aab');
  write(dir, 'signed/output-metadata.json', meta(code));
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const account = JSON.stringify({
    client_email: 'ci@example.iam.gserviceaccount.com',
    token_uri: 'https://oauth2.example/token',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  });
  const temp = path.join(dir, 'temp');
  fs.mkdirSync(temp);
  const key = (value = account) => W.runScript(t, 'release/play-key.sh', { env: { RUNNER_TEMP: temp, ACCOUNT: value } });
  const upload = (track = 'internal') =>
    W.runScript(t, 'release/play-upload.sh', {
      bin,
      env: {
        RUNNER_TEMP: temp,
        PLAY_STAND_IN: dir,
        PACKAGE: 'p',
        TRACK: track,
        STATUS: 'completed',
        BUNDLE: path.join(dir, 'signed/app-release.aab'),
        META: path.join(dir, 'signed/output-metadata.json'),
      },
    });
  return { dir, temp, key, upload, calls: () => readBack(dir, 'curl.log') };
}

const track = (name, ...codes) => ({ track: name, releases: codes.length ? [{ versionCodes: codes.map(String), status: 'completed' }] : [] });

test('without the service account the release stops', t => {
  const play = playStore(t, { tracks: [] });
  const missing = play.key('');
  assert.notEqual(missing.status, 0, 'without the service account the release stops');
  assert.match(missing.stdout, /PLAY_SERVICE_ACCOUNT_JSON is missing/);
  assert.equal(fs.existsSync(path.join(play.temp, 'play')), false);
  const garbage = play.key('{"type":"authorized_user"}');
  assert.notEqual(garbage.status, 0, 'a JSON that is no service account key');
  assert.equal(fs.existsSync(path.join(play.temp, 'play')), false, 'nothing of it stays on the runner');
  const good = play.key();
  assert.equal(good.status, 0, good.log);
  assert.equal(fs.statSync(path.join(play.temp, 'play', 'key.pem')).mode & 0o077, 0, 'the key is readable for others');
});

test('Google Play gets the bundle only with a versionCode above every track', t => {
  const fresh = playStore(t, { tracks: [track('internal', 200), track('production', 199)] });
  fresh.key();
  const r = fresh.upload();
  assert.equal(r.status, 0, r.log);
  assert.match(fresh.calls(), /bundles\?uploadType=media/);
  assert.match(fresh.calls(), /e1:commit/);
  assert.deepEqual(JSON.parse(readBack(fresh.dir, 'put.json')), { track: 'internal', releases: [{ versionCodes: ['201'], status: 'completed' }] });
  assert.equal(fs.existsSync(path.join(fresh.temp, 'play', 'key.pem')), false, 'the key outlives the delivery');

  const older = playStore(t, { tracks: [track('internal'), track('production', 205)] });
  older.key();
  assert.notEqual(older.upload().status, 0, 'an older versionCode is delivered');
  assert.doesNotMatch(older.calls(), /uploadType|commit/);
  assert.match(older.calls(), /DELETE/, 'the edit is dropped');

  const equal = playStore(t, { tracks: [track('internal'), track('production', 201)] });
  equal.key();
  assert.notEqual(equal.upload().status, 0, 'an equal versionCode on another track');

  const rerun = playStore(t, { tracks: [track('internal', 201)] });
  rerun.key();
  const again = rerun.upload();
  assert.equal(again.status, 0, `a rerun delivers nothing again ${again.log}`);
  assert.doesNotMatch(rerun.calls(), /uploadType|commit/, 'a rerun delivers nothing again');

  const unknown = playStore(t, { tracks: [track('internal', 200)] });
  unknown.key();
  const u = unknown.upload('beta');
  assert.notEqual(u.status, 0, 'an unknown track');
  assert.match(u.stdout, /Available: internal/);

  const other = playStore(t, { tracks: [track('internal', 200)], uploaded: '999' });
  other.key();
  assert.notEqual(other.upload().status, 0, 'Play reads another versionCode from the bundle');
  assert.doesNotMatch(other.calls(), /commit/);
});

// Real keytool and jarsigner: the format sign.sh reads is the one the JDK prints.
test('the bundle is signed with the upload key only', t => {
  if (spawnSync('keytool', ['-help']).error) return t.skip('keytool is not installed');
  const temp = W.scratch(t, 'sign-');
  const make = rel => {
    fs.mkdirSync(path.join(temp, path.dirname(rel)), { recursive: true });
    const zip = spawnSync('python3', ['-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1], "w").writestr("base/manifest/AndroidManifest.xml", "x")', path.join(temp, rel)]);
    assert.equal(zip.status, 0, String(zip.stderr));
  };
  const sign = env => {
    fs.rmSync(path.join(temp, 'output'), { recursive: true, force: true });
    const keys = W.runScript(t, 'release/release-keys.sh', { env: { RUNNER_TEMP: temp, ...env } });
    assert.equal(keys.status, 0, keys.log);
    return W.runScript(t, 'release/sign.sh', { env: { RUNNER_TEMP: temp, REAL: 'false', UPLOAD_EXPECTED: '', ...env } });
  };
  make('input/bundle/release/app-release.aab');
  write(temp, 'input/apk/release/output-metadata.json', meta(201));

  const probe = sign({});
  assert.equal(probe.status, 0, probe.log);
  const out = path.join(temp, 'output/bundle/release/app-release.aab');
  assert.equal(probe.out.sum_bundle, crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex'));
  assert.match(spawnSync('jarsigner', ['-verify', out], { encoding: 'utf8' }).stdout, /jar verified/);
  assert.equal(fs.existsSync(path.join(temp, 'keys')), false, 'the key outlives the signing');
  assert.equal(readBack(temp, 'output/apk/release/output-metadata.json'), meta(201));

  const store = path.join(temp, 'upload.jks');
  const made = spawnSync('keytool', ['-genkeypair', '-keystore', store, '-storepass', 'secret', '-keypass', 'secret',
    '-alias', 'upload', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '1', '-dname', 'CN=Upload']);
  assert.equal(made.status, 0, String(made.stderr));
  const upload = { REAL: 'true', UPLOAD_BASE64: fs.readFileSync(store).toString('base64'), UPLOAD_KS_PASS: 'secret', UPLOAD_ALIAS: 'upload', UPLOAD_PASS: 'secret' };
  const real = sign(upload);
  assert.equal(real.status, 0, real.log);
  const cert = /upload certificate ([0-9a-f]{64})/.exec(real.stdout)?.[1] ?? '';
  const colons = cert.toUpperCase().match(/../g)?.join(':') ?? '';
  assert.equal(sign({ ...upload, UPLOAD_EXPECTED: colons }).status, 0, 'the stored value with colons like keytool');
  const swapped = sign({ ...upload, UPLOAD_EXPECTED: 'e'.repeat(64) });
  assert.notEqual(swapped.status, 0, 'a bundle with another upload certificate stops');
  assert.match(swapped.stdout, /ANDROID_UPLOAD_ZERT_SHA256/);
});

/** A `gh api` stand-in: the answer for a path lies in <path with _ for /?&=>.json; --jq like gh. */
function apiStore(t) {
  const dir = W.scratch(t, 'api-');
  const bin = W.fakeBin(t, {
    gh: `shift; P=$1; shift; JQ=
while [ $# -gt 0 ]; do case $1 in --jq) JQ=$2; shift 2 ;; *) shift ;; esac; done
F="$GH_STAND_IN/$(printf '%s' "$P" | tr '/?&=' '____').json"
[ -f "$F" ] || exit 1
if [ -n "$JQ" ]; then jq -r "$JQ" "$F"; else cat "$F"; fi`,
  });
  const answer = (route, value) => fs.writeFileSync(path.join(dir, route.replace(/[/?&=]/g, '_') + '.json'), JSON.stringify(value));
  const run = (rel, env = {}) => W.runScript(t, rel, { bin, env: { GH_STAND_IN: dir, ...env } });
  return { dir, answer, run };
}

// Only an admin sets a tag, and none is moved or deleted: the tag ruleset ensures that.
test('signing only if an active tag ruleset protects the tag', t => {
  const ruleset = (id, include, rules, { active = true, exclude = [] } = {}) => ({
    id,
    target: 'tag',
    enforcement: active ? 'active' : 'evaluate',
    conditions: { ref_name: { include, exclude } },
    rules: rules.map(type => ({ type })),
  });
  const all = ['creation', 'update', 'deletion'];
  const run = (sets, tag = 'android-v2026.11.16') => {
    const api = apiStore(t);
    api.answer('repos/o/r/rules/branches/main', ['pull_request', 'required_status_checks', 'non_fast_forward'].map(type => ({ type })));
    if (sets) {
      const short = sets.map(({ id, target, enforcement }) => ({ id, target, enforcement }));
      api.answer('repos/o/r/rulesets?targets=tag&includes_parents=true&per_page=100', [{ id: 99, target: 'branch', enforcement: 'active' }, ...short]);
      for (const s of sets) api.answer(`repos/o/r/rulesets/${s.id}?includes_parents=true`, s);
    }
    return api.run('release/repo-protected.sh', { TAG: tag });
  };
  const good = run([ruleset(1, ['refs/tags/android-v*', 'refs/tags/apk-neuste'], all)]);
  assert.equal(good.status, 0, good.log);
  const split = run([ruleset(1, ['refs/tags/android-v*'], ['creation', 'update']), ruleset(2, ['~ALL'], ['deletion'])]);
  assert.equal(split.status, 0, 'two rulesets together ' + split.log);
  assert.notEqual(run(null).status, 0, 'unreadable rulesets count as missing');
  assert.notEqual(run([]).status, 0, 'without a tag ruleset it is signed');
  const noDeletion = run([ruleset(1, ['refs/tags/android-v*'], ['creation', 'update'])]);
  assert.notEqual(noDeletion.status, 0, 'without deletion protection it is signed');
  assert.match(noDeletion.stdout, /rule deletion/);
  assert.notEqual(run([ruleset(1, ['refs/tags/android-v*'], all, { active: false })]).status, 0, 'a ruleset that only evaluates');
  assert.notEqual(run([ruleset(1, ['refs/tags/apk-neuste'], all)]).status, 0, 'a ruleset for other tags counts');
  assert.notEqual(run([ruleset(1, ['~ALL'], all, { exclude: ['refs/tags/android-v*'] })]).status, 0, 'an excluded tag counts as protected');
});

// No bypass for main, for tags only the admin role (it alone creates tags, step 2).
test('signing only without bypass actors in the rulesets', t => {
  const admin = { actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'always' };
  const app = { actor_type: 'Integration', actor_id: 77, bypass_mode: 'always' };
  const state = (main, tag) => {
    const api = apiStore(t);
    api.answer('repos/o/r/rules/branches/main', [{ type: 'pull_request', ruleset_id: 1 }]);
    api.answer('repos/o/r/rulesets?targets=tag&includes_parents=true&per_page=100', [{ id: 2, target: 'tag', enforcement: 'active' }]);
    api.answer('repos/o/r/rulesets/1?includes_parents=true', { name: 'main', target: 'branch', ...main });
    api.answer('repos/o/r/rulesets/2?includes_parents=true', { name: 'Tags', target: 'tag', ...tag });
    return api.run('release/rulesets-no-bypass.sh', { DEFAULT_TOKEN: 'x' });
  };
  const good = state({ bypass_actors: [] }, { bypass_actors: [admin] });
  assert.equal(good.status, 0, 'admin role on the tags ' + good.log);
  assert.notEqual(state({ bypass_actors: [admin] }, { bypass_actors: [] }).status, 0, 'a bypass right on main');
  const blind = state({}, { bypass_actors: [] });
  assert.notEqual(blind.status, 0, 'an unreadable bypass list counts as empty');
  assert.match(blind.stdout, /REGELN_LESETOKEN/);
  assert.notEqual(state({ bypass_actors: [] }, { bypass_actors: [app] }).status, 0, 'an app in the bypass list of the tags');
});
