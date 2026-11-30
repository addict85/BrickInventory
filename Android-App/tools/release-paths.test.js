/**
 * The app's release paths (.github/workflows/android*.yml): signing and publishing happen
 * only from main, in separate jobs without project code; checksums and screenshots come as
 * pull requests; the version release carries all attachments. The steps run in bash against
 * a simulated store. Runs in the Android run (android.yml, job contract).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');

const WF = path.join(ROOT, '.github', 'workflows');
const withoutComments = t =>
  t
    .split('\n')
    .filter(z => !z.trimStart().startsWith('#'))
    .join('\n');
const read = file => fs.readFileSync(path.join(WF, file), 'utf8');
/** A job without comment lines, from its header line to the next job. */
const jobIn = (file, name) => {
  const part = withoutComments(read(file)).split(new RegExp(`\\n  ${name}:\\n`))[1];
  assert.ok(part, `job ${name} is missing in ${file}`);
  return '\n' + part.split(/\n {2}[\w-]+:\n/)[0] + '\n';
};
/** A step (name up to the next step) of a job. */
const stepIn = (job, name) => {
  const i = job.indexOf(`- name: ${name}\n`);
  assert.ok(i >= 0, `step “${name}” not found`);
  const rest = job.slice(i + 1);
  const end = rest.search(/\n {6}- (name|uses): /);
  return end < 0 ? rest : rest.slice(0, end);
};

