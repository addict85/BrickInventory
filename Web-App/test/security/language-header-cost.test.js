/**
 * Every request may name its languages, before any login: reading that header must stay cheap whatever it holds.
 *
 * Counter-check:
 *   A  blanks and semicolon in one expression for split() again → red: “a header full of blanks costs no time” (seconds)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildAndRequire } = require('../helpers/sources');
const { responseLanguage } = buildAndRequire()('src/infra/errorTexts.js');

const asked = (/** @type {string} */ value) => responseLanguage({ headers: { 'accept-language': value } });

test('blanks around the weight do not matter', () => {
  assert.equal(asked('de ; q=0.2 ,  fr ;q=0.9'), 'fr');
});

// Far longer than Node lets a header be, so that quadratic time takes seconds and linear time none on any machine.
test('a header full of blanks costs no time', () => {
  const start = performance.now();
  assert.equal(asked(`it${' '.repeat(200_000)}x`), 'en');
  assert.ok(performance.now() - start < 1000, `${Math.round(performance.now() - start)} ms`);
});
