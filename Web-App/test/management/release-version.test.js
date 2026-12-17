/**
 * The login page names a release number only (releaseVersion in src/infra/appVersion.ts): a commit hash
 * or a build after a tag means nothing to someone signing in; the "More" page shows the full build.
 *
 * Counter-checks (17.12.2026, intended):
 *   A  releaseVersion() returning its input unchanged → red: “a hash is no release” and
 *      “a build after a tag is no release”
 *   B  the `v?` prefix dropped from the pattern → red: “a tag names its release”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { releaseVersion } = require('../helpers/sources').buildAndRequire()('src/infra/appVersion.js');

test('a tag names its release', () => {
  assert.equal(releaseVersion('v1.4.0'), '1.4.0');
  assert.equal(releaseVersion('2.0.1'), '2.0.1');
  assert.equal(releaseVersion('1.5.0-rc.1'), '1.5.0-rc.1');
});

test('a hash is no release', () => {
  assert.equal(releaseVersion('21a9e593'), null);
  assert.equal(releaseVersion('21a9e593-dirty'), null);
});

test('a build after a tag is no release', () => {
  assert.equal(releaseVersion('v1.4.0-3-g21a9e593'), null);
});