// A signed APK in the newest release is an update for every installed app. Signing
// happens only from android-release.yml in the version of main; the tag supplies data.
// Counter-checks (each individually): in android-release.yml a `push:` trigger → red “signing
// only from main”; “Etikett liegt auf main” checks `ahead` instead of `behind` → red “only a
// commit on main is signed”; `environment:` of the job sign fixed to `release` → red “keys only
// in the real run”; `KEY_PASS: ${{ secrets.KEY_PASSWORT }}` into the step “Signieren” → red
// “secrets outside …”; in android.yml `real: true` → red “the build run signs only as a probe”;
// in android-release.yml `ACCOUNT: ${{ secrets… }}` back into “In Google Play einliefern” → red
// “secrets outside …”.
test('signing and publishing only from main, and Gradle never sees the key', () => {
  const android = read('android.yml');
  assert.match(
    android,
    /\n {2}push:\n {4}branches: \['\*\*'\]\n(?: {4}#.*\n)* {4}tags: \['android-v\*'\]\n/,
    'tags trigger the build run',
  );
  const probe = jobIn('android.yml', 'signing');
  assert.match(probe, /uses: \.\/\.github\/workflows\/android-signing\.yml/);
  assert.match(probe, /\n {6}real: false\n/, 'the build run signs only as a probe');
  assert.doesNotMatch(
    withoutComments(android),
    /secrets\.|environment:/,
    'the build run from the tag sees neither secret nor environment',
  );

  const release = withoutComments(read('android-release.yml'));
  const on = release.slice(release.indexOf('\non:\n'), release.indexOf('\npermissions:'));
  assert.doesNotMatch(on, /\n {2}(push|pull_request|pull_request_target):/, 'signing only from main');
  assert.match(on, /workflow_run:(?: # zizmor: [^\n]*)?\n {4}workflows: \[Android-App\]\n {4}types: \[completed\]/);
  const tag = jobIn('android-release.yml', 'tag');
  for (const b of [
    "github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'",
    "github.event.workflow_run.conclusion == 'success'",
    "github.event.workflow_run.event == 'push'",
    'github.event.workflow_run.head_repository.full_name == github.repository',
  ])
    assert.ok(tag.includes(b), `condition missing: ${b}`);
  const onMain = stepIn(tag, 'Etikett liegt auf main');
  assert.match(onMain, /compare\/main\.\.\.\$COMMIT/);
  assert.match(onMain, /identical\|behind\) echo/, 'only a commit on main is signed');
  const signing = jobIn('android-release.yml', 'signing');
  assert.match(signing, /\n {4}needs: tag\n/, 'first check the tag, then sign');
  assert.match(signing, /\n {6}real: true\n/);

  const sig = read('android-signing.yml');
  assert.match(sig, /\non:\n {2}workflow_call:\n/);
  assert.doesNotMatch(
    withoutComments(sig),
    /\n {2}(push|pull_request|workflow_dispatch|workflow_run):/,
    'only as a reusable workflow',
  );
  const apk = jobIn('android-signing.yml', 'sign');
  const describe = jobIn('android-signing.yml', 'describe');
  assert.match(
    apk,
    /\n {4}environment: \$\{\{ inputs\.real && 'release' \|\| '' \}\}\n/,
    'keys only in the real run',
  );
  assert.match(
    describe,
    /\n {4}environment: \$\{\{ inputs\.real && 'release-beschreibung' \|\| '' \}\}\n/,
    'the description key in its own environment',
  );
  const keys = stepIn(apk, 'Release-Schlüssel bereitstellen');
  assert.match(keys, /\n {8}if: inputs\.real(?: && [^\n]+)?\n/, 'secrets only in the real run');
  for (const secret of ['KEYSTORE_BASE64', 'KEYSTORE_PASSWORT', 'KEY_ALIAS', 'KEY_PASSWORT'])
    assert.match(keys, new RegExp(`: \\$\\{\\{ secrets\\.${secret} \\}\\}`), `${secret} is missing`);
  assert.match(
    keys,
    /delete repository secrets of the same name/,
    'the error text says that repository secrets must go',
  );
  const describeKeys = stepIn(describe, 'Beschreibungsschlüssel bereitstellen');
  assert.ok(describeKeys.includes('\n        if: inputs.real\n'));
  for (const secret of ['BESCHREIBUNG_SCHLUESSEL', 'BESCHREIBUNG_PASS'])
    assert.match(describeKeys, new RegExp(`: \\$\\{\\{ secrets\\.${secret} \\}\\}`), `${secret} is missing`);
  assert.match(stepIn(apk, 'Signieren'), /REAL: \$\{\{ inputs\.real \}\}/);
  // Only these steps name secrets; no other step of an Android workflow. The ruleset check
  // reads with its own read-only token, nothing else.
  const rules = stepIn(apk, 'Rulesets ohne Umgehung');
  assert.deepEqual(rules.match(/secrets\.\w+/g), ['secrets.REGELN_LESETOKEN']);
  const others = ['android.yml', 'android-signing.yml', 'android-release.yml', 'android-attestation.yml'].flatMap(
    d =>
      read(d)
        .split(/\n {6}- name: /)
        .filter(t => !/^((Release-Schlüssel|Beschreibungsschlüssel|Play-Schlüssel) bereitstellen|Rulesets ohne Umgehung)\n/.test(t))
        .join('\n')
        .split('\n')
        .filter(z => !z.trimStart().startsWith('#') && /secrets\./.test(z))
        .map(z => `${d}: ${z.trim()}`),
  );
  assert.deepEqual(others, [], 'secrets outside the steps that provide keys');
});

// Counter-checks (each individually): a `- uses: actions/checkout@…` in the job sign → red
// “… runs no project code”; at the release job `needs: [tag, signing]` → red “publishes only the
// checked, signed APK”; `environment: release` at the release job removed → red “… only after
// approval …”; `uses:` of the job attest removed → red “the provenance of the APK is attested”;
// deadline again `30 * 86400` → red “the description is valid for seven days”.
test('signing in separate jobs without project code, checked and published afterwards', () => {
  for (const name of ['sign', 'describe']) {
    const job = jobIn('android-signing.yml', name);
    for (const banned of [/actions\/checkout/, /gradlew/, /tools\/[\w-]+\.py/, /python/, /setup-gradle/])
      assert.doesNotMatch(job, banned, `the signing job ${name} runs no project code (${banned})`);
  }
  const apk = jobIn('android-signing.yml', 'sign');
  assert.match(apk, /name: apk-unsigniert/);
  assert.match(apk, /run-id: \$\{\{ inputs\.run \|\| github\.run_id \}\}/, 'the artifact comes from the build run');
  assert.match(jobIn('android-signing.yml', 'describe'), /name: apk-signiert\n/);
  // The APK key now only signs APK and bundle, the description is valid for seven days.
  assert.doesNotMatch(withoutComments(apk), /openssl pkcs12|-exportcert|version\.sig/, 'no PEM export of the APK key');
  assert.match(stepIn(apk, 'Signieren'), /\$\(\(ISSUED \+ 7 \* 86400\)\)/, 'the description is valid for seven days');
  assert.doesNotMatch(
    withoutComments(jobIn('android-signing.yml', 'describe')),
    /--arg signatur/,
    'the description carries no signature of the APK key',
  );
  assert.doesNotMatch(jobIn('android.yml', 'build'), /secrets\./, 'the build job sees no secret');

  const check = jobIn('android-signing.yml', 'apk-check');
  assert.match(check, /\n {4}needs: describe\n/);
  assert.match(check, /ref: \$\{\{ inputs\.commit \}\}/, 'checked with the tools of the built commit');
  assert.match(
    check,
    /python3 tools\/apk-check\.py\s*\\?\s*\n?\s*app\/build\/outputs\/apk\/release\/BrickInventory\.apk/,
  );
  assert.match(
    check,
    /python3 tools\/apk-alignment\.py\s*\\?\s*\n?\s*app\/build\/outputs\/apk\/release\/BrickInventory\.apk/,
  );
  assert.doesNotMatch(check, /secrets\./);

  const release = jobIn('android-release.yml', 'release');
  assert.match(release, /\n {4}needs: \[tag, signing, attest\]\n/, 'publishes only the checked, signed APK');
  assert.match(release, /name: apk-signiert/);
  assert.match(
    release,
    /\n {4}environment: release\n/,
    'the release with write access runs only after approval in the environment release',
  );
  assert.match(
    release,
    /\n {4}permissions:\n {6}contents: write\n {4}defaults:/,
    'the release job only writes, it does not attest',
  );
  const attest = jobIn('android-release.yml', 'attest');
  assert.match(attest, /\n {4}needs: signing\n/);
  assert.match(
    attest,
    /uses: \.\/\.github\/workflows\/android-attestation\.yml/,
    'the provenance of the APK is attested',
  );
  const issuer = read('android-attestation.yml');
  assert.match(issuer, /uses: actions\/attest-build-provenance@[0-9a-f]{40}/, 'the provenance of the APK is attested');
  assert.match(
    issuer,
    /subject-path: \|\n\s+\$\{\{ runner\.temp \}\}\/signiert\/apk\/release\/BrickInventory\.apk/,
  );
  assert.doesNotMatch(apk, /or as a repository secret/, 'the signing secrets come only from the environment');
});

// New checksums decide which bytes the build accepts: they come as a pull request with a
// summary, never as a push onto an existing branch.
// Counter-checks: in the job `checksums-propose` again `git push origin "HEAD:$GITHUB_REF_NAME"`
// → red (push target not the own branch); `pull-requests: write` additionally in the job
// `checksums` → red “… only the proposing job …”; in the job `screenshots-commit` the PNG check
// removed → red “only PNG is checked in”.
test('checksums come as a pull request, screenshots only as PNG', () => {
  const yml = withoutComments(fs.readFileSync(path.join(WF, 'android.yml'), 'utf8'));
  const job = name => {
    const part = yml.split(new RegExp(`\\n  ${name}:\\n`))[1];
    assert.ok(part, `job ${name} is missing`);
    return '\n' + part.split(/\n {2}[\w-]+:\n/)[0] + '\n';
  };
  const proposal = job('checksums-propose');
  assert.match(proposal, /\n {4}permissions:\n {6}contents: write\n {6}pull-requests: write\n/);
  assert.match(proposal, /BRANCH="checksums\/\$GITHUB_RUN_ID"/);
  assert.match(proposal, /git push origin "HEAD:refs\/heads\/\$BRANCH"/);
  assert.match(proposal, /gh pr create --base "\$GITHUB_REF_NAME" --head "\$BRANCH"/);
  assert.doesNotMatch(proposal, /HEAD:\$GITHUB_REF_NAME/, 'never onto the branch of the run');
  assert.doesNotMatch(proposal, /python|gradlew/, 'with write access no tool from the repository runs');
  // Without write permission AND without Gradle, in a separate job.
  assert.match(
    job('checksums-summary'),
    /tools\/checksum-compare\.py/,
    'the summary is created without write access',
  );
  assert.match(job('checksums-summary'), /\n {4}permissions:\n {6}contents: read\n/);
  for (const name of [
    'build',
    'handover',
    'signing',
    'counter-checks',
    'checksums',
    'checksums-summary',
    'screenshots',
    'screenshots-commit',
  ])
    assert.doesNotMatch(job(name), /pull-requests: write/, `${name}: only the proposing job opens pull requests`);
  const images = job('screenshots-commit');
  assert.match(images, /89504e470d0a1a0a/, 'only PNG is checked in');
  assert.match(images, /git add Android-App\/\*\/src\/test\/screenshots\/\*\.png/);
});

/** The run block of a step, without the YAML indentation. */
function runOf(yml, name) {
  const z = yml.split('\n');
  const i = z.findIndex(l => l.trim() === `- name: ${name}`);
  assert.ok(i >= 0, `step “${name}” not found`);
  const r = z.findIndex((l, j) => j > i && /^\s+run: \|\s*$/.test(l));
  const deep = z[r + 1]?.match(/^\s*/)?.[0].length ?? 0;
  const end = z.findIndex((l, j) => j > r && l.trim() && (l.match(/^\s*/)?.[0].length ?? 0) < deep);
  return z
    .slice(r + 1, end < 0 ? undefined : end)
    .map(l => l.slice(deep))
    .join('\n');
}

/**
 * A `gh` stand-in with releases as folders (remote/<tag>/<attachment>): `release create`
 * creates, `--latest` sets LATEST; TRUNCATE cuts an attachment like an aborted upload.
 */
function releaseStore(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'release-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(dir, 'gh'),
    `#!/bin/bash
D="$GH_STAND_IN"; echo "$*" >> "$D/gh.log"
case "$1 $2" in
  "api repos/o/r/releases/latest") [ -s "$D/LATEST" ] && cat "$D/LATEST" || exit 1 ;;
  "release view")
    [ -d "$D/remote/$3" ] || exit 1
    N=$(printf '%s' "$*" | sed -n 's/.*select(.name=="\\([^"]*\\)").*/\\1/p')
    if [ -n "$N" ] && [ -f "$D/remote/$3/$N" ]; then stat -c%s "$D/remote/$3/$N"; fi ;;
  "release download")
    E=$3; shift 3
    while [ $# -gt 0 ]; do case $1 in -p) P=$2; shift 2 ;; -O) O=$2; shift 2 ;; --repo) shift 2 ;; *) shift ;; esac; done
    [ -f "$D/remote/$E/$P" ] && cp "$D/remote/$E/$P" "$O" ;;
  "release create")
    E=$3; shift 3; mkdir -p "$D/remote/$E"
    while [ $# -gt 0 ]; do case $1 in --title|--notes) shift 2 ;; --*) echo "$1" >> "$D/flags"; shift ;; *) cp "$1" "$D/remote/$E/"; shift ;; esac; done
    if [ -n "$TRUNCATE" ]; then truncate -s 3 "$D/remote/$E/$TRUNCATE"; fi
    if grep -qx -- --latest "$D/flags"; then echo "$E" > "$D/LATEST"; fi ;;
  *) echo "unknown: $*" >&2; exit 9 ;;
esac
`,
    { mode: 0o755 },
  );
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  };
  const description = (code, commit) =>
    JSON.stringify({ daten: Buffer.from(JSON.stringify({ versionCode: code, commit })).toString('base64') });
  write('work/tools/release-certificate.sha256', 'f'.repeat(64) + '\n');
  write('work/app/build/outputs/apk/release/BrickInventory.apk', 'new-apk');
  write(
    'work/app/build/outputs/apk/release/output-metadata.json',
    JSON.stringify({ elements: [{ versionCode: 6, versionName: '1.6' }] }),
  );
  write('work/app/build/outputs/version-signiert.json', description(6, 'c'.repeat(40)));
  fs.writeFileSync(path.join(dir, 'LATEST'), 'android-v1\n');
  /** The options for spawnSync: working folder, `gh` stand-in first in PATH, the job's environment. */
  const options = (env = {}) => ({
    cwd: path.join(dir, 'work'),
    encoding: /** @type {const} */ ('utf8'),
    env: {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      GH_STAND_IN: dir,
      GITHUB_REPOSITORY: 'o/r',
      RUNNER_TEMP: fs.mkdtempSync(path.join(dir, 'tmp-')),
      GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md'),
      SOURCE: 'android-v2',
      COMMIT: 'c'.repeat(40),
      ...env,
    },
  });
  const readBack = rel => (fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel), 'utf8') : '');
  return { dir, write, description, options, readBack };
}

