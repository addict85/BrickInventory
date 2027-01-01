'use strict';

// The test run builds only when a source changed since the last build: a hash over every input.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/** Everything dist/ and the bundle are built from; a change in any of them means a new build. */
const BUILD_INPUTS = [
  'server.ts',
  'db',
  'src',
  'routes',
  'jobs',
  'clients',
  'startup',
  'postgres',
  'public',
  'views',
  'compat.json',
  'scripts/build-ts.js',
  'scripts/build-frontend.js',
  'package-lock.json',
];

const BUILD_STAMP = path.join(ROOT, 'dist', '.test-build-hash');

const WEB = path.join(ROOT, 'dist', 'public');

const BUNDLE = path.join(WEB, 'js', 'app.bundle.js');

const SHARE_BUNDLE = path.join(WEB, 'js', 'share.bundle.js');

const PAGE = path.join(WEB, 'index.html');

const SHARE_PAGE = path.join(WEB, 'share.html');

/**
 * Entries of a directory, null for a file, undefined if missing. Read and branch on the error rather
 * than stat-then-read, so nothing can change between the check and the use.
 * @param {string} abs @returns {string[] | null | undefined}
 */
function listOrFile(abs) {
  try {
    return fs.readdirSync(abs);
  } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (code === 'ENOENT') return undefined;
    if (code === 'ENOTDIR') return null;
    throw e;
  }
}

/** Sources in public/ whose product has the same name: they are split or merged into it, not copied, and a
 * change that did not count would leave the tests on the old stylesheet or dictionary. */
const NAMED_LIKE_PRODUCT = /^(?:styles|mobile)\.css$|^locales\/[a-z]{2}\.js$/;

/** Content hash of BUILD_INPUTS (paths and bytes, not mtimes: a checkout or `touch` alone does not rebuild). */
function buildHash() {
  const hash = require('node:crypto').createHash('sha256');
  const { isProduct } = require('./build-frontend');
  const add = (/** @type {string} */ rel) => {
    const abs = path.join(ROOT, rel);
    const entries = listOrFile(abs);
    // Products an older build left in public/ are no source; the copy into dist/public skips them too.
    const inPublic = path.relative('public', rel).split(path.sep).join('/');
    if (
      entries === undefined ||
      (rel.startsWith('public') && isProduct(inPublic) && !NAMED_LIKE_PRODUCT.test(inPublic))
    )
      return;
    if (entries) {
      for (const e of entries.sort()) if (!e.startsWith('.') && e !== 'node_modules') add(path.join(rel, e));
    } else {
      hash.update(`${rel}\0`).update(fs.readFileSync(abs)).update('\0');
    }
  };
  for (const rel of BUILD_INPUTS) add(rel);
  return hash.digest('hex');
}

/** Build dist/ and the bundle unless the stamp of the last build names the same sources. */
function buildUnlessUnchanged() {
  const want = buildHash();
  let have = '';
  try {
    have = fs.readFileSync(BUILD_STAMP, 'utf8').trim();
  } catch {
    // no stamp yet: build
  }
  if (
    have === want &&
    fs.existsSync(BUNDLE) &&
    fs.existsSync(SHARE_BUNDLE) &&
    fs.existsSync(PAGE) &&
    fs.existsSync(SHARE_PAGE)
  ) {
    console.log('[test-run] sources unchanged since the last build, dist/ and bundle reused');
    return;
  }
  fs.rmSync(BUILD_STAMP, { force: true });
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-ts.js'), '--outdir', path.join(ROOT, 'dist')], {
    stdio: 'ignore',
  });
  require('./build-frontend').buildWebRoot();
  fs.writeFileSync(BUILD_STAMP, `${want}\n`);
}

module.exports = { buildUnlessUnchanged };
