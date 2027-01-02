'use strict';

// Where the frontend's sources and build output lie, which modules the app's bundle holds, and the file helpers every build step uses.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

const PUBLIC = path.join(ROOT, 'public');

/** What the server delivers (WEB_DIR in src/infra/appPaths.ts): copies of public/ plus the built files. */
const WEB = path.join(ROOT, 'dist', 'public');

/**
 * Version for the npx fallback.
 *
 * What counts is the devDependency in package.json — it is used as soon as
 * `npm ci` has run. This value only applies when someone calls the script without
 * installation, and should therefore match package.json
 * (keep both in step).
 */
const ESBUILD_VERSION = '0.28.2';

/** Entry point — imports all parts in the previous order. */
const ENTRY = 'js/main.js';

const OUT_REL = 'js/app.bundle.js';

/** Chunks of the parts main.js loads with import() (on-demand.js); their names carry the content hash. */
const CHUNKS_REL = 'js/chunks';

/** The chunk list for the service worker's precache, written beside the bundle (writePrecache). */
const PRECACHE_REL = 'js/precache.json';

/** The chunks the guest page starts with, for its own worker (src/shares/http/shareWorker.ts). */
const SHARE_PRECACHE_REL = 'js/share-precache.json';

/** The chunks each part needs, for the start page's module preloads (writePreloads, src/profile/indexHtml.ts). */
const PRELOAD_REL = 'js/preload.json';

/** Entries of those parts: what they import belongs to the module graph as much as main.js's imports. */
const PART_ENTRIES = fs
  .readdirSync(path.join(PUBLIC, 'js'))
  .filter(f => f.endsWith('-entry.js'))
  .sort();

/** The guest page of a share (share.html): its own small bundle; the owner's views follow as the
 * chunk of GUEST_ENTRY once the share is open. */
const SHARE_ENTRY = 'js/share-main.js';

const SHARE_OUT_REL = 'js/share.bundle.js';

const GUEST_ENTRY = 'guest-app.js';

/** The pages' markup: views/<page> with its fragments, written to dist/public/<page>. */
const VIEWS = path.join(ROOT, 'views');

const PAGES = ['index.html', 'share.html'];

/** The single-file bundle for jsdom, which runs no ES modules; import() is inlined there. */
const TEST_BUNDLE = path.join(ROOT, 'dist', 'ui-test', 'app.bundle.js');

/**
 * Files under public/js/ that do NOT go through the entry point.
 * Every other .js there must be imported by js/main.js — otherwise it is
 * never delivered, and that is only noticed in the browser.
 */
const STANDALONE = new Set([
  'theme-boot.js', // classic script in the <head>, before the first paint
  'pdfjs-boot.js', // own ES module with type="module"
  'logviewer.js', // is loaded into the popup at runtime
  'main.js', // the entry point itself
  ...PART_ENTRIES,
  GUEST_ENTRY,
  path.basename(OUT_REL),
  path.basename(SHARE_ENTRY),
  path.basename(SHARE_OUT_REL),
]);

/**
 * Layers of the UI, one directory each: core < generic < components < views. The directory is the
 * layer, so a module states its place by where it lives; .dependency-cruiser.cjs checks the
 * direction. Entries and standalone scripts stay directly in public/js.
 */
const TIERS = ['core', 'generic', 'components', 'views'];

/** UI modules of a layer, as paths relative to public/js (`core/state.js`). @param {string} tier */
function tierModules(tier) {
  const dir = path.join(PUBLIC, 'js', tier);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter(f => f.endsWith('.js'))
    .map(f => `${tier}/${f.split(path.sep).join('/')}`)
    .sort();
}

/** Outside the app modules: entry point, bundle and the standalone scripts without relation to the bundle. */
const NO_APP_MODULE = new Set([
  'main.js',
  ...PART_ENTRIES,
  GUEST_ENTRY,
  path.basename(OUT_REL),
  path.basename(SHARE_ENTRY),
  path.basename(SHARE_OUT_REL),
  'logviewer.js',
  'pdfjs-boot.js',
]);

/** Whether a path under public/js is a module of the UI (core, generic, components, views). */
const isAppModule = (/** @type {string} */ f) =>
  f.endsWith('.js') && !NO_APP_MODULE.has(f) && TIERS.includes(f.split('/')[0] ?? '');

/** The UI modules under public/js, sorted, as paths relative to it. */
function appModule() {
  return TIERS.flatMap(tierModules);
}