// Releases are immutable; the fixed link is /releases/latest/download/.
// Counter-checks (each individually): `--latest` → `--latest=false` → red “the new version
// becomes Latest”; the fallback to apk-neuste deleted → red “transition: …”; the size re-check
// deleted → red “half an attachment …”; `cmp -s` replaced by `true` → red “a rerun with another APK …”.
test('the version release carries all attachments, becomes Latest and follows the published version', t => {
  const script = runOf(read('android-release.yml'), 'BrickInventory.apk als Release bereitstellen');
  const run = (o, env) => spawnSync('bash', ['-e', '-c', script], o.options(env));
  const fresh = releaseStore(t);
  fresh.write('remote/android-v1/version-signiert.json', fresh.description(5, 'b'.repeat(40)));
  const r = run(fresh);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(fs.readdirSync(path.join(fresh.dir, 'remote', 'android-v2')).sort(), [
    'BrickInventory-6.apk',
    'BrickInventory.apk',
    'version-signiert.json',
  ]);
  assert.equal(fresh.readBack('remote/android-v2/BrickInventory.apk'), 'new-apk');
  assert.equal(fresh.readBack('LATEST').trim(), 'android-v2', 'the new version becomes Latest');
  assert.doesNotMatch(fresh.readBack('gh.log'), /release (upload|edit|delete)|create apk-neuste/);
  assert.ok(
    fresh.readBack('summary.md').includes('https://github.com/o/r/releases/latest/download/BrickInventory.apk'),
    'the summary names the Latest link',
  );

  const older = releaseStore(t);
  older.write('remote/android-v1/version-signiert.json', older.description(7, 'b'.repeat(40)));
  assert.notEqual(run(older).status, 0, 'an older state is published');
  assert.doesNotMatch(older.readBack('gh.log'), /release create/);

  const transition = releaseStore(t);
  transition.write('remote/android-v1/BrickInventory-5.apk', 'old');
  transition.write('remote/apk-neuste/version.json', JSON.stringify({ versionCode: 7, commit: 'b' }));
  assert.notEqual(run(transition).status, 0, 'transition: without a description in Latest apk-neuste counts');

  const half = releaseStore(t);
  half.write('remote/android-v1/version-signiert.json', half.description(5, 'b'.repeat(40)));
  assert.notEqual(run(half, { TRUNCATE: 'BrickInventory.apk' }).status, 0, 'half an attachment counts');

  const again = releaseStore(t);
  fs.writeFileSync(path.join(again.dir, 'LATEST'), 'android-v2\n');
  again.write('remote/android-v2/BrickInventory-6.apk', 'new-apk');
  again.write('remote/android-v2/BrickInventory.apk', 'new-apk');
  again.write('remote/android-v2/version-signiert.json', again.description(6, 'c'.repeat(40)));
  const w = run(again);
  assert.equal(w.status, 0, 'a rerun on the same state ' + w.stdout + w.stderr);
  assert.doesNotMatch(again.readBack('gh.log'), /release create/);
  again.write('remote/android-v2/BrickInventory.apk', 'new-xyz');
  assert.notEqual(run(again).status, 0, 'a rerun with another APK passes');
});

