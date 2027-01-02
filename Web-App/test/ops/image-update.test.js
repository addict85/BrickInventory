'use strict';

/**
 * When Image-Updates (.github/scripts/image-update.js) merges a Dependabot PR on its own: only
 * Dependabot's, only from this repository, only commits Dependabot signed, only image pins, only after a
 * day and only with every check green.
 *
 * Counter-checks (measured 11.12.2026, each alone):
 *   A  the Dependabot author check removed → red „a person's PR is never merged“
 *   B  the head-sha comparison removed → red „a PR with a newer commit waits for its own checks“
 *   C  IMAGE_FILE matching any path → red „a PR that changes more than image pins stays“
 *   D  `failure` counted as done → red „a red check holds the merge back“
 *   E  the empty check list allowed → red „without any check yet nothing is merged“
 *   F  the repository check removed → red „a PR from a fork is never merged“
 *   G  `null` (still running) counted as done → red „running checks hold the merge back“
 *   H  (26.12.2026) the commit check removed → red „a commit Dependabot did not sign holds the PR back“
 *   I  WAIT_MS = 0 → red „a young PR waits a day“
 *   J  (02.01.2027) compose.demo.yaml left out of IMAGE_FILE → red „a green Dependabot PR …“
 *   K  (02.01.2027) one workflow with another digest → red „every place pins the same PostgreSQL“
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { verdict } = require(path.join(__dirname, '..', '..', '..', '.github', 'scripts', 'image-update.js'));

const ROOT = path.join(__dirname, '..', '..', '..');
const REPO = 'owner/app';
const SHA = 'abc123';
const pr = (over = {}) => ({
  number: 7,
  user: { login: 'dependabot[bot]' },
  head: { sha: SHA, repo: { full_name: REPO } },
  ...over,
});
const green = [
  { name: 'test', status: 'completed', conclusion: 'success' },
  { name: 'Trivy (postgres)', status: 'completed', conclusion: 'success' },
  { name: 'Android', status: 'completed', conclusion: 'skipped' },
];
const NOW = Date.parse('2026-12-26T12:00:00Z');
const commit = (over = {}, /** @type {object} */ inner = {}) => ({
  sha: SHA,
  author: { login: 'dependabot[bot]' },
  committer: { login: 'web-flow' },
  commit: { committer: { date: '2026-12-25T05:00:00Z' }, verification: { verified: true }, ...inner },
  ...over,
});
const PINS = ['Web-App/Dockerfile', 'Web-App/compose.demo.yaml', 'Web-App/compose.test-db.yaml'];
const merge = (/** @type {object} */ o) =>
  verdict({ pr: pr(), commits: [commit()], files: PINS, checks: green, sha: SHA, repo: REPO, now: NOW, ...o }).merge;

test('a green Dependabot PR that only moves image pins is merged', () => {
  assert.equal(merge({}), true);
  assert.equal(merge({ files: ['Web-App/compose.yaml'] }), true);
  assert.equal(merge({ files: ['Web-App/compose.own.yaml'] }), false);
});

/** Every digest `postgres:18-alpine` is pinned to in these files. @param {string} dir @param {RegExp} name */
const digests = (dir, name) =>
  fs
    .readdirSync(path.join(ROOT, dir))
    .filter(f => name.test(f))
    .flatMap(f => [...fs.readFileSync(path.join(ROOT, dir, f), 'utf8').matchAll(/postgres:18-alpine@(sha256:\w{64})/g)])
    .map(m => m[1]);

test('every place pins the same PostgreSQL', () => {
  // Compared each on its own: Dependabot raises the compose files together but no service image of a workflow, and a
  // rule across both would hold back every one of its updates.
  for (const [dir, name] of /** @type {const} */ ([
    ['.github/workflows', /\.yml$/],
    ['Web-App', /^compose.*\.yaml$/],
  ])) {
    const found = digests(dir, name);
    assert.ok(found.length >= 2, dir);
    assert.deepEqual([...new Set(found)], [found[0]], dir);
  }
});

test("a person's PR is never merged", () => {
  assert.equal(merge({ pr: pr({ user: { login: 'addict85' } }) }), false);
});

test('a commit Dependabot did not sign holds the PR back', () => {
  const foreign = {
    'a person’s commit on the branch': commit({ author: { login: 'someone' }, committer: { login: 'someone' } }),
    'edited in the web interface': commit({ author: { login: 'someone' } }),
    'Dependabot’s name without a signature': commit({}, { verification: { verified: false } }),
    'an author GitHub does not know': commit({ author: null }),
  };
  for (const [what, c] of Object.entries(foreign)) assert.equal(merge({ commits: [commit(), c] }), false, what);
  assert.equal(merge({ commits: [] }), false);
});

test('a young PR waits a day', () => {
  const young = commit({}, { committer: { date: '2026-12-26T05:00:00Z' } });
  assert.equal(merge({ commits: [commit(), young] }), false);
  assert.equal(merge({ commits: [commit({}, { committer: null })] }), false, 'no date');
});

test('a PR from a fork is never merged', () => {
  assert.equal(merge({ pr: pr({ head: { sha: SHA, repo: { full_name: 'other/app' } } }) }), false);
});

test('a PR with a newer commit waits for its own checks', () => {
  assert.equal(merge({ pr: pr({ head: { sha: 'newer', repo: { full_name: REPO } } }) }), false);
});

test('a PR that changes more than image pins stays', () => {
  assert.equal(merge({ files: [...PINS, 'Web-App/package.json'] }), false);
  assert.equal(merge({ files: ['Web-App/sub/Dockerfile'] }), false);
  assert.equal(merge({ files: [] }), false);
});

test('running checks hold the merge back', () => {
  assert.equal(merge({ checks: [...green, { name: 'ZAP-Baseline', status: 'in_progress', conclusion: null }] }), false);
});

test('a red check holds the merge back', () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'action_required'])
    assert.equal(merge({ checks: [...green, { name: 'Trivy', status: 'completed', conclusion }] }), false, conclusion);
});

test('without any check yet nothing is merged', () => {
  assert.equal(merge({ checks: [] }), false);
  assert.equal(merge({ pr: undefined }), false);
});
