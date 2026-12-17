/**
 * The CI step scripts in .github/scripts run in bash with stand-ins for gh, git and Gradle: the
 * gates of the release (tag, main, security run, handover), the checksum hand-offs, the Gradle
 * retry, the web path filter and the image list from compose.yaml.
 *
 * Counter-checks (measured 01.12.2026, each alone, then reverted):
 *   A  security-green.sh: `!= success` → `= missing` → red “a red run blocks”
 *   B  repo-protected.sh: `pull_request` dropped from the loop of main rules → red “without
 *      mandatory PRs nothing is signed”
 *   C  env-protected.sh: the can_admins_bypass check removed → red “administrators must not bypass”
 *   D  tag-gate.sh: the `$COMMIT != $RUN_COMMIT` comparison removed → red “a tag on another commit”
 *   E  tag-gate.sh: `identical|behind)` → `identical|behind|ahead)` → red “only a commit on main”
 *   F  handover-sums.sh: `"$#" -ne 1` → `"$#" -lt 1` → red “two handovers do not count”
 *   G  sums.sh: `sha256sum -c -` → `cat > /dev/null` → red “a changed byte passes” (the 64-hex
 *      check alone stays green: sha256sum rejects a malformed line too; it only names the cause)
 *   H  android-attestation.yml: `sha256sum -c -` → `cat > /dev/null` → red “a changed byte is attested”
 *   I  gradle-retry.sh: `run "$@" --refresh-dependencies` → `run "$@"` → red “a missing Gradle plugin is retried once, asking the repositories again”
 *   J  web-changes.sh: `shared/|` removed from PATTERN → red “a change under shared/ runs the suite”
 *   K  compose-images.sh: `@sha256` → `@sha512` in the sed pattern → red “the pinned images are read”;
 *      (06.12.2026) the line reading Dockerfile.postgres deleted → red: the same check (no image found)
 *   L  (17.12.2026, not yet run) sign-route.sh: the `secret)` branch back to a warning → red “the app key as a
 *      secret stops the release”; release-keys.sh writing signing.jks from KEYSTORE_BASE64 again → red “without
 *      the upload key nothing is signed” (the file exists); env-protected.sh without the `$WAIT` condition → red
 *      “a wait timer of 30 minutes stands in for a second reviewer”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const W = require('../helpers/workflows');

const C = 'c'.repeat(40);

test('a tag is signed only with a green vulnerability check of its commit', t => {
  const run = conclusion =>
    W.runScript(t, 'release/security-green.sh', {
      env: { COMMIT: C },
      bin: W.ghAnswering(t, { 'workflows/security.yml/runs': '17', 'actions/runs/17/jobs': conclusion }),
    }).status;
  assert.equal(run('success'), 0, 'a green run releases');
  assert.notEqual(run('failure'), 0, 'a red run blocks');
  assert.notEqual(run('missing'), 0, 'without the job it blocks');
});

test('a tag is signed only while main requires pull requests, checks and no force push', t => {
  const tagRules = JSON.stringify({
    target: 'tag',
    conditions: { ref_name: { include: ['~ALL'] } },
    rules: ['creation', 'update', 'deletion'].map(type => ({ type })),
  });
  const run = kinds =>
    W.runScript(t, 'release/repo-protected.sh', {
      env: { TAG: 'android-v1' },
      bin: W.ghAnswering(t, {
        'rules/branches/main': kinds,
        'rulesets?targets=tag': JSON.stringify([{ id: 2, target: 'tag', enforcement: 'active' }]),
        'rulesets/2?': tagRules,
      }),
    }).status;
  assert.equal(run('non_fast_forward,pull_request,required_status_checks'), 0);
  assert.notEqual(run('non_fast_forward,required_status_checks'), 0, 'without mandatory PRs nothing is signed');
  assert.notEqual(run('pull_request,non_fast_forward'), 0, 'without mandatory checks nothing is signed');
});

test('the environment needs a reviewer, no admin bypass and only the branch main', t => {
  const run = (bypass, policies = 'branch:main', selfReview = true, reviewers = [{}], extra = []) =>
    W.runScript(t, 'release/env-protected.sh', {
      env: { ENVIRONMENT: 'release' },
      bin: W.ghAnswering(t, {
        'environments/release/deployment-branch-policies': policies,
        'environments/release': JSON.stringify({
          can_admins_bypass: bypass,
          deployment_branch_policy: { custom_branch_policies: true },
          protection_rules: [{ type: 'required_reviewers', prevent_self_review: selfReview, reviewers }, ...extra],
        }),
      }),
    });
  assert.equal(run(false).status, 0);
  assert.notEqual(run(true).status, 0, 'administrators must not bypass the approval');
  assert.notEqual(run(false, 'branch:main', true, []).status, 0, 'without a reviewer nothing is signed');
  assert.notEqual(run(false, 'tag:android-v*').status, 0, 'a tag with its own workflow would reach the keys');
  assert.notEqual(run(false, 'branch:main,tag:android-v*').status, 0, 'only the main branch');
  // The owner publishes alone: self-review only warns, the required approval stays.
  const own = run(false, 'branch:main', false);
  assert.equal(own.status, 0, 'self-review is allowed');
  assert.match(own.stdout, /::warning title=Selbstfreigabe::/);
  const waiting = run(false, 'branch:main', false, [{}], [{ type: 'wait_timer', wait_timer: 60 }]);
  assert.equal(waiting.status, 0, waiting.log);
  assert.doesNotMatch(waiting.stdout, /Selbstfreigabe/, 'a wait timer of 30 minutes stands in for a second reviewer');
  const short = run(false, 'branch:main', false, [{}], [{ type: 'wait_timer', wait_timer: 5 }]);
  assert.match(short.stdout, /::warning title=Selbstfreigabe::/, 'five minutes are no time to notice');
});

// The server trusts the app signature via key attestation: the app key never lies in GitHub.
test('a real release signs the APK offline and the bundle only with the upload key', t => {
  const route = env =>
    W.runScript(t, 'release/sign-route.sh', {
      env: { REAL: 'true', TAG: 'android-v1', APK_EXPECTED: 'a', AAB_EXPECTED: 'b', ROUTE: '', BUNDLE_KEY: '', ...env },
      bin: W.ghAnswering(t, { 'releases?per_page=100': 'signiert-android-v1', 'release download': '' }),
    });
  const plain = route({});
  assert.equal(plain.status, 0, plain.log);
  assert.deepEqual(plain.out, { route: 'offline', bundle_key: 'upload' }, 'without a variable the route is offline');
  const secret = route({ ROUTE: 'secret' });
  assert.notEqual(secret.status, 0, 'the app key as a secret stops the release');
  assert.match(secret.stdout, /KEYSTORE_BASE64/);
  assert.deepEqual(secret.out, {});
  assert.notEqual(route({ BUNDLE_KEY: 'app' }).status, 0, 'a bundle with the app key stops the release');
  assert.notEqual(route({ ROUTE: 'cloud' }).status, 0, 'an unknown route');

  const keys = env => W.runScript(t, 'release/release-keys.sh', { env });
  const appKeyOnly = {
    KEYSTORE_BASE64: Buffer.from('app-key').toString('base64'),
    KS_PASS: 'p',
    KEY_ALIAS: 'a',
    KEY_PASS: 'p',
  };
  const missing = keys(appKeyOnly);
  assert.notEqual(missing.status, 0, 'without the upload key nothing is signed');
  assert.match(missing.stdout, /Upload-Schlüssel fehlt/);
  assert.equal(fs.existsSync(path.join(missing.dir, 'keys', 'signing.jks')), false, 'the app key is never written');
  const upload = keys({
    ...appKeyOnly,
    UPLOAD_BASE64: Buffer.from('upload-key').toString('base64'),
    UPLOAD_KS_PASS: 'p',
    UPLOAD_ALIAS: 'u',
    UPLOAD_PASS: 'p',
  });
  assert.equal(upload.status, 0, upload.log);
  assert.equal(fs.readFileSync(path.join(upload.dir, 'keys', 'upload.jks'), 'utf8'), 'upload-key');
  assert.equal(fs.existsSync(path.join(upload.dir, 'keys', 'signing.jks')), false, 'the app key is never written');
});

test('only a real tag on the built commit, lying on main, is signed', t => {
  const gate = (name, target, { compare = 'behind', env = {} } = {}) =>
    W.runScript(t, 'release/tag-gate.sh', {
      env: { INPUT: '', FROM_RUN: name, RUN_COMMIT: C, RUN_ID: '99', ...env },
      bin: W.ghAnswering(t, { [`git/ref/tags/${name}`]: `commit ${target}`, [`compare/main...${target}`]: compare }),
    });
  const good = gate('android-v2026.11.12', C);
  assert.equal(good.status, 0, good.log);
  assert.deepEqual(good.out, { tag: 'android-v2026.11.12', commit: C, run: '99' });
  assert.equal(gate('android-v2026.11.12', C, { compare: 'identical' }).status, 0);
  assert.notEqual(gate('android-v2026.11.12', 'd'.repeat(40)).status, 0, 'a tag on another commit does not count');
  assert.notEqual(gate('android-v2026.11.12', C, { compare: 'ahead' }).status, 0, 'only a commit on main');
  assert.notEqual(gate('android-v2026.11.12', C, { compare: 'diverged' }).status, 0, 'only a commit on main');
  assert.notEqual(gate('android-v1;x', C).status, 0, 'a name with special characters does not count');
  const branchOnly = W.runScript(t, 'release/tag-gate.sh', {
    env: { INPUT: '', FROM_RUN: 'android-v9', RUN_COMMIT: C, RUN_ID: '99' },
    bin: W.ghAnswering(t, {}),
  });
  assert.notEqual(branchOnly.status, 0, 'without a tag (only a branch of that name) nothing counts');
});

test('the checksums come only from the one green handover of the build run', t => {
  const a = 'a'.repeat(64),
    b = 'b'.repeat(64);
  const read = (jobs, note, env = {}, extra = {}) =>
    W.runScript(t, 'release/handover-sums.sh', {
      env: { RUN: '99', TAG: 'android-v1', ...env },
      bin: W.ghAnswering(t, {
        'actions/runs/99/jobs': jobs,
        'check-runs/55/annotations': note,
        releases: 'signiert-android-v1\n',
        ...extra,
      }),
    });
  const ok = read('55', `apk=${a} aab=${b}`);
  assert.equal(ok.status, 0, ok.log);
  assert.deepEqual(ok.out, { sha256_apk: a, sha256_aab: b });
  assert.notEqual(read('55 56', `apk=${a} aab=${b}`).status, 0, 'two handovers do not count');
  assert.notEqual(read('55', '').status, 0, 'without an annotation nothing counts');
  assert.notEqual(read('55', `apk=${a} aab=${b}; rm`).status, 0, 'a mangled annotation does not count');
  // Offline signing: the approval is only asked once the owner's signed files are there.
  const offline = read('55', `apk=${a} aab=${b}`, { SIGNING_ROUTE: 'offline' }, { releases: 'android-v0\n' });
  assert.notEqual(offline.status, 0, 'offline without signed files goes on');
  assert.match(offline.summary, /signiert-android-v1/);
  const unset = read('55', `apk=${a} aab=${b}`, {}, { releases: 'android-v0\n' });
  assert.notEqual(unset.status, 0, 'without a variable the route is offline too');
  assert.equal(
    read('55', `apk=${a} aab=${b}`, { SIGNING_ROUTE: 'offline' }, { releases: 'signiert-android-v1-2\n' }).status,
    0,
  );
  // The job the query names is the handover job of android.yml.
  assert.equal(W.job('android.yml', 'handover').name, 'Übergabe an das Signieren');
});

/** Three files and their checksums in a scratch folder. */
function signedFiles(t) {
  const dir = W.scratch(t, 'signed-');
  const content = {
    'apk/release/BrickInventory.apk': 'apk',
    'version-signiert.json': '{}',
    'bundle/release/app-release.aab': 'aab',
  };
  for (const [f, s] of Object.entries(content)) {
    fs.mkdirSync(path.join(dir, 'signiert', path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'signiert', f), s);
  }
  const sum = s => crypto.createHash('sha256').update(s).digest('hex');
  return { dir, sums: { APK_EXPECTED: sum('apk'), DESCRIPTION_EXPECTED: sum('{}'), AAB_EXPECTED: sum('aab') } };
}

