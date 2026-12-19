/**
 * The guest page's route table of `npm run contract` (scripts/generate/contract-guest-routes.js) on planted
 * contracts: a guest route maps the owner's path with its placeholders and query fields, an owner route a
 * mapped pattern would catch is refused before it, and a line that names no owner route or other
 * placeholders stops the run.
 *
 * Counter-checks (seen 15.12.2026, each on its own):
 *   A  the owner-key check in create() removed → red: “a line without an owner route … stops the run”
 *   B  the placeholder comparison removed → red: the same test (the placeholder line missing)
 *   C  the refusal rows (overlap) removed → red: “an owner route a pattern would catch is refused first”
 *   D  the sort removed → red: the same test (household-members after :setNumber)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { create } = require('../../scripts/generate/contract-guest-routes.js');

/** @param {...string} keys */
const shape = (...keys) => ({ shape: Object.fromEntries(keys.map(k => [k, {}])) });

test('a guest route maps the owner path with its placeholders and query fields', () => {
  assert.deepEqual(
    create(
      {
        'GET /api/v2/parts/:partNumber/:colorId/sets': {},
        'GET /api/v2/share/parts/:partNumber/:colorId': {},
        'GET /api/v2/wanted': {},
        'GET /api/v2/share/wanted': { query: shape('search', 'page') },
        'GET /api/v2/catalog/sets': {},
      },
      {
        'GET /api/v2/share/parts/:partNumber/:colorId': 'GET /api/v2/parts/:partNumber/:colorId/sets',
        'GET /api/v2/share/wanted': 'GET /api/v2/wanted',
      },
    ),
    [
      ['/v2/parts/:partNumber/:colorId/sets', '/v2/share/parts/:partNumber/:colorId', []],
      ['/v2/wanted', '/v2/share/wanted', ['search', 'page']],
    ],
  );
});

test('an owner route a pattern would catch is refused first', () => {
  assert.deepEqual(
    create(
      {
        'GET /api/v2/sets/:setNumber': {},
        'GET /api/v2/sets/household-members': {},
        'GET /api/v2/sets/info/:setNumber': {},
        'GET /api/v2/share/sets/:setNumber': {},
      },
      { 'GET /api/v2/share/sets/:setNumber': 'GET /api/v2/sets/:setNumber' },
    ),
    [
      ['/v2/sets/household-members', null, []],
      ['/v2/sets/:setNumber', '/v2/share/sets/:setNumber', []],
    ],
  );
});

test('a line without an owner route, or with other placeholders, stops the run', () => {
  assert.throws(
    () =>
      create(
        { 'GET /api/v2/sets/:setNumber': {}, 'GET /api/v2/share/sets': {}, 'GET /api/v2/share/sets/:id': {} },
        {
          'GET /api/v2/share/sets': 'GET /api/v2/collection',
          'GET /api/v2/share/sets/:id': 'GET /api/v2/sets/:setNumber',
        },
      ),
    /** @param {any} e */ e =>
      /GET \/api\/v2\/share\/sets: names no owner GET route/.test(e.message) &&
      /GET \/api\/v2\/share\/sets\/:id: placeholders differ/.test(e.message),
  );
});
