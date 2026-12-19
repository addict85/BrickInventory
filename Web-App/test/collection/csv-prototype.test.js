/**
 * A CSV header must not hit the prototype chain — checked on the import's reader
 * (csvReadIn in src/contract/csvFormat.ts), not on a copy of its settings.
 *
 * Counter-checks (09.11.2026):
 *   A  in csvReadIn() back to `columns: true` → red: “a column __proto__ …” and “constructor and prototype are discarded too”
 *   B  the filter discards every column → red, all three; “ordinary columns stay untouched” names the reason
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { csvReadIn } = require('../helpers/sources').buildAndRequire()('src/contract/csvFormat.js');
const readIn = async (/** @type {string} */ csv) => (await csvReadIn(csv)).records;

test('a column __proto__ does not end up in the prototype chain', async () => {
  const prior = /** @type {any} */ (Object.prototype).polluted;
  const records = await readIn('set_number,__proto__\n10497-1,{"polluted":true}\n');
  assert.equal(records.length, 1);
  assert.equal(records[0].set_number, '10497-1', 'The real column gets lost — the filter reaches too far');
  assert.equal(
    /** @type {any} */ (Object.prototype).polluted,
    prior,
    'Object.prototype was changed — the header row hit the chain',
  );
  assert.ok(!Object.hasOwn(records[0], '__proto__'), 'The record carries a __proto__ key');
});

test('constructor and prototype are discarded too', async () => {
  for (const name of ['constructor', 'prototype']) {
    const r = await readIn(`set_number,${name}\n10497-1,x\n`);
    assert.equal(r[0].set_number, '10497-1');
    assert.ok(!Object.hasOwn(r[0], name), `The column "${name}" ended up in the record`);
  }
});

test('ordinary columns stay untouched', async () => {
  // A filter that discards EVERYTHING would also pass the two rules above.
  const r = await readIn('set_number,quantity,note\n10497-1,2,Geschenk\n');
  assert.deepEqual(
    r.map((/** @type {object} */ row) => ({ ...row })),
    [{ set_number: '10497-1', quantity: '2', note: 'Geschenk' }],
  );
});
