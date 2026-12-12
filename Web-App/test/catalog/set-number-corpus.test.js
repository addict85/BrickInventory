/**
 * The SHARED corpus (shared/set-number-corpus.json): web app and Android app
 * must read the same set number. The Android side runs the same corpus in
 * SetNumberCorpusTest; each side checks its own code, neither reads the other's.
 *
 * Self-proof via minimum numbers: if the reading did not apply, the
 * loops would be empty and the test green without having checked anything.
 *
 * Counter-check: the expected first candidate of a corpus case changed → red “every case of the shared corpus …”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const _req = require('../helpers/sources').buildAndRequire();
const { setNumberCandidates } = _req('src/catalog/productTitle.js');

const ROOT = path.join(__dirname, '..', '..');
const CORPUS_FILE = path.join(ROOT, '..', 'shared', 'set-number-corpus.json');
const corpus = JSON.parse(fs.readFileSync(CORPUS_FILE, 'utf8')).cases;

test('every case of the shared corpus yields the same first candidate', () => {
  let withExpectation = 0,
    withoutCandidate = 0,
    threeDigit = 0;
  for (const [i, item] of corpus.entries()) {
    const k = setNumberCandidates(item.text, 2026);
    const actual = k[0] ?? null;
    assert.equal(
      actual,
      item.expected,
      `corpus case ${i}: ${JSON.stringify(item.text)}\n` +
        `  expected: ${item.expected}\n  got: ${actual}  (all: ${JSON.stringify(k)})\n` +
        `  why: ${item.why}`,
    );
    if (item.expected === null) withoutCandidate++;
    else withExpectation++;
    if (item.expected !== null && item.expected.length === 3) threeDigit++;
  }

  // Self-proof 1: the corpus was really read.
  assert.ok(corpus.length >= 15, `only ${corpus.length} cases — has the file shrunk?`);
  // Self-proof 2: both directions are represented. Without that the corpus could
  // degenerate into nothing but zero hits and still be green.
  assert.ok(withExpectation >= 10, `only ${withExpectation} cases with an expected number`);
  assert.ok(withoutCandidate >= 2, `only ${withoutCandidate} cases that must return nothing at all`);
  // Self-proof 3: the occasion of this round — three-digit legacy sets — is
  // covered. If the support drops out again, it turns red.
  assert.ok(threeDigit >= 2, `only ${threeDigit} three-digit set numbers in the corpus`);
});
