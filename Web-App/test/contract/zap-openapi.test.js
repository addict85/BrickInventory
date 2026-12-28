'use strict';

/**
 * The API description the signed-in ZAP scan works through (.github/scripts/zap-openapi.js): the
 * real docs/openapi-v2.json, pointed at the run's server, without the operations that would end
 * the scan's own sign-in — and nothing else missing.
 *
 * Counter-checks (measured 01.12.2026, each alone):
 *   A  the filter in forScan() removed (every operation kept) → red “logout, rotation and token
 *      deletion are left out”
 *   B  `servers` not set → red “the scan goes to the run's server”
 *   C  `uploads` in PARTS answers false for every operation → red “every upload is scanned on its own”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { forScan, SKIPPED } = require(path.join(__dirname, '..', '..', '..', '.github', 'scripts', 'zap-openapi.js'));
const SPEC = require(path.join(__dirname, '..', '..', 'docs', 'openapi-v2.json'));
const ops = (/** @type {{ paths: Record<string, object> }} */ spec) =>
  Object.entries(spec.paths).flatMap(([route, o]) => Object.keys(o).map(m => `${m.toUpperCase()} ${route}`));

const uploads = forScan(SPEC, 'http://localhost:3000', 'uploads');
const rest = forScan(SPEC, 'http://localhost:3000', 'rest');
const scannedOps = [...ops(rest), ...ops(uploads)];

test('every skipped operation exists in the API description', () => {
  // A renamed route would otherwise slip into the scan and end its token unnoticed.
  for (const [m, r] of SKIPPED) assert.ok(SPEC.paths[r]?.[m], `${m.toUpperCase()} ${r} is not in the description`);
});

test('logout, rotation and token deletion are left out, nothing else', () => {
  const gone = ops(SPEC).filter(o => !scannedOps.includes(o));
  assert.deepEqual(gone.sort(), [
    'DELETE /api/v2/settings/tokens/{tokenId}',
    'POST /api/v2/auth/logout',
    'POST /api/v2/auth/rotate-token',
  ]);
  assert.ok(scannedOps.includes('GET /api/v2/settings/tokens'));
  assert.ok(scannedOps.length > 100, `only ${scannedOps.length} operations`);
});

test('every upload is scanned on its own, and no operation twice', () => {
  // In parallel an account's second upload gets 429, which ZAP reports as an injection.
  assert.ok(ops(uploads).includes('POST /api/v2/minifigs/import/csv'));
  assert.ok(ops(rest).includes('GET /api/v2/minifigs'));
  assert.equal(new Set(scannedOps).size, scannedOps.length);
});

test("the scan goes to the run's server", () => {
  for (const part of [rest, uploads]) {
    assert.deepEqual(part.servers, [{ url: 'http://localhost:3000' }]);
    assert.equal(part.openapi, SPEC.openapi);
  }
});
