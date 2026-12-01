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

test('addresses to the own server do not go through the proxy', () => {
  // Where this test comes from
  const vm = require('node:vm');
  const src = require('./helpers/sources')
    .coreSource()
    .replace(/^export /gm, '')
    .replace(/^import[^;]*;\s*$/gm, '');
  const ctx = { console, encodeURIComponent, decodeURIComponent, location: { origin: 'https://example.test' } };
  vm.createContext(ctx);
  // From the ADDRESS HELPERS on, not only from stripOwnOrigin: fullUrl() recognizes
  // a proxy address via isProxyPath(), and that stands with the two
  // constants right above. Before, this test bench ended in
  // „isProxyPath is not defined" — the function was there, only not in the
  // cut-out piece.
  vm.runInContext(
    src.slice(src.indexOf('const IMG_PROXY ='), src.indexOf('function thumbUrl', src.indexOf('const IMG_PROXY ='))),
    ctx,
  );
  const { imgUrl, fullUrl } = vm.runInContext('({ imgUrl, fullUrl })', ctx);

  assert.equal(
    fullUrl('https://example.test/images/sets/9396-1_thumb.jpg'),
    '/images/sets/9396-1.jpg',
    'Own addresses must be treated as a path, not proxied',
  );
  assert.equal(
    imgUrl('https://example.test/images/sets/9396-1.jpg', true),
    '/images/sets/9396-1.jpg',
    'imgUrl must not put the own address into the proxy either',
  );

  // Foreign hosts still run via the proxy — that is the purpose of the
  // switch and must not get lost through this fix.
  assert.match(
    fullUrl('https://cdn.rebrickable.com/media/sets/9396-1.jpg'),
    /^\/api\/v2\/img-proxy\?url=/,
    'CDN addresses must still go through the backend',
  );
});

// Who may read uploaded instructions is checked by test/data-files-db.test.js at the handler.

// “a shared instruction file survives until the last row is gone” is checked by
// test/sets-routes-db.test.js on the running router (deleting by both accounts).
