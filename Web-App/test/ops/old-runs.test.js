'use strict';

/**
 * Which Actions runs the cleanup (.github/scripts/old-runs.js) deletes: per workflow the newest
 * successful run stays, a failed one a day, a tag's newest build seven days.
 *
 * Counter-checks (measured 07.12.2026, each alone):
 *   A  `r.conclusion !== 'success'` dropped from the loop → red „a newer failed run does not push out …“
 *   B  `latest.has(r.id) ||` removed → red „only the newest successful run …“ and others
 *   C  the FAILED_MAX_AGE_MS check removed → red „a failed or cancelled run stays one day …“
 *   D  the tagRun check removed → red „a tag's newest successful build …“ and „the security run …“
 *   E  `r.status === 'completed' &&` removed → red „a running or waiting run is never deleted“
 *   F  `kept(r) ||` removed → red „real release and publish runs are never deleted …“
 *   G  newest chosen by id only → red „the later created run stays …“
 *   H  the `head_branch === 'main'` line removed → red „main's newest successful run stays …“
 *   I  `!noise(r) &&` removed → red „a failed or cancelled run stays one day …“ and “real release and publish runs are never deleted, however old; their skipped ones are”
 *   J  the `tagged.has(r.head_sha)` line removed → red „the security run of a tagged commit …“
 *   K  (21.12.2026) the `openHeads.has(r.head_sha)` line removed → red „an open pull request's head …“
 *   L  (22.12.2026) `|| r.conclusion === 'cancelled'` back in `noise` → red „a failed or cancelled run stays one day …“
 *   M  the PR_MAX_AGE_MS line removed → red “a pull request's finished runs stay 90 days …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { deletable: deletableAt } = require(path.join(__dirname, '..', '..', '..', '.github', 'scripts', 'old-runs.js'));

const deletable = (/** @type {object[]} */ runs, now = '2026-11-29T12:00:00Z') => deletableAt(runs, Date.parse(now));

/** @param {number} id @param {number} workflow_id @param {string} head_branch @param {string} created_at */
const run = (
  id,
  workflow_id,
  head_branch,
  created_at,
  status = 'completed',
  conclusion = 'success',
  event = 'push',
  head_sha = `sha-${id}`,
) => ({
  id,
  workflow_id,
  head_branch,
  head_sha,
  event,
  created_at,
  status,
  conclusion: status === 'completed' ? conclusion : null,
});

test('only the newest successful run of a workflow stays, across branches and events', () => {
  const runs = [
    run(1, 10, 'main', '2026-11-29T06:00:00Z'),
    run(2, 10, 'feature', '2026-11-29T07:00:00Z', 'completed', 'success', 'schedule'),
    run(3, 10, 'main', '2026-11-29T08:00:00Z'),
    run(4, 20, 'main', '2026-11-20T00:00:00Z'),
    run(5, 20, 'main', '2026-11-19T00:00:00Z', 'completed', 'skipped'),
  ];
  assert.deepEqual(deletable(runs).sort(), [1, 2, 5]);
});

test('a newer failed run does not push out the last successful one', () => {
  const runs = [
    run(1, 10, 'main', '2026-11-27T06:00:00Z'),
    run(2, 10, 'main', '2026-11-28T06:00:00Z'),
    run(3, 10, 'main', '2026-11-29T06:00:00Z', 'completed', 'failure'),
  ];
  assert.deepEqual(deletable(runs).sort(), [1]);
});

test('a failed or cancelled run stays one day, then goes; skipped runs go at once', () => {
  const runs = [
    run(1, 10, 'main', '2026-11-29T06:00:00Z'),
    run(2, 10, 'main', '2026-11-29T08:00:00Z', 'completed', 'failure'),
    run(3, 10, 'main', '2026-11-28T06:00:00Z', 'completed', 'failure'),
    run(4, 10, 'main', '2026-11-29T09:00:00Z', 'completed', 'cancelled'),
    run(5, 10, 'main', '2026-11-29T10:00:00Z', 'completed', 'skipped'),
    run(6, 10, 'main', '2026-11-28T09:00:00Z', 'completed', 'cancelled'),
  ];
  assert.deepEqual(deletable(runs).sort(), [3, 5, 6]);
});

