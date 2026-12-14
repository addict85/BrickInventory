/**
 * Mandatory fields are mandatory in the contract (src/contract/input.ts requiredText), not by a `?? ''`
 * in the route: a missing or blank value fails in the schema with the code the service raised for it
 * before, so web page and app see the same status. Older apps that send the set number as a number
 * still get through.
 *
 * Counter-checks (14.12.2026, each alone):
 *   A  NewSet.set_number back to `z.union([z.string().max(64), z.number()]).optional()` → red: “a set
 *      needs its number” (the empty object passes)
 *   B  linkToken() back to `z.string().max(n).optional()` → red: “a mail link needs its token”
 *   C  requiredText without trim → red: “a set needs its number” (blank number passes)
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const _req = require('../helpers/sources').buildAndRequire();
const { routeFor } = _req('src/contract/index.js');
const { parsedInput } = _req('src/contract/input.js');

/** The error code the contract raises for `body` on `key`, or 'ok'. @param {string} key @param {unknown} body */
function codeFor(key, body) {
  try {
    parsedInput(routeFor(key).input, body);
    return 'ok';
  } catch (e) {
    return `${/** @type {any} */ (e).kind}:${/** @type {any} */ (e).code}`;
  }
}

test('a set needs its number', () => {
  for (const body of [{}, { set_number: '' }, { set_number: '   ' }, { set_number: null }])
    assert.equal(codeFor('POST /api/v2/sets', body), 'invalid:set_number_required', JSON.stringify(body));
  assert.equal(codeFor('POST /api/v2/sets/add-stream', {}), 'invalid:set_number_required');
  assert.equal(parsedInput(routeFor('POST /api/v2/sets').input, { set_number: 10294 }).set_number, '10294');
  assert.equal(parsedInput(routeFor('POST /api/v2/sets').input, { set_number: ' 10294-1 ' }).set_number, '10294-1');
});

test('a mail link needs its token', () => {
  for (const key of [
    'POST /api/v2/auth/cancel-takeover',
    'POST /api/v2/auth/email-not-me',
    'POST /api/v2/auth/lock-account',
  ])
    assert.equal(codeFor(key, {}), 'conflict:cancel_link_invalid', key);
  assert.equal(codeFor('POST /api/v2/auth/approve-login', { token: '' }), 'conflict:approval_link_invalid');
  assert.equal(
    codeFor('POST /api/v2/auth/cancel-takeover', { token: 'x'.repeat(201) }),
    'conflict:cancel_link_invalid',
  );
  assert.equal(codeFor('POST /api/v2/auth/cancel-takeover', { token: 'abc' }), 'ok');
});

test('the admin probes need their target', () => {
  assert.equal(codeFor('POST /api/v2/admin/price-probe', { live: true }), 'invalid:set_parameter_missing');
  assert.equal(codeFor('POST /api/v2/admin/img-probe', {}), 'invalid:url_missing_https');
});
