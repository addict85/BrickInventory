/**
 * dist/version.json of two builds of one commit is the same file when SOURCE_DATE_EPOCH is set (docker-publish.yml
 * sets the commit time): the image digest then depends on the source, not on the clock.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  buildTime() returning `new Date().toISOString()` again → red “with SOURCE_DATE_EPOCH the build time is the commit time”
 * Counter-checks (planned, verify in test phase):
 *   B  the `epoch > 0` guard dropped → red “without it the clock counts” (1970 instead of now for an empty value)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeVersion } = require('../../scripts/version.js');

/** @param {import('node:test').TestContext} t @param {string | undefined} epoch */
function built(t, epoch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-version-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const before = process.env.SOURCE_DATE_EPOCH;
  if (epoch === undefined) delete process.env.SOURCE_DATE_EPOCH;
  else process.env.SOURCE_DATE_EPOCH = epoch;
  try {
    writeVersion(dir, 'sha-1a2b3c4');
  } finally {
    if (before === undefined) delete process.env.SOURCE_DATE_EPOCH;
    else process.env.SOURCE_DATE_EPOCH = before;
  }
  return JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8')).built;
}

test('with SOURCE_DATE_EPOCH the build time is the commit time', t => {
  assert.equal(built(t, '1766361600'), '2025-12-22T00:00:00.000Z');
  assert.equal(built(t, '1766361600'), built(t, '1766361600'));
});

test('without it the clock counts', t => {
  for (const epoch of [undefined, '', 'x']) {
    const at = Date.parse(built(t, epoch));
    assert.ok(Math.abs(at - Date.now()) < 60_000, `${epoch}: ${new Date(at).toISOString()}`);
  }
});
