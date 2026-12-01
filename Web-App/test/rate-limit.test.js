/**
 * Daily limit for Rebrickable API calls.
 *
 * Counter-check: REBRICKABLE_DEFAULT_DAILY in src/externalSources/apiQuota.ts set to 4000 → red “default daily limit is 25000 — in ONE place”.
 * Counter-check (22.11.2026): value="4000" on #lim-rb in index.html → red “the input field shows the same default”.
 * Shared counters and limits across workers: rate-limit-shared-db.test.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// Build into dist/ instead of in place — see helpers/sources.js.
const _req = require('./helpers/sources').buildAndRequire();
const { REBRICKABLE_DEFAULT_DAILY } = _req('src/externalSources/rateLimiter.js');

const EXPECTED = 25000;

test('default daily limit is 25000 — in ONE place', () => {
  assert.equal(REBRICKABLE_DEFAULT_DAILY, EXPECTED);
  // limitTheSource() had its own copy of the fallback value (4000). As long as
  // Rebrickable had its own counter, it never saw this table — since
  // both run via checkAndCountQuota, it would have been a silent cut
  // to one sixth. Two constants with the same meaning drift …
  const fc = fs.readFileSync(path.join(ROOT, 'src/externalSources/apiQuota.ts'), 'utf8');
  assert.match(
    fc,
    /rebrickable: REBRICKABLE_DEFAULT_DAILY/,
    'The fallback value must be the shared constant, not a separate number next to it',
  );
  assert.doesNotMatch(fc, /rebrickable: \d+/, 'No second number for the same limit');
});

test('the input field shows the same default', async () => {
  // Before the server's limits arrive, the field and its hint show the default the server applies.
  const { openUi } = require('./helpers/ui');
  const { w, d } = await openUi();
  try {
    assert.equal(d.getElementById('lim-rb').value, String(REBRICKABLE_DEFAULT_DAILY));
    const label = d.querySelector('label[for="lim-rb"]').textContent;
    assert.ok(label.includes(String(REBRICKABLE_DEFAULT_DAILY)), label);
  } finally {
    w.close();
  }
});

// ── Point 3: counters in the database ───────────────────────────────────────
