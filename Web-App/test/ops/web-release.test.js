/**
 * A release tag vX.Y.Z (docker-publish.yml, job check): release-gate.sh runs in a real Git repository
 * with a `gh` stand-in. It releases only a vX.Y.Z tag on main with green CI whose version package.json
 * and the CHANGELOG name, picks the image of the last commit that changed Web-App/, and moves `latest`
 * and `X.Y` only for the newest version. changelog-section.js cuts that version's notes, github-release.sh
 * writes them into the release entry.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   K  (25.12.2026) `git log` without --first-parent → red “a merged pull request …”
 *   L  (26.12.2026) github-release.sh edits without --latest → red “the release entry …”
 *   H  changelog-section.js without the link-reference stop → red “a section ends at the next version or the links”
 * Counter-checks (planned, verify in test phase):
 *   A  the package.json comparison removed → red “package.json must name the version”
 *   B  the CHANGELOG grep removed → red “the CHANGELOG must have a section for it”
 *   C  `identical|behind)` → `identical|behind|ahead)` → red “only a commit on main”
 *   D  the green-CI query removed → red “without green CI no release”
 *   E  `git log … -- Web-App …` without the paths → red “a tag on main with green CI releases the image of the last commit under Web-App/”
 *   F  `latest=` always true → red “an older patch release moves neither latest nor X.Y”
 *   G  the version regex loosened to `^v.+$` → red “only vX.Y.Z counts”
 *   I  the WORKFLOW_REF check removed → red “only a run on main releases”
 *   J  the tag check (`refs/tags/$RELEASE`) removed → red “a branch of the same name is no release”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const W = require('../helpers/workflows');
const { section } = require('../../../.github/scripts/docker/changelog-section.js');

const CHANGELOG = `# Änderungen

## [Unreleased]

### Geändert

- noch offen

## [1.2.0] - 2027-01-10

### Hinzugefügt

- neu in 1.2.0

## [1.1.0] - 2026-12-30

- alt

[Unreleased]: https://example.org/compare/v1.2.0...HEAD
[1.2.0]: https://example.org/v1.2.0
`;

/** @param {string} cwd @param {string[]} args */
function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

/**
 * A repository whose last commit only touches docs/, so the image commit differs from HEAD.
 * @param {import('node:test').TestContext} t
 * @param {{ version?: string, changelog?: string, tags?: string[], release?: string }} [o]
 */
function repo(t, { version = '1.2.0', changelog = CHANGELOG, tags = [], release = 'v1.2.0' } = {}) {
  const dir = W.scratch(t, 'web-release-');
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.email', 'test@example.org');
  git(dir, 'config', 'user.name', 'test');
  fs.mkdirSync(path.join(dir, 'Web-App'));
  fs.writeFileSync(path.join(dir, 'Web-App', 'package.json'), JSON.stringify({ version }));
  fs.writeFileSync(path.join(dir, 'Web-App', 'CHANGELOG.md'), changelog);
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'web');
  const image = git(dir, 'rev-parse', '--short=7', 'HEAD');
  for (const tag of tags) git(dir, 'tag', tag);
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'x.md'), 'x');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'docs');
  if (release) git(dir, 'tag', release);
  return { dir, image };
}

/**
 * @param {import('node:test').TestContext} t
 * @param {string} dir
 * @param {{ release?: string, workflowRef?: string, onMain?: string, green?: string }} [o]
 */
function gate(t, dir, { release = 'v1.2.0', workflowRef = 'refs/heads/main', onMain = 'behind', green = '1' } = {}) {
  const bin = W.ghAnswering(t, { 'compare/main...': onMain, 'web-ci.yml/runs': green });
  const env = { RELEASE: release, WORKFLOW_REF: workflowRef, REPO: 'o/r', GH_TOKEN: 'x' };
  return W.runScript(t, 'docker/release-gate.sh', { cwd: dir, bin, env });
}

test('a tag on main with green CI releases the image of the last commit under Web-App/', t => {
  const { dir, image } = repo(t);
  const r = gate(t, dir);
  assert.equal(r.status, 0, r.log);
  assert.deepEqual(r.out, { release: '1.2.0', tag_name: 'v1.2.0', source: image, latest: 'true', minor: 'true' });
});

test('a merged pull request is released under its merge commit, where main built the image', t => {
  const { dir } = repo(t, { release: '' });
  const main = git(dir, 'branch', '--show-current');
  git(dir, 'checkout', '-qb', 'work');
  fs.writeFileSync(path.join(dir, 'Web-App', 'x.js'), 'x');
  git(dir, 'add', '.');
  git(dir, 'commit', '-qm', 'web change');
  git(dir, 'checkout', '-q', main);
  git(dir, 'merge', '-q', '--no-ff', '-m', 'merge', 'work');
  git(dir, 'tag', 'v1.2.0');
  const r = gate(t, dir);
  assert.equal(r.status, 0, r.log);
  assert.equal(r.out.source, git(dir, 'rev-parse', '--short=7', 'HEAD'));
});

