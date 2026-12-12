/**
 * The dependency tree of the ZIP export (archiver) stays free of the old glob and minimatch it once
 * pulled in. The archive itself is checked through the real route in data-export-zip-db.test.js.
 *
 * Counter-check (01.11.2026): package-lock.json from e21f747 (minimatch 10.2.6) → red: “no minimatch
 * below 11.0.1 in the dependency tree”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

test('no outdated glob in the dependency tree anymore', () => {
  // The trigger. If glob 10 comes back via another library, that should
  // stand out — nobody reliably reads the warning in the install log.
  const lock = require(path.join(__dirname, '..', '..', 'package-lock.json'));
  const previous = Object.entries(lock.packages || {})
    .filter(([p, v]) => p.endsWith('node_modules/glob') && parseInt(v.version, 10) < 11)
    .map(([p, v]) => `${p}@${v.version}`);
  assert.deepEqual(
    previous,
    [],
    'A glob below version 11 is back. It counts as no longer supported. ' +
      'Whoever pulls it in is at the top of the list — either raise it there or ' +
      'set an overrides entry (until 05.10. there was one at ^13).',
  );
});

test('no minimatch below 11.0.1 in the dependency tree', () => {
  // GHSA-g3hv-75wg-m249 via archiver → readdir-glob; held by the overrides entry.
  const lock = require(path.join(__dirname, '..', '..', 'package-lock.json'));
  const versions = Object.entries(lock.packages || {})
    .filter(([p]) => p.endsWith('node_modules/minimatch'))
    .map(([p, v]) => [p, v.version.split('.').map(Number)]);
  assert.ok(versions.length > 0, 'minimatch not in the lockfile — does the search still work?');
  const previous = versions
    .filter(([, [a, b, c]]) => a < 11 || (a === 11 && b === 0 && c < 1))
    .map(([p, v]) => `${p}@${v.join('.')}`);
  assert.deepEqual(previous, []);
});