test('a job goes on only with the bytes the previous job measured', t => {
  const { dir, sums } = signedFiles(t);
  const apk = path.join(dir, 'signiert', 'apk/release/BrickInventory.apk');
  const run = (...args) => W.runScript(t, 'release/sums.sh', { args }).status;
  assert.equal(run(sums.APK_EXPECTED, apk), 0);
  assert.notEqual(run('', apk), 0, 'an empty checksum passes');
  assert.notEqual(run('x'.repeat(64), apk), 0, 'a malformed checksum passes');
  fs.writeFileSync(apk, 'apk ');
  assert.notEqual(run(sums.APK_EXPECTED, apk), 0, 'a changed byte passes');

  // The attestation workflow runs no script of the repository; its check is inline.
  const step = W.step(W.job('android-attestation.yml', 'attest'), 'checksums');
  const attest = () =>
    spawnSync('bash', ['-e', '-c', step.run], { encoding: 'utf8', env: { ...process.env, RUNNER_TEMP: dir, ...sums } });
  fs.writeFileSync(apk, 'apk');
  assert.equal(attest().status, 0, attest().stderr);
  fs.writeFileSync(path.join(dir, 'signiert', 'version-signiert.json'), '{ }');
  assert.notEqual(attest().status, 0, 'a changed byte is attested');
});

