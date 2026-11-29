/**
 * The image proxy moved to /api/v2 like every other route, so neither the web app nor a current
 * app version produces /api/v1 traffic for images. The older addresses stay served for installed
 * apps; stored rows are rewritten by migration 0141. Address building, server and migration run for
 * real; that the old addresses are built nowhere (web; the app via shared/app-interface.json) and the
 * migration names every table with image_url stays structure.
 *
 * Counter-checks (measured 29.11.2026, each on its own):
 *   A  in routes/imgProxy.ts the line app.get(IMG_PROXY_PATH_V1, …) removed → red: “the server serves
 *      all three addresses” (404 for /api/v1/img-proxy)
 *   B  IMG_PROXY_PATH back to '/api/v1/img-proxy' → red: “built addresses take the v2 form …”, “the
 *      server serves all three …” (no v2 route) and “only the v2 address is built”
 *   C  in proxyImageUrl() the upgrade of old stored forms removed → red: the same test
 *   D  in migration 0141 the second UPDATE of set_catalog (unversioned form) removed → red:
 *      “migration 0141 rewrites old proxy addresses …” (mig-2 keeps /api/img-proxy)
 *   E  IMG_PROXY in public/js/images.js back to '/api/v1/img-proxy' → red: “only the v2 address is built”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testData } = require('./helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('./helpers/db');
test.after(() =>
  testData()
    .pool.end()
    .catch(() => {}),
);
const V2 = '/api/v2/img-proxy';
const OLD = ['/api/v1/img-proxy', '/api/img-proxy'];
const MIGRATION = path.join(ROOT, 'db', 'migrations', '0141-img-proxy-to-v2.sql');

const withoutComments = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*(\/\/|--|\*).*$/gm, '');

test('built addresses take the v2 form, old stored forms leave as v2, all are recognised', () => {
  const { proxyImageUrl, isProxyPath } = _req('src/images/images.js');
  const cdn = 'https://cdn.rebrickable.com/media/sets/10305-1.jpg';
  assert.equal(proxyImageUrl(cdn), `${V2}?url=${encodeURIComponent(cdn)}`);
  assert.equal(proxyImageUrl('/api/v1/img-proxy?url=a'), `${V2}?url=a`);
  assert.equal(proxyImageUrl('/api/img-proxy?url=b&thumb=1'), `${V2}?url=b&thumb=1`);
  assert.equal(proxyImageUrl('/images/sets/1-1.jpg'), '/images/sets/1-1.jpg', 'a local path stays');
  for (const p of [V2, ...OLD]) assert.equal(isProxyPath(`${p}?url=x`), true, `${p} no longer counts as proxy`);
});

test('the server serves all three addresses', async t => {
  if (!(await dataOrSkip(t, _req, { runMigrate: false }))) return;
  const app = require('express')();
  app.use((req, _res, next) => {
    Object.assign(req, { session: { userId: 1 } });
    next();
  });
  _req('routes/imgProxy.js').registerImgProxy(app, require('./helpers/sources').testServices());
  const srv = app.listen(0);
  t.after(() => srv.close());
  const status = p =>
    fetch(`http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (srv.address()).port}${p}`).then(
      r => r.status,
    );
  // All answer like the proxy (rejected without a valid account), an unknown address with 404.
  const fresh = await status(V2);
  assert.notEqual(fresh, 404, 'the v2 address is not registered');
  for (const p of OLD) assert.equal(await status(p), fresh, `${p} answers differently than ${V2}`);
  assert.equal(await status('/api/v3/img-proxy'), 404);
});

test('migration 0141 rewrites old proxy addresses and nothing else', async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const db = testData();
  const rows = {
    'mig141-1': ['/api/v1/img-proxy?url=a', `${V2}?url=a`],
    'mig141-2': ['/api/img-proxy?url=b&thumb=1', `${V2}?url=b&thumb=1`],
    // The string inside a CDN link's query is not an address of ours.
    'mig141-3': [
      'https://cdn.example/x?ref=/api/v1/img-proxy?url=c',
      'https://cdn.example/x?ref=/api/v1/img-proxy?url=c',
    ],
    'mig141-4': [`${V2}?url=d`, `${V2}?url=d`],
  };
  const numbers = Object.keys(rows);
  const clean = () => db.run('DELETE FROM rb_sets WHERE set_num = ANY($1)', [numbers]);
  await clean();
  t.after(clean);
  for (const [n, [before]] of Object.entries(rows)) {
    await db.run(`INSERT INTO rb_sets (set_num, name) VALUES ($1, 'probe')`, [n]);
    await db.run('INSERT INTO set_catalog (set_number, image_url) VALUES ($1, $2)', [n, before]);
  }
  await db.exec(fs.readFileSync(MIGRATION, 'utf8'));
  const after = await db.all('SELECT set_number, image_url FROM set_catalog WHERE set_number = ANY($1)', [numbers]);
  assert.deepEqual(
    Object.fromEntries(after.map(r => [r.set_number, r.image_url])),
    Object.fromEntries(Object.entries(rows).map(([n, [, want]]) => [n, want])),
  );
});

test('migration 0141 names every table with image_url', async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const tables = (
    await testData().all(
      `SELECT table_name FROM information_schema.columns
        WHERE table_schema = 'public' AND column_name = 'image_url'
          AND table_name IN (SELECT table_name FROM information_schema.tables WHERE table_type = 'BASE TABLE')`,
    )
  )
    .map(r => r.table_name)
    .sort();
  assert.ok(tables.length >= 5, `only ${tables.length} tables with image_url found — query outdated?`);
  const mig = withoutComments(fs.readFileSync(MIGRATION, 'utf8'));
  const missing = tables.filter(t => !new RegExp(`UPDATE\\s+${t}\\s`).test(mig));
  assert.deepEqual(missing, [], 'tables with image_url that migration 0141 leaves in the old form');
  assert.doesNotMatch(mig, /LIKE\s+'%/, 'a leading % also matches addresses inside a CDN link');
});

test('only the v2 address is built', () => {
  // The old paths may only stand where they are defined as phase-out constants.
  const files = [];
  const run = (d, extension) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        if (!/node_modules|locales/.test(p)) run(p, extension);
        continue;
      }
      if (e.name.endsWith(extension) && e.name !== 'app.bundle.js')
        files.push([path.relative(ROOT, p), withoutComments(fs.readFileSync(p, 'utf8'))]);
    }
  };
  for (const dir of ['routes', 'src', 'jobs']) run(path.join(ROOT, dir), '.ts');
  run(path.join(ROOT, 'public', 'js'), '.js');
  files.push(['server.ts', withoutComments(fs.readFileSync(path.join(ROOT, 'server.ts'), 'utf8'))]);
  assert.ok(files.length >= 30, `Only ${files.length} source files found`);

  const built = [];
  for (const [rel, src] of files)
    for (const m of src.matchAll(/['"`]\/api\/(?:v1\/)?img-proxy[^'"`]*['"`]/g)) {
      const line = src.slice(0, m.index).split('\n').pop();
      if (/(IMG_PROXY_(PATH_)?(V1|LEGACY)|OLD_IMAGE_PROXY)\s*=/.test(line)) continue;
      built.push(`${rel}: ${m[0]}`);
    }
  assert.deepEqual(built.sort(), [], `These places still build an old proxy address; ${V2} is built.`);
});

test('the app builds the v2 address and nowhere an old one', () => {
  const { addresses } = require('./helpers/contract').appInterface();
  assert.ok(addresses.includes(V2), `The app does not build ${V2} (found: ${addresses.join(', ')})`);
  assert.deepEqual(
    addresses.filter(a => OLD.some(o => a === o || a.startsWith(`${o}?`))),
    [],
    `${V2} is built; the server still serves an installed older version.`,
  );
});
