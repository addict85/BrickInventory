'use strict';

/**
 * When Image-Updates (.github/scripts/image-update.js) merges a Dependabot PR on its own: only
 * Dependabot's, only from this repository, only image pins, only with every check green.
 *
 * Counter-checks (measured 11.12.2026, each alone):
 *   A  the Dependabot author check removed → red „a person's PR is never merged“
 *   B  the head-sha comparison removed → red „a PR with a newer commit waits for its own checks“
 *   C  IMAGE_FILE matching any path → red „a PR that changes more than image pins stays“
 *   D  `failure` counted as done → red „a red check holds the merge back“
 *   E  the empty check list allowed → red „without any check yet nothing is merged“
 *   F  the repository check removed → red „a PR from a fork is never merged“
 *   G  `null` (still running) counted as done → red „running checks hold the merge back“
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { verdict } = require(path.join(__dirname, '..', '..', '..', '.github', 'scripts', 'image-update.js'));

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
  { name: 'Trivy (Caddy, eigener Bau)', status: 'completed', conclusion: 'success' },
  { name: 'Android', status: 'completed', conclusion: 'skipped' },
];
const PINS = ['Web-App/Dockerfile.postgres', 'Web-App/Dockerfile', 'Web-App/compose.yaml'];
const merge = (/** @type {object} */ o) =>
  verdict({ pr: pr(), files: PINS, checks: green, sha: SHA, repo: REPO, ...o }).merge;

test('a green Dependabot PR that only moves image pins is merged', () => {
  assert.equal(merge({}), true);
  assert.equal(merge({ files: ['Web-App/Dockerfile.caddy'] }), true);
});

test("a person's PR is never merged", () => {
  assert.equal(merge({ pr: pr({ user: { login: 'addict85' } }) }), false);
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