// Gradle keeps a missing plugin artifact for 24 h in the shared cache: a plain retry hit the same
// cached miss three times on 26.11.2026.
test('a missing Gradle plugin is retried once, asking the repositories again', t => {
  for (const [file, job, name] of [
    ['android.yml', 'build', 'unit-tests'],
    ['android.yml', 'device-tests', 'device-tests'],
  ])
    assert.deepEqual(W.scriptsOf(W.step(W.job(file, job), name)), ['android/gradle-retry.sh'], name);
  const run = cause => {
    const cwd = W.scratch(t, 'gradle-');
    fs.writeFileSync(
      path.join(cwd, 'gradlew'),
      `#!/bin/bash\necho "$*" >> calls\ncase "$*" in *--refresh-dependencies*) exit 0 ;; esac\necho "${cause}"; exit 1\n`,
      { mode: 0o755 },
    );
    const r = W.runScript(t, 'android/gradle-retry.sh', { cwd, args: [path.join(cwd, 'log'), 'testDebugUnitTest'] });
    return { status: r.status, calls: fs.readFileSync(path.join(cwd, 'calls'), 'utf8').trim().split('\n') };
  };
  const missing = run("could not resolve plugin artifact 'org.jetbrains.kotlin.jvm'");
  assert.equal(missing.calls.length, 2, 'a missing plugin is retried once');
  assert.match(missing.calls[1], /--refresh-dependencies/, 'the retry asks the repositories again');
  assert.equal(missing.status, 0, 'the retry decides');
  const broken = run('e: Unresolved reference');
  assert.equal(broken.calls.length, 1, 'a real error is not retried');
  assert.notEqual(broken.status, 0, 'a real error stays red');
});

