/**
 * The bundle (dist/public/js/app.bundle.js) is a product: not in git, but
 * freshly built wherever it is needed (placeBundleSafe()); the CI build step checks it is not in git.
 *
 * Counter-checks (measured on 08.11.2026):
 *   - in placeBundleSafe() the staleness check replaced by `true` (never
 *     build) → red in the second test: “missing bundle is built”.
 *   - replaced by `false` (always build) → red in the second test (the
 *     fresh bundle is touched).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { placeBundleSafe } = require('../../scripts/build-frontend');

test('a missing or outdated bundle is built, a fresh one is not touched', { timeout: 60_000 }, t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'buendel-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const target = path.join(dir, 'app.bundle.js');

  assert.equal(placeBundleSafe(target), true, 'a missing bundle is built');
  const size = fs.statSync(target).size;
  assert.ok(size > 100_000, `only ${size} bytes built — does the build still work?`);
  assert.equal(spawnSync(process.execPath, ['--check', target]).status, 0, 'the built bundle is valid JavaScript');
  assert.deepEqual(fs.readdirSync(dir), ['app.bundle.js'], 'no intermediate file is left behind');

  const mtime = fs.statSync(target).mtimeMs;
  assert.equal(placeBundleSafe(target), false, 'a fresh bundle stays untouched');
  assert.equal(fs.statSync(target).mtimeMs, mtime);

  // A second file never checked before: writing after checking the same file is a file system race.
  const previous = path.join(dir, 'alt.bundle.js');
  fs.writeFileSync(previous, 'veraltet');
  fs.utimesSync(previous, 1, 1);
  assert.equal(placeBundleSafe(previous), true, 'an outdated bundle is rebuilt');
  assert.equal(fs.statSync(previous).size, size, 'and matches the fresh build');
});
