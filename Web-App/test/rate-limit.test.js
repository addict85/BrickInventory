/**
 * Daily limit for Rebrickable API calls.
 *
 * Counter-check: REBRICKABLE_DEFAULT_DAILY in src/externalSources/apiQuota.ts set to 4000 → red “default daily limit is 25000 — in ONE place”.
 * Counter-check (22.11.2026): value="4000" on #lim-rb in index.html → red “the input field shows the same default”.
 * Shared counters and limits across workers: rate-limit-shared-db.test.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

// Build into dist/ instead of in place — see helpers/sources.js.
const _req = require('./helpers/sources').buildAndRequire();
const { REBRICKABLE_DEFAULT_DAILY } = _req('src/externalSources/rateLimiter.js');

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
