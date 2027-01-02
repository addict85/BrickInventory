/**
 * The frontend build writes the web root dist/public; public/ stays source only. syncStatic() copies
 * public/ there, a second run copies nothing, a copy whose source is gone disappears, and built files
 * (pages, bundles, chunks, .br/.gz) stay although public/ has no source for them.
 *
 * Counter-checks (18.12.2026, each alone):
 *   A  the size/time comparison in syncStatic() removed (always copy) → red: “a second run copies nothing”
 *   B  the loop that removes orphaned copies removed → red: “a copy without source disappears …”
 *   C  `!isProduct(rel)` dropped from that loop → red: “index.html was removed” (chunk and .br likewise)
 *   D  (20.12.2026) PRECACHE_REL missing from isProduct() → red: “js/precache.json was removed” (every
 *      sync without a new bundle took the service worker's chunk list away)
 *
 * Counter-checks (planned, verify in test phase):
 *   E  `rel === 'styles.css'` dropped from isProduct() → red: “styles.css was removed” (the sync wrote the
 *      whole source over the login page's share of it); likewise the locales/<lang>.js and css/ rules
 *   F  PRELOAD_REL missing from isProduct() → red: “js/preload.json was removed” (the start page lost its
 *      module preloads after a sync without a new bundle)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { syncStatic } = require('../../scripts/build-frontend');

const ROOT = path.join(__dirname, '..', '..');

test('syncStatic copies public/ once and keeps built files', t => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), 'web-root-'));
  t.after(() => fs.rmSync(target, { recursive: true, force: true }));

  assert.ok(syncStatic(target) > 10, 'the first run copies the sources');
  for (const rel of ['tokens.css', 'js/theme-boot.js', 'locales/admin/de.js', 'assets/set-placeholder.svg'])
    assert.ok(
      fs.readFileSync(path.join(target, rel)).equals(fs.readFileSync(path.join(ROOT, 'public', rel))),
      `${rel} is no copy of its source`,
    );

  assert.equal(syncStatic(target), 0, 'a second run copies nothing');

  // Pages, bundles and what the build splits out of a source (styles, the delivered dictionaries).
  const built = [
    'index.html',
    'js/app.bundle.js',
    'js/chunks/admin-ABC123.js',
    'js/precache.json',
    'js/share-precache.json',
    'js/preload.json',
    'styles.css.br',
    'styles.css',
    'mobile.css',
    'css/app.css',
    'locales/de.js',
  ];
  for (const rel of built) {
    fs.mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
    fs.writeFileSync(path.join(target, rel), 'built');
  }
  fs.writeFileSync(path.join(target, 'js', 'removed-module.js'), 'orphan');
  syncStatic(target);
  assert.equal(fs.existsSync(path.join(target, 'js', 'removed-module.js')), false, 'a copy without source disappears');
  for (const rel of built) assert.equal(fs.readFileSync(path.join(target, rel), 'utf8'), 'built', `${rel} was removed`);
});
