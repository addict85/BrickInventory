/**
 * The size budget of the delivered page and bundles (scripts/checks/check-bundle-size.js, part of npm run
 * lint) fails as soon as one entry outgrows it or has no budget at all.
 *
 * Counter-checks (12.12.2026, each alone):
 *   A  in overBudget() (check-bundle-size.js) the size comparison `v > …` replaced by `false` → red:
 *      “a budget of one byte fails every entry”
 *   B  the fallback for a missing entry `budget[k] ?? 0` changed to `?? Infinity` → red: “an entry
 *      without a budget fails”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'checks', 'check-bundle-size.js');
const ENTRIES = [
  'page',
  'startupJs',
  'signedOutJs',
  'largestChunk',
  'localeRest',
  'shareBundle',
  'guestViewer',
  'styles',
  'largestLocale',
];

/** Runs the check against a budget file with these entries. @param {Record<string, number>} budget */
function check(budget) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'budget-')), 'budget.json');
  fs.writeFileSync(file, JSON.stringify(budget));
  try {
    return spawnSync(process.execPath, [SCRIPT, '--budget', file], { encoding: 'utf8' });
  } finally {
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  }
}

test('a budget of one byte fails every entry', { timeout: 60_000 }, () => {
  const r = check(Object.fromEntries(ENTRIES.map(k => [k, 1])));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const named = /over budget or without one: ([^(]+)/.exec(r.stderr)?.[1]?.trim().split(', ');
  assert.deepEqual(named?.sort(), [...ENTRIES].sort());
});

test('an entry without a budget fails', { timeout: 60_000 }, () => {
  const r = check(Object.fromEntries(ENTRIES.filter(k => k !== 'page').map(k => [k, 1e9])));
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /over budget or without one: page \(/);
});