/** Every .js under public/js except the build products, as paths relative to it. */
function allScripts() {
  return fs
    .readdirSync(path.join(PUBLIC, 'js'), { recursive: true, encoding: 'utf8' })
    .map(f => f.split(path.sep).join('/'))
    .filter(f => f.endsWith('.js') && !f.startsWith(`${path.basename(CHUNKS_REL)}/`) && !f.startsWith('.build-'));
}

/**
 * Build products, relative to the web root (posix separators): never copied from public/, where an
 * older checkout may still hold them, and never removed from dist/public as orphans.
 * @param {string} rel
 */
function isProduct(rel) {
  return (
    PAGES.includes(rel) ||
    rel === OUT_REL ||
    rel === SHARE_OUT_REL ||
    rel === PRECACHE_REL ||
    rel === SHARE_PRECACHE_REL ||
    rel === PRELOAD_REL ||
    rel === 'styles.css' ||
    rel === 'mobile.css' ||
    rel === 'third-party-licenses.json' ||
    /^css\/[\w.-]+\.css$/.test(rel) ||
    /^locales\/[a-z]{2}\.js$/.test(rel) ||
    rel.startsWith(`${CHUNKS_REL}/`) ||
    rel.startsWith('js/.build-') ||
    /\.(br|gz|tmp)$/.test(rel) ||
    /^(index|share)\.html\./.test(rel) ||
    rel.startsWith(`${OUT_REL}.`)
  );
}

/** Every file under `dir`, relative to it with posix separators. @param {string} dir @returns {string[]} */
function filesUnder(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile())
    .map(e => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join('/'));
}

/** Through a temporary file, so the server never reads half of one. @param {string} file @param {string} text */
function writeAtomic(file, text) {
  const temp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, text);
    fs.renameSync(temp, file);
  } finally {
    fs.rmSync(temp, { force: true });
  }
}

/** @param {string[]} args @param {string | { contents: string }} [entry] a file under public/, or source text read
 * from public/js */
function esbuild(args, entry = ENTRY) {
  // Local esbuild instead of npx — see the reasoning in scripts/build-ts.js.
  const local = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
  const [cmd, prefix] = fs.existsSync(local) ? [local, []] : ['npx', ['--yes', `esbuild@${ESBUILD_VERSION}`]];
  const text = typeof entry === 'string' ? null : entry.contents;
  execFileSync(
    cmd,
    [
      ...prefix,
      ...(text === null ? [path.join(PUBLIC, /** @type {string} */ (entry))] : ['--sourcefile=jsdom-entry.js']),
      '--bundle',
      '--charset=utf8',
      '--loader:.html=text',
      '--log-level=warning',
      ...args,
    ],
    {
      stdio: [text === null ? 'ignore' : 'pipe', 'ignore', 'inherit'],
      ...(text === null ? {} : { input: text, cwd: path.join(PUBLIC, 'js') }),
    },
  );
}

/**
 * Source files an entry runs before its first import(): its static imports, transitively.
 * @param {string} entry relative to public/js
 * @returns {string[]} absolute paths
 */
function staticGraph(entry) {
  const seen = new Set();
  const pending = [path.join(PUBLIC, 'js', entry)];
  while (pending.length) {
    const file = /** @type {string} */ (pending.pop());
    if (seen.has(file) || !fs.existsSync(file)) continue;
    seen.add(file);
    const s = fs.readFileSync(file, 'utf8');
    for (const m of s.matchAll(/(?:\bfrom\s*|^import\s+)'(\.{1,2}\/[^']+\.js)'/gm))
      pending.push(path.resolve(path.dirname(file), m[1] ?? ''));
  }
  return [...seen];
}

module.exports = {
  ROOT,
  PUBLIC,
  WEB,
  ESBUILD_VERSION,
  ENTRY,
  OUT_REL,
  CHUNKS_REL,
  PRECACHE_REL,
  SHARE_PRECACHE_REL,
  PRELOAD_REL,
  SHARE_ENTRY,
  SHARE_OUT_REL,
  GUEST_ENTRY,
  VIEWS,
  PAGES,
  TEST_BUNDLE,
  STANDALONE,
  TIERS,
  isAppModule,
  appModule,
  allScripts,
  filesUnder,
  writeAtomic,
  esbuild,
  staticGraph,
  isProduct,
};