test('package.json must name the version', t => {
  const r = gate(t, repo(t, { version: '1.1.0' }).dir);
  assert.notEqual(r.status, 0);
  assert.match(r.log, /package\.json says 1\.1\.0/);
  assert.equal(r.out.release, undefined);
});

test('the CHANGELOG must have a section for it', t => {
  const r = gate(t, repo(t, { changelog: CHANGELOG.replace('## [1.2.0]', '## 1.2.0') }).dir);
  assert.notEqual(r.status, 0);
  assert.match(r.log, /no section “## \[1\.2\.0\]”/);
});

test('only a commit on main', t => {
  const { dir } = repo(t);
  for (const state of ['ahead', 'diverged']) {
    const r = gate(t, dir, { onMain: state });
    assert.notEqual(r.status, 0, state);
    assert.equal(r.out.release, undefined, state);
  }
});

test('without green CI no release', t => {
  const { dir } = repo(t);
  for (const green of ['0', 'x']) assert.notEqual(gate(t, dir, { green }).status, 0, green);
});

test('only vX.Y.Z counts', t => {
  const { dir } = repo(t);
  for (const release of ['v1.2', 'v01.2.0', 'v1.2.0-rc.1', 'android-v1.2.0', '1.2.0'])
    assert.notEqual(gate(t, dir, { release }).status, 0, release);
});

test('only a run on main releases', t => {
  const r = gate(t, repo(t).dir, { workflowRef: 'refs/heads/feature' });
  assert.notEqual(r.status, 0);
  assert.equal(r.out.release, undefined);
});

test('a branch of the same name is no release', t => {
  const { dir } = repo(t, { release: '' });
  git(dir, 'branch', 'v1.2.0');
  const r = gate(t, dir);
  assert.notEqual(r.status, 0);
  assert.match(r.log, /no tag on the checked-out commit/);
});

test('an older patch release moves neither latest nor X.Y', t => {
  const newer = repo(t, { tags: ['v1.3.0'] });
  assert.deepEqual([gate(t, newer.dir).out.latest, gate(t, newer.dir).out.minor], ['false', 'true']);
  const samePatch = repo(t, { tags: ['v1.2.5'] });
  assert.deepEqual([gate(t, samePatch.dir).out.latest, gate(t, samePatch.dir).out.minor], ['false', 'false']);
  const older = repo(t, { tags: ['v1.1.9', 'v0.9.0'] });
  assert.deepEqual([gate(t, older.dir).out.latest, gate(t, older.dir).out.minor], ['true', 'true']);
});

test('the release entry is Latest only for the newest version, also when it was created by hand', t => {
  const { dir } = repo(t);
  fs.symlinkSync(path.join(__dirname, '../../../.github'), path.join(dir, '.github'));
  for (const existing of [true, false])
    for (const LATEST of ['true', 'false']) {
      const bin = W.fakeBin(t, {
        gh: `[ "$2" != view ] || exit ${existing ? 0 : 1}; printf '%s\\n' "$@" > called`,
        docker: `echo '{"digest":"sha256:${'a'.repeat(64)}"}'`,
      });
      const env = { VERSION: '1.2.0', LATEST, IMAGES: 'o/app', GITHUB_REPOSITORY: 'o/r', RUNNER_TEMP: dir };
      const r = W.runScript(t, 'docker/github-release.sh', { cwd: dir, bin, env });
      assert.equal(r.status, 0, r.log);
      const called = fs.readFileSync(path.join(dir, 'called'), 'utf8').split('\n');
      assert.deepEqual(called.slice(0, 3), ['release', existing ? 'edit' : 'create', 'v1.2.0']);
      assert.ok(called.includes(`--latest=${LATEST}`), `${existing} ${LATEST}: ${called}`);
    }
});

test('a section ends at the next version or the links', () => {
  assert.equal(section(CHANGELOG, '1.2.0'), '### Hinzugefügt\n\n- neu in 1.2.0');
  assert.equal(section(CHANGELOG, '1.1.0'), '- alt');
  assert.equal(section(CHANGELOG, '2.0.0'), null);
  assert.equal(section('## [3.0.0] - 2027-02-01\n\n## [2.0.0]\n- x\n', '3.0.0'), null, 'an empty section is no notes');
});
