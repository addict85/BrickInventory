/**
 * The opaque-field check of `npm run contract` (scripts/generate/contract-opaque.js) on planted documents: a
 * `z.unknown()` field, an array of unknown and a bare record are named with where they stand; a loose
 * object's `additionalProperties: {}` is not; an allowed place passes, also through a `*` route, and an
 * allowed place that no longer occurs is named.
 *
 * Counter-checks (seen 15.12.2026, each on its own):
 *   A  `opaque()` always false → red: “an unknown field, an array of unknown and a bare record are named”
 *   B  the `!node.properties` condition dropped → red: “a loose object is not opaque”
 *   C  the stale-entry list removed from the result → red: “an allowed place passes …”
 *   D  the `*` route branch in coveredBy() removed → red: the same test
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { opaqueViolations } = require('../../scripts/generate/contract-opaque.js');

/** @param {Record<string, unknown>} schema */
const doc = schema => ({
  paths: {
    '/api/v2/things': {
      get: { responses: { 200: { content: { 'application/json': { schema } } } } },
      post: { requestBody: { content: { 'application/json': { schema } } } },
    },
  },
});

test('an unknown field, an array of unknown and a bare record are named', () => {
  const found = opaqueViolations(
    doc({
      properties: {
        missing: {},
        rows: { type: 'array', items: {} },
        map: { type: 'object', additionalProperties: {} },
        fine: { type: 'integer' },
      },
    }),
    {},
  );
  assert.deepEqual(found.sort(), [
    'GET /api/v2/things map.* accepts anything (z.unknown()): give it a schema',
    'GET /api/v2/things missing accepts anything (z.unknown()): give it a schema',
    'GET /api/v2/things rows.[] accepts anything (z.unknown()): give it a schema',
    'POST /api/v2/things requestBody.map.* accepts anything (z.unknown()): give it a schema',
    'POST /api/v2/things requestBody.missing accepts anything (z.unknown()): give it a schema',
    'POST /api/v2/things requestBody.rows.[] accepts anything (z.unknown()): give it a schema',
  ]);
});

test('a loose object is not opaque', () => {
  const loose = { type: 'object', properties: { a: { type: 'string' } }, additionalProperties: {} };
  assert.deepEqual(opaqueViolations(doc({ properties: { item: loose } }), {}), []);
});

test('an allowed place passes, also through a * route; one that no longer occurs is named', () => {
  const allowed = { '* requestBody.passkey.*': 'webauthn', 'GET /api/v2/things gone': 'stale' };
  const passkey = { type: 'object', additionalProperties: {} };
  assert.deepEqual(opaqueViolations(doc({ properties: { passkey } }), allowed).sort(), [
    'GET /api/v2/things gone is allowed in scripts/generate/contract-opaque.js but no longer opaque',
    'GET /api/v2/things passkey.* accepts anything (z.unknown()): give it a schema',
  ]);
});
