/**
 * Images and PDFs require a login without exception.
 *
 * Counter-checks for the cases deleted on 08.11.2026 that run elsewhere:
 * login and `private` on image and instructions → image-scope-db.test.js
 * (deliverImage without 401 or with `public` → red there); PDF download without
 * requireToken → wiring-running-db.test.js red.
 * “the web app never calls a CDN directly” → images-proxy-ui.test.js
 * (imgUrl() or fullUrl() return a CDN address raw → red there, H or D).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

// Counter-check (01.12.2026): '.sql' removed from ASSET_EXT in scripts/build-ts.js → red
// “every .sql file is in the build”.
test('the SQL migrations end up in the build', t => {
  const os = require('node:os');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'build-sql-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  require('node:child_process').execFileSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'build-ts.js'), '--outdir', out],
    { stdio: 'ignore' },
  );
  const sql = dir =>
    fs
      .readdirSync(dir, { recursive: true })
      .filter(f => String(f).endsWith('.sql'))
      .map(String)
      .sort();
  const source = sql(path.join(ROOT, 'db'));
  assert.ok(source.length >= 100, `only ${source.length} migrations found`);
  assert.deepEqual(sql(path.join(out, 'db')), source, 'every .sql file is in the build');
});

// Who may read uploaded instructions is checked by test/data-files-db.test.js at the handler.

// “a shared instruction file survives until the last row is gone” is checked by
// test/sets-routes-db.test.js on the running router (deleting by both accounts).
