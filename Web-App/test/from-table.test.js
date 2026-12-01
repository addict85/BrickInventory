/**
 * Lookup tables with a key from outside: only own keys hit, everything else gives the default.
 * The counter-check is the test “the naive access FAILS with the same keys”.
 */
const test = require('node:test');
const assert = require('node:assert');

// Via buildAndRequire: a stale dist/ would otherwise check the state before the last change.
const _req = require('./helpers/sources').buildAndRequire();
const { fromTable } = _req('src/infra/validate.js');

const TABLE_NAME = { year_desc: 'rb.year DESC', name_asc: 'rb.name ASC' };

test('a known key delivers the value', () => {
  assert.strictEqual(fromTable(TABLE_NAME, 'name_asc', 'VORGABE'), 'rb.name ASC');
});

test('an unknown key delivers the default', () => {
  assert.strictEqual(fromTable(TABLE_NAME, 'gibtsnicht', 'VORGABE'), 'VORGABE');
});

test('inherited properties do NOT count as hits', () => {
  // This is the actual finding. Without hasOwnProperty the
  // Object function or Object.prototype would come back here — both truthy,
  // both landed unchecked in the SQL.
  for (const k of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty']) {
    assert.strictEqual(fromTable(TABLE_NAME, k, 'VORGABE'), 'VORGABE', `Key ${k}`);
  }
});

test('counter-check: the naive access FAILS with the same keys', () => {
  // Proves that the test above checks something and would not be green anyway.
  const naive = k => TABLE_NAME[k] || 'VORGABE';
  assert.strictEqual(naive('gibtsnicht'), 'VORGABE'); // equal here
  assert.notStrictEqual(naive('constructor'), 'VORGABE'); // NOT here
  assert.notStrictEqual(naive('__proto__'), 'VORGABE');
});

test('non-string keys are handled safely', () => {
  for (const k of [undefined, null, 42, {}, ['name_asc'], true]) {
    const r = fromTable(TABLE_NAME, k, 'VORGABE');
    // An array with a valid value may apply via einzelwert() —
    // everything else falls back to the default.
    assert.ok(r === 'VORGABE' || r === 'rb.name ASC', `Key ${JSON.stringify(k)} resulted in ${r}`);
  }
});

test('without a default undefined comes instead of an inherited value', () => {
  assert.strictEqual(fromTable(TABLE_NAME, 'constructor'), undefined);
  assert.strictEqual(fromTable(TABLE_NAME, 'name_asc'), 'rb.name ASC');
});
