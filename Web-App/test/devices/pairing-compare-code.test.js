/**
 * The short comparison code of a QR pairing follows the shared rule (shared/pairing-compare-code.json);
 * the app runs the same corpus in CompareCodeTest. Six digits, leading zeros kept.
 *
 * Counter-checks:
 *   A  the prefix `v1` changed in compareCode.ts → red “every case of the shared corpus …”
 *   B  padStart removed → red: the case with code 070079 yields 70079
 *   C  the corpus emptied → red “the corpus covers …” (minimum counts)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const _req = require('../helpers/sources').buildAndRequire();
const { pairingCompareCode, COMPARE_NONCE } = _req('src/account/deviceAuth/compareCode.js');

const CORPUS = path.join(__dirname, '..', '..', '..', 'shared', 'pairing-compare-code.json');
/** @type {{ fp: string, nonce: string, code: string }[]} */
const cases = JSON.parse(fs.readFileSync(CORPUS, 'utf8')).cases;

test('every case of the shared corpus yields the same six digits', () => {
  for (const c of cases) {
    assert.match(c.nonce, COMPARE_NONCE);
    assert.equal(pairingCompareCode(c.fp, c.nonce), c.code, `${c.fp} / ${c.nonce}`);
  }
});

test('the corpus covers several keys, a leading zero and differing codes per nonce', () => {
  assert.ok(new Set(cases.map(c => c.fp)).size >= 3);
  assert.ok(cases.some(c => c.code.startsWith('0')));
  assert.ok(new Set(cases.map(c => c.code)).size >= cases.length - 1);
});
