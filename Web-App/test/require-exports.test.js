/**
 * Tests load only modules that exist in dist/; late require() between server modules is a
 * dependency-cruiser rule (no-late-require).
 *
 * Counter-check: `_req('src/infra/gone.js')` at the top of a test file → red “no test fetches …”.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { ROOT, buildAndRequire, withoutComments } = require('./helpers/sources');
const DIST = path.join(ROOT, 'dist');

// ═══════════════════════════════════════════════════════════════════════════
// The same question for the TESTS: do they load modules that still exist?
// ═══════════════════════════════════════════════════════════════════════════
/** A missing module at file level would let the whole file die when loading, without a case red. */
test('no test fetches a module from dist/ that does not exist', () => {
  buildAndRequire(); // makes sure that dist/ stands
  const dir = path.join(ROOT, 'test');
  const absent = [];
  let checked = 0;

  for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.test.js'))) {
    const src = withoutComments(fs.readFileSync(path.join(dir, f), 'utf8'));
    // Deliberately not tied to ONE call form: the tests fetch sometimes via
    // `buildAndRequire()('x')`, sometimes via a cached `req('x')`.
    // Hence what both have in common is searched for — the module path itself.
    for (const m of src.matchAll(
      /['"]((?:utils|routes|db|jobs|clients|startup)\/[A-Za-z0-9_/-]+\.js|server\.js)['"]/g,
    )) {
      checked++;
      if (!fs.existsSync(path.join(DIST, m[1]))) absent.push(`${f}: ${m[1]}`);
    }
  }

  // Lower limit for the same reason as above: if the search pattern breaks, this
  // rule would silently check nothing any more.
  assert.ok(checked > 10, `Only ${checked} module paths found — the pattern no longer matches`);
  assert.deepEqual(absent, [], `Test requires a module that does not exist in dist/:\n  ${absent.join('\n  ')}`);
});
