'use strict';

/**
 * Which Actions runs the cleanup (.github/scripts/old-runs.js) deletes.
 *
 * Counter-checks (measured 28.11.2026, each individually):
 *   `if (r.status !== 'completed') continue;` removed and the final filter on status dropped
 *     → red „a running or waiting run is never deleted“
 *   key without head_branch → red „the newest run per workflow and branch stays“ (the tag's
 *     green build is deleted)
 *   newest chosen by id only, created_at ignored → red „the later created run stays …“
 *   key without event → red „a pull-request run does not push out the push run of its branch“
 *   skipped runs allowed as the newest → red „a skipped run does not push out the last real one“
 *
 * Counter-check (measured 29.11.2026): the `released` line in deletable() replaced by
 *   `new Set()` → red „the security run of a tagged commit stays after main moves on“
 * Counter-check (measured 29.11.2026): `|| tooOld(r)` removed → red „every finished run older
 *   than seven days goes …“ (only [1] instead of [1, 2, 3])
 * Counter-check (measured 01.12.2026): `!kept(r) &&` removed in deletable() → red „release and
 *   security runs are never deleted …“ (all of [1, 2, 3, 4, 5, 6, 7] instead of [7])
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { deletable: deletableAt } = require(path.join(__dirname, '..', '..', '.github', 'scripts', 'old-runs.js'));

// The older cases are about which run stays; they are judged on a day close to their runs.
const deletable = (runs, now = '2026-11-30T00:00:00Z') => deletableAt(runs, Date.parse(now));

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

test('the newest run per workflow and branch stays, older finished ones go', () => {
  const runs = [
    run(1, 10, 'main', '2026-11-01T00:00:00Z'),
    run(2, 10, 'main', '2026-11-02T00:00:00Z'),
    run(3, 10, 'android-v2026.11.27.6', '2026-11-01T12:00:00Z'),
    run(4, 20, 'main', '2026-11-01T00:00:00Z'),
    run(5, 20, 'main', '2026-11-03T00:00:00Z'),
  ];
  assert.deepEqual(deletable(runs, '2026-11-05T00:00:00Z').sort(), [1, 4]);
});

test('a running or waiting run is never deleted', () => {
  const runs = [
    run(1, 10, 'main', '2026-11-01T00:00:00Z', 'in_progress'),
    run(2, 10, 'main', '2026-11-02T00:00:00Z'),
    run(3, 10, 'main', '2026-11-03T00:00:00Z', 'waiting'),
    run(4, 10, 'main', '2026-11-04T00:00:00Z', 'queued'),
  ];
  assert.deepEqual(deletable(runs, '2026-11-05T00:00:00Z'), []);
});

test('the later created run stays even when its id is lower', () => {
  const runs = [run(9, 10, 'main', '2026-11-01T00:00:00Z'), run(7, 10, 'main', '2026-11-05T00:00:00Z')];
  assert.deepEqual(deletable(runs, '2026-11-06T00:00:00Z'), [9]);
});

test('a skipped run does not push out the last real one', () => {
  const runs = [
    run(1, 30, 'main', '2026-11-28T06:12:49Z'),
    run(2, 30, 'main', '2026-11-28T07:00:00Z', 'completed', 'skipped'),
    run(3, 30, 'main', '2026-11-28T07:30:00Z', 'completed', 'skipped'),
  ];
  assert.deepEqual(deletable(runs).sort(), [2, 3]);
});

test('a pull-request run does not push out the push run of its branch', () => {
  const runs = [
    run(1, 10, 'feature', '2026-11-28T09:00:00Z', 'completed', 'failure', 'push'),
    run(2, 10, 'feature', '2026-11-28T09:01:00Z', 'completed', 'success', 'pull_request'),
  ];
  assert.deepEqual(deletable(runs), []);
});

test('the security run of a tagged commit stays after main moves on', () => {
  const runs = [
    run(1, 40, 'main', '2026-11-29T08:44:00Z', 'completed', 'success', 'push', 'tagged'),
    run(2, 10, 'android-v2026.11.29', '2026-11-29T08:46:00Z', 'completed', 'success', 'push', 'tagged'),
    run(3, 40, 'main', '2026-11-29T09:29:00Z', 'completed', 'success', 'push', 'later'),
    run(4, 40, 'main', '2026-11-29T07:00:00Z', 'completed', 'success', 'push', 'untagged'),
  ];
  assert.deepEqual(deletable(runs), [4]);
});

test('every finished run older than seven days goes, whatever it is; running ones stay', () => {
  const runs = [
    run(1, 10, 'main', '2026-11-20T00:00:00Z'),
    run(2, 10, 'main', '2026-11-21T00:00:00Z'),
    run(3, 20, 'android-v2026.11.21', '2026-11-21T00:00:00Z'),
    run(4, 30, 'main', '2026-11-20T00:00:00Z', 'in_progress'),
    run(5, 40, 'main', '2026-11-28T00:00:00Z'),
  ];
  assert.deepEqual(deletable(runs, '2026-11-29T12:00:00Z').sort(), [1, 2, 3]);
});

test('release and security runs are never deleted, however old', () => {
  const at = (id, file) => ({ ...run(id, id, 'main', '2026-08-01T00:00:00Z'), path: `.github/workflows/${file}` });
  const runs = [
    at(1, 'android-release.yml'),
    at(2, 'android-signing.yml'),
    at(3, 'android-tag.yml'),
    at(4, 'docker-publish.yml'),
    at(5, 'security.yml'),
    { ...at(6, 'android-attestation.yml'), path: '.github/workflows/android-attestation.yml@refs/heads/main' },
    at(7, 'web-ci.yml'),
  ];
  assert.deepEqual(deletable(runs, '2026-11-29T12:00:00Z'), [7]);
});