// Counter-checks (each individually): `releases/latest` replaced by apk-neuste → red “compared
// with Latest”; the fallback to apk-neuste deleted → red “transition: …”.
test('the signing path compares the versionCode with the Latest release, transitionally with apk-neuste', t => {
  const script = runOf(read('android-signing.yml'), 'versionCode über dem veröffentlichten');
  const tool = fs.readFileSync(path.join(__dirname, 'release-check.py'), 'utf8');
  const status = (latest, newest) => {
    const o = releaseStore(t);
    o.write('work/tools/release-check.py', tool);
    if (latest) o.write('remote/android-v1/version-signiert.json', o.description(latest, 'b'.repeat(40)));
    else o.write('remote/android-v1/BrickInventory-5.apk', 'old');
    o.write('remote/apk-neuste/version.json', JSON.stringify({ versionCode: newest, commit: 'b' }));
    return spawnSync('bash', ['-e', '-c', script], o.options()).status;
  };
  assert.equal(status(5, 9), 0, 'compared with Latest, not with apk-neuste');
  assert.notEqual(status(7, 1), 0, 'compared with Latest');
  assert.notEqual(status(null, 7), 0, 'transition: without a description in Latest apk-neuste counts');
  assert.equal(status(null, 5), 0, 'transition: a newer version than apk-neuste passes');
});