// “test” is required on main: without a pull_request paths filter the job `changes` decides, and a
// skipped required job counts as passed.
test('the web suite runs for web changes and is skipped for Android-only pull requests', t => {
  const android = ['Android', 'App'].join('-');
  const decide = (files, base = 'b'.repeat(40)) => {
    const bin = W.fakeBin(t, { git: `printf '%s\\n' ${files.map(f => `'${f}'`).join(' ')}` });
    const r = W.runScript(t, 'web-changes.sh', { bin, env: { BASE_SHA: base, HEAD_SHA: 'h'.repeat(40) } });
    assert.equal(r.status, 0, r.log);
    return r.out.web;
  };
  assert.equal(decide(['Web-App/server.ts']), 'true');
  assert.equal(decide(['shared/app-interface.json']), 'true', 'a change under shared/ runs the suite');
  assert.equal(decide(['.github/scripts/release/sign.sh']), 'true', 'a CI change runs the suite');
  assert.equal(decide([`${android}/core-contract/src/main/java/ch/brickinventoryapp/contract/Generated.java`]), 'true');
  assert.equal(decide([`${android}/app/build.gradle.kts`]), 'false', 'only Android files skip the suite');
  assert.equal(decide([`${android}/app/build.gradle.kts`], ''), 'true', 'without a pull request the suite runs');
});

test('the pinned images of compose.yaml and Dockerfile.postgres are read for the Trivy matrix', t => {
  const cwd = W.scratch(t, 'compose-');
  fs.mkdirSync(path.join(cwd, 'Web-App'));
  for (const f of ['compose.yaml', 'Dockerfile.postgres'])
    fs.copyFileSync(path.join(W.ROOT, 'Web-App', f), path.join(cwd, 'Web-App', f));
  const r = W.runScript(t, 'compose-images.sh', { cwd });
  assert.equal(r.status, 0, r.log);
  const images = JSON.parse(r.out.images ?? '[]');
  // Caddy and PostgreSQL are built here; the stock postgres base stays a foreign image.
  assert.deepEqual(
    images.map(i => i.split(':')[0]),
    ['postgres'],
    'the pinned images are read',
  );
  assert.ok(
    images.every(i => /@sha256:[0-9a-f]{64}$/.test(i)),
    images.join(', '),
  );
});
