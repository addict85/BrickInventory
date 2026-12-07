'use strict';

/**
 * Which Actions runs the cleanup (.github/scripts/old-runs.js) deletes: per workflow the newest
 * successful run stays, a failed one a day, a tag's newest build seven days.
 *
 * Counter-checks (measured 07.12.2026, each alone):
 *   A  `r.conclusion !== 'success'` dropped from the loop → red „a newer failed run does not push out …“
 *      and „a failed or cancelled run stays one day …“
 *   B  `latest.has(r.id) ||` removed → red „only the newest successful run …“ (run 4 deleted too)
 *   C  FAILED_MAX_AGE_MS check removed (failed runs always deletable) → red „a failed run stays one day …“
 *   D  the tagBuild line removed from stays → red „a tag's newest successful build stays seven days …“
 *   E  `r.status === 'completed' &&` removed → red „a running or waiting run is never deleted“
 *   F  `!kept(r) &&` removed → red „release and security runs are never deleted …“
 *   H  the `head_branch === 'main'` line removed → red „main's newest successful run stays …“ (run 1 deleted too)
 *   G  newest chosen by id only, created_at ignored → red „the later created run stays …“
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { deletable: deletableAt } = require(path.join(__dirname, '..', '..', '.github', 'scripts', 'old-runs.js'));

const deletable = (runs, now = '2026-11-29T12:00:00Z') => deletableAt(runs, Date.parse(now));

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
    run(2, 10, 'feature', '2026-11-29T07:00:00Z', 'completed', 'success', 'pull_request'),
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

test('a failed or cancelled run stays one day, then goes', () => {
  const runs = [
    run(1, 10, 'main', '2026-11-29T06:00:00Z'),
    run(2, 10, 'main', '2026-11-29T08:00:00Z', 'completed', 'failure'),
    run(3, 10, 'main', '2026-11-28T06:00:00Z', 'completed', 'failure'),
    run(4, 10, 'main', '2026-11-29T09:00:00Z', 'completed', 'cancelled'),
  ];
  assert.deepEqual(deletable(runs).sort(), [3]);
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

test('release and security runs are never deleted, however old', () => {
  const at = (id, file) => ({
    ...run(id, id, 'main', '2026-08-01T00:00:00Z', 'completed', 'failure'),
    path: `.github/workflows/${file}`,
  });
  const runs = [
    at(1, 'android-release.yml'),
    at(2, 'android-signing.yml'),
    at(3, 'android-tag.yml'),
    at(4, 'docker-publish.yml'),
    at(5, 'security.yml'),
    { ...at(6, 'android-attestation.yml'), path: '.github/workflows/android-attestation.yml@refs/heads/main' },
    at(7, 'web-ci.yml'),
  ];
  assert.deepEqual(deletable(runs), [7]);
});