// Only an admin sets a tag, and none is moved or deleted: the tag ruleset ensures that, and the
// release run reads it via the API like the rules of main.
// Counter-checks (each individually): `deletion` deleted from the loop of required rules → red
// “without deletion protection …”; the filter `.enforcement == "active"` deleted → red “a ruleset
// that only evaluates …”; `MATCHES=yes` without pattern match → red “a ruleset for other tags …”;
// the loop over `exclude` deleted → red “an excluded tag …”.
test('signing only if an active tag ruleset protects the tag', t => {
  const script = runOf(read('android-release.yml'), 'Etiketten sind geschützt');
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'rules-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(dir, 'gh'),
    `#!/bin/bash
D="$GH_STAND_IN"
case "$2" in
  "repos/o/r/rulesets?targets=tag&includes_parents=true&per_page=100") cat "$D/list.json" ;;
  "repos/o/r/rulesets/"*"?includes_parents=true") I=\${2#repos/o/r/rulesets/}; cat "$D/r\${I%%\\?*}.json" ;;
  *) echo "unknown: $*" >&2; exit 9 ;;
esac
`,
    { mode: 0o755 },
  );
  const ruleset = (id, include, rules, { active = true, exclude = [] } = {}) => ({
    id,
    target: 'tag',
    enforcement: active ? 'active' : 'evaluate',
    conditions: { ref_name: { include, exclude } },
    rules: rules.map(type => ({ type })),
  });
  const all = ['creation', 'update', 'deletion'];
  const run = (sets, tag = 'android-v2026.11.16') => {
    for (const f of fs.readdirSync(dir)) if (f.endsWith('.json')) fs.rmSync(path.join(dir, f));
    if (sets) {
      const short = sets.map(({ id, target, enforcement }) => ({ id, target, enforcement }));
      const list = [{ id: 99, target: 'branch', enforcement: 'active' }, ...short];
      fs.writeFileSync(path.join(dir, 'list.json'), JSON.stringify(list));
      for (const s of sets) fs.writeFileSync(path.join(dir, `r${s.id}.json`), JSON.stringify(s));
    }
    return spawnSync('bash', ['-c', script], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GH_STAND_IN: dir, GITHUB_REPOSITORY: 'o/r', TAG: tag },
    });
  };
  const good = run([ruleset(1, ['refs/tags/android-v*', 'refs/tags/apk-neuste'], all)]);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  const split = run([ruleset(1, ['refs/tags/android-v*'], ['creation', 'update']), ruleset(2, ['~ALL'], ['deletion'])]);
  assert.equal(split.status, 0, 'two rulesets together ' + split.stdout + split.stderr);

  assert.notEqual(run(null).status, 0, 'unreadable rulesets count as missing');
  assert.notEqual(run([]).status, 0, 'without a tag ruleset it is signed');
  const noDeletion = run([ruleset(1, ['refs/tags/android-v*'], ['creation', 'update'])]);
  assert.notEqual(noDeletion.status, 0, 'without deletion protection it is signed');
  assert.match(noDeletion.stdout, /rule deletion/);
  assert.notEqual(
    run([ruleset(1, ['refs/tags/android-v*'], all, { active: false })]).status,
    0,
    'a ruleset that only evaluates does not protect',
  );
  assert.notEqual(run([ruleset(1, ['refs/tags/apk-neuste'], all)]).status, 0, 'a ruleset for other tags counts');
  assert.notEqual(
    run([ruleset(1, ['~ALL'], all, { exclude: ['refs/tags/android-v*'] })]).status,
    0,
    'an excluded tag counts as protected',
  );
});

