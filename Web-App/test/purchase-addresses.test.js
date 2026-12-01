/**
 * The two purchase addresses on the set detail: BrickLink and price comparison.
 *
 * Counter-check (09.11.2026): suchUrl() without encodeURIComponent → red: “the search address masks what goes in”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const P = require('./helpers/sources').buildAndRequire()('src/catalog/priceComparison.js');

test('the search address masks what goes in', () => {
  const u = P.suchUrl('LEGO 75192 Millennium Falcon');
  assert.match(u, /^https:\/\/www\.toppreise\.ch\/produktsuche\?q=/);
  assert.ok(!u.includes(' '), 'spaces are not escaped — the address breaks');
  assert.ok(u.includes('Millennium'), 'The search term got lost on the way');
});

test('empty stays empty — and is therefore NOT a button', () => {
  // An empty string is the statement „there is no address for this".
  // The UIs then hide the button instead of leading to a search for
  // nothing.
  for (const raw of ['', '   ', null, undefined]) {
    assert.equal(P.suchUrl(raw), '', `${JSON.stringify(raw)} yielded an address`);
    assert.equal(P.forSet(raw), '', `${JSON.stringify(raw)} yielded a set address`);
  }
});

test('the variant is dropped, the name is added', () => {
  // „-1" is a Rebrickable peculiarity and stands on no packaging; a
  // price comparison site finds nothing with it. The name, on the other hand, is exactly what
  // is searched for there.
  const withIt = decodeURIComponent(P.forSet('75192-1', 'Millennium Falcon'));
  assert.ok(withIt.includes('75192 '), `The number is missing or still carries the variant: ${withIt}`);
  assert.ok(!withIt.includes('75192-1'), 'The variant „-1" is still in it');
  assert.ok(withIt.includes('Millennium Falcon'), 'The name is missing');
  assert.ok(withIt.includes('LEGO'), 'Without „LEGO" the comparison site finds too much unrelated stuff');

  // Without a name the number remains — better than nothing.
  const without = decodeURIComponent(P.forSet('10276-1', null));
  assert.ok(without.includes('10276'), without);
});
