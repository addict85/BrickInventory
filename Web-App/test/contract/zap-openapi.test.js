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
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { forScan, SKIPPED } = require(path.join(__dirname, '..', '..', '..', '.github', 'scripts', 'zap-openapi.js'));
const SPEC = require(path.join(__dirname, '..', '..', 'docs', 'openapi-v2.json'));
const ops = (/** @type {{ paths: Record<string, object> }} */ spec) =>
  Object.entries(spec.paths).flatMap(([route, o]) => Object.keys(o).map(m => `${m.toUpperCase()} ${route}`));

const scanned = forScan(SPEC, 'http://localhost:3000');

test('every skipped operation exists in the API description', () => {
  // A renamed route would otherwise slip into the scan and end its token unnoticed.
  for (const [m, r] of SKIPPED) assert.ok(SPEC.paths[r]?.[m], `${m.toUpperCase()} ${r} is not in the description`);
});

test('logout, rotation and token deletion are left out, nothing else', () => {
  const gone = ops(SPEC).filter(o => !ops(scanned).includes(o));
  assert.deepEqual(gone.sort(), [
    'DELETE /api/v2/settings/tokens/{tokenId}',
    'POST /api/v2/auth/logout',
    'POST /api/v2/auth/rotate-token',
  ]);
  assert.ok(ops(scanned).includes('GET /api/v2/settings/tokens'));
  assert.ok(ops(scanned).length > 100, `only ${ops(scanned).length} operations`);
});

test("the scan goes to the run's server", () => {
  assert.deepEqual(scanned.servers, [{ url: 'http://localhost:3000' }]);
  assert.equal(scanned.openapi, SPEC.openapi);
});