/** A `gh api` stand-in: the answer for a path lies in <path with _ for /?&=>.json; --jq like gh. */
function apiStore(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'api-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(dir, 'gh'),
    `#!/bin/bash
shift; P=$1; shift; JQ=
while [ $# -gt 0 ]; do case $1 in --jq) JQ=$2; shift 2 ;; *) shift ;; esac; done
F="$GH_STAND_IN/$(printf '%s' "$P" | tr '/?&=' '____').json"
[ -f "$F" ] || exit 1
if [ -n "$JQ" ]; then jq -r "$JQ" "$F"; else cat "$F"; fi
`,
    { mode: 0o755 },
  );
  const answer = (route, value) =>
    fs.writeFileSync(path.join(dir, route.replace(/[/?&=]/g, '_') + '.json'), JSON.stringify(value));
  const run = (script, env = {}) =>
    spawnSync('bash', ['-e', '-c', script], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GH_STAND_IN: dir, GITHUB_REPOSITORY: 'o/r', ...env },
    });
  return { answer, run };
}

// The owner publishes alone: self-review only warns, in both environments; the approval stays.
// Counter-checks (local, node --test): in the job sign the `::warning` back to `::error` with
// `exit 1` → red “release: self-review is refused”; the same in the job describe → red
// “release-beschreibung: self-review is refused”.
test('both environments only warn about self-review', t => {
  for (const [job, environment] of [
    ['sign', 'release'],
    ['describe', 'release-beschreibung'],
  ]) {
    const script = runOf(jobIn('android-signing.yml', job), 'Environment ist geschützt');
    const api = apiStore(t);
    const environmentWith = self =>
      api.answer(`repos/o/r/environments/${environment}`, {
        can_admins_bypass: false,
        deployment_branch_policy: { custom_branch_policies: true },
        protection_rules: [{ type: 'required_reviewers', prevent_self_review: self, reviewers: [{ type: 'User' }] }],
      });
    api.answer(`repos/o/r/environments/${environment}/deployment-branch-policies`, {
      branch_policies: [{ type: 'branch', name: 'main' }],
    });
    environmentWith(true);
    const good = api.run(script, { ENVIRONMENT: environment });
    assert.equal(good.status, 0, good.stdout + good.stderr);
    environmentWith(false);
    const self = api.run(script, { ENVIRONMENT: environment });
    assert.equal(self.status, 0, `${environment}: self-review is refused`);
    assert.match(self.stdout, /::warning title=Selbstfreigabe::/);
  }
});