test("the security run of a tagged commit stays with the tag's build", () => {
  const runs = [
    run(1, 40, 'main', '2026-11-27T08:00:00Z', 'completed', 'success', 'push', 'tagged'),
    run(2, 10, 'android-v2026.11.27', '2026-11-27T08:10:00Z', 'completed', 'success', 'push', 'tagged'),
    run(3, 40, 'main', '2026-11-29T09:00:00Z', 'completed', 'success', 'push', 'later'),
    run(4, 40, 'main', '2026-11-28T07:00:00Z', 'completed', 'success', 'push', 'untagged'),
  ];
  assert.deepEqual(deletable(runs).sort(), [4]);
});

test("a tag's newest successful build stays seven days, older builds of the tag go", () => {
  const runs = [
    run(1, 10, 'android-v2026.11.25', '2026-11-25T12:00:00Z'),
    run(2, 10, 'android-v2026.11.25', '2026-11-25T08:00:00Z'),
    run(3, 10, 'android-v2026.11.20', '2026-11-20T12:00:00Z'),
    run(4, 10, 'main', '2026-11-29T06:00:00Z'),
  ];
  assert.deepEqual(deletable(runs).sort(), [2, 3]);
});

test("main's newest successful run stays when a later run on another branch succeeds", () => {
  const runs = [
    run(1, 10, 'main', '2026-11-27T06:00:00Z'),
    run(2, 10, 'feature', '2026-11-29T06:00:00Z', 'completed', 'success', 'pull_request'),
    run(3, 10, 'main', '2026-11-26T06:00:00Z'),
  ];
  assert.deepEqual(deletable(runs).sort(), [3]);
});

test('the later created run stays even when its id is lower', () => {
  const runs = [run(9, 10, 'main', '2026-11-29T01:00:00Z'), run(7, 10, 'main', '2026-11-29T05:00:00Z')];
  assert.deepEqual(deletable(runs), [9]);
});

test('a running or waiting run is never deleted', () => {
  const runs = [
    run(1, 10, 'main', '2026-11-01T00:00:00Z', 'in_progress'),
    run(2, 10, 'main', '2026-11-02T00:00:00Z'),
    run(3, 10, 'main', '2026-11-03T00:00:00Z', 'waiting'),
    run(4, 10, 'main', '2026-11-04T00:00:00Z', 'queued'),
  ];
  assert.deepEqual(deletable(runs), []);
});

test('real release and publish runs are never deleted, however old; their skipped ones are', () => {
  /** @param {number} id @param {string} file */
  const at = (id, file, conclusion = 'failure') => ({
    ...run(id, id, 'main', '2026-08-01T00:00:00Z', 'completed', conclusion),
    path: `.github/workflows/${file}`,
  });
  const runs = [
    at(1, 'android-release.yml'),
    at(2, 'android-signing.yml'),
    at(3, 'android-tag.yml'),
    at(4, 'docker-publish.yml'),
    at(5, 'android-release.yml', 'skipped'),
    { ...at(6, 'android-attestation.yml'), path: '.github/workflows/android-attestation.yml@refs/heads/main' },
    at(7, 'web-ci.yml'),
    at(8, 'security.yml'),
  ];
  assert.deepEqual(deletable(runs).sort(), [5, 7, 8]);
});

test("an open pull request's head keeps its newest successful run per workflow and event", () => {
  const runs = [
    run(1, 10, 'feature', '2026-11-29T06:00:00Z', 'completed', 'success', 'push', 'head'),
    run(2, 10, 'feature', '2026-11-29T06:00:01Z', 'completed', 'success', 'pull_request', 'head'),
    run(3, 10, 'other', '2026-11-29T07:00:00Z', 'completed', 'success', 'pull_request', 'other-head'),
    run(4, 10, 'feature', '2026-11-29T05:00:00Z', 'completed', 'success', 'push', 'old-head'),
  ];
  assert.deepEqual(deletableAt(runs, Date.parse('2026-11-29T12:00:00Z'), new Set(['head'])).sort(), [4]);
  assert.deepEqual(deletable(runs).sort(), [1, 4], 'without open pull requests only pull request runs stay');
});

test("a pull request's finished runs stay 90 days; cancelled and skipped ones do not", () => {
  const pr = (/** @type {number} */ id, /** @type {string} */ day, conclusion = 'success') =>
    run(id, 10, 'feature', `${day}T06:00:00Z`, 'completed', conclusion, 'pull_request');
  const runs = [
    run(1, 10, 'main', '2026-11-29T08:00:00Z'),
    pr(2, '2026-09-01'),
    pr(3, '2026-09-01', 'failure'),
    pr(4, '2026-08-31'),
    pr(5, '2026-11-20', 'cancelled'),
    pr(6, '2026-11-29', 'skipped'),
  ];
  assert.deepEqual(deletable(runs).sort(), [4, 5, 6]);
});
