/**
 * The app's release paths: the scripts of .github/scripts/release run in bash against a simulated
 * store (publishing, the version rule, the tag rulesets, bypass actors). What the workflows and the
 * signing script declare (fixed runner images, pinned signing tools, the APK name Gradle assigns,
 * proposals as pull requests) is checked by .github/scripts/release-guard.js. Runs in android.yml,
 * job contract.
 *
 * Counter-checks (measured 01.12.2026, each alone, then reverted):
 *   A  publish.sh: `--latest` → `--latest=false` → red “the new version becomes Latest”
 *   B  publish.sh: the size re-check removed → red “half an attachment counts”
 *   C  publish.sh: `cmp -s` → `true` → red “a rerun with another APK passes”
 *   D  version-above.sh: `releases/latest` → `releases/tags/apk-neuste` → red “compared with Latest”
 *   E  repo-protected.sh: `deletion` dropped from the required tag rules → red “without deletion protection”
 *   F  repo-protected.sh: the `exclude` loop removed → red “an excluded tag counts as protected”
 *   G  rulesets-no-bypass.sh: FOREIGN for branch rulesets fixed to 0 → red “a bypass right on main”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const W = require('../../Web-App/test/helpers/workflows');


/**
 * A `gh` stand-in with releases as folders (remote/<tag>/<attachment>): `release create`
 * creates, `--latest` sets LATEST; TRUNCATE cuts an attachment like an aborted upload.
 */
function releaseStore(t) {
  const dir = W.scratch(t, 'release-');
  const bin = W.fakeBin(t, {
    gh: `D="$GH_STAND_IN"; echo "$*" >> "$D/gh.log"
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
esac`,
  });
  const write = (rel, content) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  };
  const description = (code, commit) =>
    JSON.stringify({ daten: Buffer.from(JSON.stringify({ versionCode: code, commit })).toString('base64') });
  write('work/tools/release-certificate.sha256', 'f'.repeat(64) + '\n');
  write('work/app/build/outputs/apk/release/BrickInventory.apk', 'new-apk');
  write('work/app/build/outputs/apk/release/output-metadata.json', JSON.stringify({ elements: [{ versionCode: 6, versionName: '1.6' }] }));
  write('work/app/build/outputs/version-signiert.json', description(6, 'c'.repeat(40)));
  fs.writeFileSync(path.join(dir, 'LATEST'), 'android-v1\n');
  const run = (rel, env = {}) =>
    W.runScript(t, rel, {
      cwd: path.join(dir, 'work'),
      bin,
      env: { GH_STAND_IN: dir, SOURCE: 'android-v2', COMMIT: 'c'.repeat(40), ...env },
    });
  const readBack = rel => (fs.existsSync(path.join(dir, rel)) ? fs.readFileSync(path.join(dir, rel), 'utf8') : '');
  return { dir, write, description, run, readBack };
}

// Releases are immutable; the fixed link is /releases/latest/download/.
test('the version release carries all attachments, becomes Latest and follows the published version', t => {
  const publish = (store, env) => store.run('release/publish.sh', env);
  const fresh = releaseStore(t);
  fresh.write('remote/android-v1/version-signiert.json', fresh.description(5, 'b'.repeat(40)));
  const r = publish(fresh);
  assert.equal(r.status, 0, r.log);
  assert.deepEqual(fs.readdirSync(path.join(fresh.dir, 'remote', 'android-v2')).sort(), [
    'BrickInventory-6.apk',
    'BrickInventory.apk',
    'version-signiert.json',
  ]);
  assert.equal(fresh.readBack('LATEST').trim(), 'android-v2', 'the new version becomes Latest');
  assert.doesNotMatch(fresh.readBack('gh.log'), /release (upload|edit|delete)|create apk-neuste/);
  assert.ok(r.summary.includes('https://github.com/o/r/releases/latest/download/BrickInventory.apk'));

  const older = releaseStore(t);
  older.write('remote/android-v1/version-signiert.json', older.description(7, 'b'.repeat(40)));
  assert.notEqual(publish(older).status, 0, 'an older state is published');
  assert.doesNotMatch(older.readBack('gh.log'), /release create/);

  const transition = releaseStore(t);
  transition.write('remote/android-v1/BrickInventory-5.apk', 'old');
  transition.write('remote/apk-neuste/version.json', JSON.stringify({ versionCode: 7, commit: 'b' }));
  assert.notEqual(publish(transition).status, 0, 'transition: without a description in Latest apk-neuste counts');

  const half = releaseStore(t);
  half.write('remote/android-v1/version-signiert.json', half.description(5, 'b'.repeat(40)));
  assert.notEqual(publish(half, { TRUNCATE: 'BrickInventory.apk' }).status, 0, 'half an attachment counts');

  const again = releaseStore(t);
  fs.writeFileSync(path.join(again.dir, 'LATEST'), 'android-v2\n');
  again.write('remote/android-v2/BrickInventory-6.apk', 'new-apk');
  again.write('remote/android-v2/BrickInventory.apk', 'new-apk');
  again.write('remote/android-v2/version-signiert.json', again.description(6, 'c'.repeat(40)));
  const w = publish(again);
  assert.equal(w.status, 0, 'a rerun on the same state ' + w.log);
  assert.doesNotMatch(again.readBack('gh.log'), /release create/);
  again.write('remote/android-v2/BrickInventory.apk', 'new-xyz');
  assert.notEqual(publish(again).status, 0, 'a rerun with another APK passes');
});

test('the signing path compares the versionCode with the Latest release, transitionally with apk-neuste', t => {
  const status = (latest, newest) => {
    const o = releaseStore(t);
    fs.copyFileSync(path.join(__dirname, 'release-check.py'), path.join(o.dir, 'work/tools/release-check.py'));
    if (latest) o.write('remote/android-v1/version-signiert.json', o.description(latest, 'b'.repeat(40)));
    else o.write('remote/android-v1/BrickInventory-5.apk', 'old');
    o.write('remote/apk-neuste/version.json', JSON.stringify({ versionCode: newest, commit: 'b' }));
    return o.run('release/version-above.sh').status;
  };
  assert.equal(status(5, 9), 0, 'compared with Latest, not with apk-neuste');
  assert.notEqual(status(7, 1), 0, 'compared with Latest');
  assert.notEqual(status(null, 7), 0, 'transition: without a description in Latest apk-neuste counts');
  assert.equal(status(null, 5), 0, 'transition: a newer version than apk-neuste passes');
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

// No bypass for main, for tags only the admin role (it alone creates tags, step 3).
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
