/**
 * Images and PDFs require a login without exception.
 * That the web app never calls a CDN directly checks images-proxy-ui.test.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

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
  /** @param {string} dir */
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

// Counter-check (18.12.2026): `compiled` in removeOrphaned() of scripts/build-ts.js forced to false → red
// “a module without source leaves the build”.
test('a compiled module whose source is gone leaves the build', t => {
  const os = require('node:os');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'build-orphan-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const stale = path.join(out, 'src', 'account', 'accesses.js');
  const kept = path.join(out, 'src', 'account', 'area.js');
  fs.mkdirSync(path.dirname(stale), { recursive: true });
  fs.writeFileSync(stale, 'module.exports = {};');
  fs.writeFileSync(kept, 'module.exports = {};');
  require('node:child_process').execFileSync(
    process.execPath,
    [path.join(ROOT, 'scripts', 'build-ts.js'), '--outdir', out],
    { stdio: 'ignore' },
  );
  assert.equal(fs.existsSync(stale), false, 'a module without source leaves the build');
  assert.equal(fs.existsSync(kept), true, 'a module with its .ts source stays');
});