// No bypass for main, for tags only the admin role (it alone creates tags, step 3).
// Counter-checks (local, node --test): FOREIGN for branch rulesets fixed to 0 → red “a bypass
// right on main”; the `has("bypass_actors")` check removed → red “an unreadable bypass list …”;
// the tag filter counting every actor → red “admin role …”.
test('signing only without bypass actors in the rulesets', t => {
  const script = runOf(read('android-signing.yml'), 'Rulesets ohne Umgehung');
  const api = apiStore(t);
  const admin = { actor_type: 'RepositoryRole', actor_id: 5, bypass_mode: 'always' };
  const app = { actor_type: 'Integration', actor_id: 77, bypass_mode: 'always' };
  const state = (main, tag) => {
    api.answer('repos/o/r/rules/branches/main', [{ type: 'pull_request', ruleset_id: 1 }]);
    api.answer('repos/o/r/rulesets?targets=tag&includes_parents=true&per_page=100', [
      { id: 2, target: 'tag', enforcement: 'active' },
    ]);
    api.answer('repos/o/r/rulesets/1?includes_parents=true', { name: 'main', target: 'branch', ...main });
    api.answer('repos/o/r/rulesets/2?includes_parents=true', { name: 'Tags', target: 'tag', ...tag });
    return api.run(script, { DEFAULT_TOKEN: 'x' });
  };
  const good = state({ bypass_actors: [] }, { bypass_actors: [admin] });
  assert.equal(good.status, 0, 'admin role on the tags ' + good.stdout + good.stderr);
  assert.notEqual(state({ bypass_actors: [admin] }, { bypass_actors: [] }).status, 0, 'a bypass right on main');
  const blind = state({}, { bypass_actors: [] });
  assert.notEqual(blind.status, 0, 'an unreadable bypass list counts as empty');
  assert.match(blind.stdout, /REGELN_LESETOKEN/);
  assert.notEqual(state({ bypass_actors: [] }, { bypass_actors: [app] }).status, 0, 'an app in the bypass list of the tags');
});
