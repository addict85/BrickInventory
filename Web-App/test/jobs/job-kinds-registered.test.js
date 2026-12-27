/**
 * Every job kind a scope declares (JobPayloads) is registered after buildServices():
 * otherwise the queue would accept it and no worker would ever execute it.
 *
 * Counter-checks (measured 15.11.2026, each alone):
 *   A  in startup/wiring.ts `...d.parts.jobKinds(),` deleted → red: buildServices throws
 *      JobKindNotRegistered (“job kinds not registered: catalog_followup”), both tests red
 *   B  `brickset` deleted in DECLARED_KINDS → red in `npm run typecheck` (Property 'brickset'
 *      is missing) and here: “registered is exactly what is declared”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire, testServices } = require('../helpers/sources');

const _req = buildAndRequire();
const { DECLARED_KINDS } = _req('startup/jobKinds.js');

test('exactly what is declared is registered', () => {
  const registered = testServices()
    .jobQueue.registeredKinds()
    .map((/** @type {{ kind: unknown }} */ a) => a.kind)
    .sort();
  assert.ok(registered.length > 15, `only ${registered.length} kinds registered — does the wiring still work?`);
  assert.deepEqual(registered, Object.keys(DECLARED_KINDS).sort());
});

test('the Brickset resubmission registers its kind with payload, the run is provided by the catalog', async () => {
  const brickset = testServices()
    .jobQueue.registeredKinds()
    .find((/** @type {{ kind: string; }} */ a) => a.kind === 'brickset');
  assert.ok(brickset?.exclusive, 'brickset is registered as exclusive');
  assert.equal(brickset.payload.safeParse({ set_number: '10001-1', versuch: 2 }).success, true);
  assert.equal(brickset.payload.safeParse({ set_number: '' }).success, false);
  assert.equal(typeof brickset.run, 'function');
});
