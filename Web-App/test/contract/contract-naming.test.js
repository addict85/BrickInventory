/**
 * The naming check of `npm run contract` (scripts/generate/contract-naming.js) on planted documents: a
 * camelCase field is named with where it stands, a deprecated one and an allowed one pass, and an
 * allowed name that no longer occurs is named too.
 *
 * Counter-checks (seen 02.12.2026, each on its own):
 *   A  the `!field?.deprecated` condition removed → red: “a deprecated field passes”
 *   B  the stale-entry list removed from the result → red: “an allowed name passes; one that no longer occurs is named”
 *   C  SNAKE widened to /^[A-Za-z0-9_]+$/ → red: “a camelCase field is named”
 *   D  (11.12.2026) the `key === 'enum'` branch removed → red: “a German enum value is named, an allowed
 *      one passes”
 *   E  (11.12.2026) the stale list of allowed values removed → red: the same test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { namingViolations } = require('../../scripts/generate/contract-naming.js');

/** @param {Record<string, unknown>} properties */
const doc = properties => ({
  paths: {
    '/api/v2/things': { get: { responses: { 200: { content: { 'application/json': { schema: { properties } } } } } } },
  },
  components: { schemas: { Nested: { properties: { items: { items: { properties } } } } } },
});

test('a camelCase field is named with where it stands', () => {
  assert.deepEqual(namingViolations(doc({ set_number: {}, lastRun: {} }), {}, {}), [
    'lastRun is not snake_case (GET /api/v2/things, Nested)',
  ]);
});

test('a deprecated field passes', () => {
  assert.deepEqual(namingViolations(doc({ isAdmin: { deprecated: true } }), {}, {}), []);
});

test('an allowed name passes; one that no longer occurs is named', () => {
  assert.deepEqual(namingViolations(doc({ jobId: {} }), { jobId: 'app', gone: 'app' }, {}), [
    'gone is allowed in scripts/generate/contract-naming.js but no longer in the contract',
  ]);
});

test('a German enum value is named, an allowed one passes', () => {
  const values = { confidence: { enum: ['mapped', 'zuordnung_unbekannt'] }, type: { enum: ['set', 'teil'] } };
  assert.deepEqual(namingViolations(doc(values), {}, { teil: 'app', figur: 'app' }), [
    'enum value zuordnung_unbekannt is German (GET /api/v2/things, Nested)',
    'enum value figur is allowed in scripts/generate/contract-naming.js but no longer in the contract',
  ]);
});
