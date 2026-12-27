#!/usr/bin/env node
'use strict';

/**
 * Bundles and minifies the frontend into the web root dist/public: the sources under public/ and views/
 * stay as they are in git, and everything the server delivers is built or copied there.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  ROOT,
  PUBLIC,
  WEB,
  ESBUILD_VERSION,
  ENTRY,
  OUT_REL,
  CHUNKS_REL,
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
  esbuild,
  isProduct,
} = require('./frontend-layout');
const { viewTemplates, assemblePage, styleSplit, writeStyles } = require('./frontend-markup');
const { checkComplete, actionEventProblems, checkActions, checkNoInlineStyle } = require('./frontend-checks');
const { splitLocales, buildDelivery, startupFiles } = require('./frontend-delivery');

/**
 * Copies public/ into the web root: a file only when size or time differ, with the source's time, so a
 * second run copies nothing. Copies whose source is gone are removed; built files stay.
 * @param {string} [target]
 * @returns {number} files copied
 */
function syncStatic(target = WEB) {
  let copied = 0;
  const sources = filesUnder(PUBLIC).filter(rel => !isProduct(rel));
  for (const rel of sources) {
    const from = path.join(PUBLIC, rel);
    const to = path.join(target, rel);
    const a = fs.statSync(from);
    const b = fs.existsSync(to) ? fs.statSync(to) : null;
    // utimes keeps only about a millisecond of the source's time, hence the tolerance.
    if (b && b.size === a.size && Math.abs(b.mtimeMs - a.mtimeMs) < 2) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    fs.utimesSync(to, a.atime, a.mtime);
    copied++;
  }
  const known = new Set(sources);
  for (const rel of filesUnder(target))
    if (!known.has(rel) && !isProduct(rel)) fs.rmSync(path.join(target, rel), { force: true });
  return copied;
}

/** Writes dist/public/index.html and share.html via a temporary file each, so the server never reads
 * half of one. */
function buildPage() {
  fs.mkdirSync(WEB, { recursive: true });
  for (const page of PAGES) {
    const out = path.join(WEB, page);
    const temp = `${out}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(temp, assemblePage(new Set(), page));
      fs.renameSync(temp, out);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }
}

/**
 * The modules the app's page held from the start before they came on demand: in jsdom (TEST_BUNDLE) they
 * load with main.js, their dialogs mounted, so a test meets the page it always met. The rare parts (admin,
 * setup, vouchers …) still load through import(); the browser tests drive the delivered, lazy bundle.
 */
const JSDOM_EAGER = [
  'app-entry.js',
  'gallery-entry.js',
  'parts-entry.js',
  'minifigs-entry.js',
  'wanted-entry.js',
  'views/gallery/set-detail.js',
  'views/parts/set-parts.js',
  'views/parts/manual-detail.js',
  'views/finances/finances.js',
  'views/catalog/catalog.js',
  'views/catalog/catalog-detail.js',
  'views/partslist/build-list-set.js',
  'views/profile/settings.js',
  'views/more/markup.js',
];
/** Dialogs that otherwise mount with their first opening, relative to views/. */
const JSDOM_DIALOGS = [
  'gallery/add-set.html',
  'parts/add-part.html',
  'minifigs/add-fig.html',
  'gallery/csv-preview.html',
  'wanted/wanted-take.html',
  'shell/pdf-viewer.html',
];

/** The source of TEST_BUNDLE's entry, read from public/js; `extra` follows it (test/helpers/bundle.js). */
function jsdomEntry(extra = '') {
  return [
    `import './${path.basename(ENTRY)}';`,
    ...JSDOM_EAGER.map(m => `import './${m}';`),
    `import { mountView } from './generic/templates.js';`,
    ...JSDOM_DIALOGS.map((t, i) => `import dialog${i} from '../../views/${t}';`),
    ...JSDOM_DIALOGS.map((_, i) => `mountView(dialog${i});`),
    extra,
  ].join('\n');
}

/** Stylesheets and the scripts the page loads outside the bundle; minified in the web root for the image only. */
const STATIC_MINIFIED = [
  ...['tokens.css', 'styles.css', 'mobile.css', 'share.css', 'logviewer.css'],
  ...fs.readdirSync(path.join(PUBLIC, 'themes')).map(f => `themes/${f}`),
  ...['theme-boot.js', 'pdfjs-boot.js', 'logviewer.js'].map(f => `js/${f}`),
];

/**
 * Minifies STATIC_MINIFIED in the web root. Only the Dockerfile calls it, after the build: the sources
 * under public/ stay readable, and a second call on minified files changes nothing.
 * @param {string} [dir] the web root to work in
 */
function minifyStatic(dir = WEB) {
  const local = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
  const [cmd, prefix] = fs.existsSync(local) ? [local, []] : ['npx', ['--yes', `esbuild@${ESBUILD_VERSION}`]];
  let before = 0,
    after = 0;
  for (const rel of STATIC_MINIFIED) {
    const file = path.join(dir, rel);
    before += fs.readFileSync(file).length;
    const out = execFileSync(cmd, [...prefix, file, '--minify', '--charset=utf8', '--log-level=warning'], {
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 64 * 1024 * 1024,
    });
    fs.writeFileSync(file, out);
    after += out.length;
  }
  console.log(
    `[build-frontend] ${STATIC_MINIFIED.length} files minified: ${(before / 1024).toFixed(0)} → ${(after / 1024).toFixed(0)} KB`,
  );
}

/**
 * One classic script at `outAbs`, for jsdom (test/helpers/ui.js) and the coverage measurement.
 * @param {string} outAbs
 * @param {{ sourceMap?: boolean }} [opt]  sourceMap: source map embedded, only for the
 *   coverage measurement (test-run.js --coverage).
 */
function buildBundle(outAbs, opt = {}) {
  esbuild(
    [
      '--format=iife',
      ...(opt.sourceMap ? ['--sourcemap=inline', '--sources-content=true'] : ['--minify']),
      `--outfile=${outAbs}`,
    ],
    { contents: jsdomEntry() },
  );
}

/** Most recent change to everything the bundle and the page are built from. */
function newestSource() {
  const files = [
    ...allScripts()
      .filter(f => f !== path.basename(OUT_REL) && f !== path.basename(SHARE_OUT_REL))
      .map(f => path.join(PUBLIC, 'js', f)),
    ...fs
      .readdirSync(path.join(PUBLIC, 'locales'), { recursive: true, encoding: 'utf8' })
      .map(f => path.join(PUBLIC, 'locales', f)),
    path.join(PUBLIC, 'i18n.js'),
    path.join(PUBLIC, 'styles.css'),
    path.join(PUBLIC, 'mobile.css'),
    ...viewTemplates().map(f => path.join(VIEWS, f)),
    path.join(__dirname, 'split-styles.js'),
    __filename,
  ];
  return Math.max(...files.map(f => fs.statSync(f).mtimeMs));
}

/**
 * The jsdom bundle is not in git; whoever reads it calls this. Via a temporary file
 * and rename, so that parallel readers never see half of one. true if a build happened.
 * @param {string} [outAbs]
 */
function placeBundleSafe(outAbs = TEST_BUNDLE) {
  placePageSafe();
  if (fs.existsSync(outAbs) && fs.statSync(outAbs).mtimeMs >= newestSource()) return false;
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  const temp = `${outAbs}.${process.pid}.tmp`;
  try {
    buildBundle(temp);
    fs.renameSync(temp, outAbs);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  return true;
}

/** dist/public/index.html and share.html, rebuilt when a template is newer: tests and the server read them. */
function placePageSafe() {
  const fresh = (/** @type {string} */ f) => fs.existsSync(f) && fs.statSync(f).mtimeMs >= newestSource();
  if (PAGES.every(page => fresh(path.join(WEB, page)))) return;
  buildPage();
}

/** The web root with the delivered bundle, rebuilt only when a source is newer; true if a build happened. */
function placeDeliverySafe() {
  syncStatic();
  writeLicenses();
  placePageSafe();
  const entry = path.join(WEB, OUT_REL);
  const fresh = (/** @type {string} */ f) => fs.existsSync(f) && fs.statSync(f).mtimeMs >= newestSource();
  if (fresh(entry) && fresh(path.join(WEB, SHARE_OUT_REL)) && fresh(path.join(WEB, 'locales', 'de.js'))) return false;
  writeStyles();
  buildDelivery();
  return true;
}

/**
 * The third-party licenses for the dialog behind “Quellcode” (licenses.js). Written, not checked: the check
 * runs in `npm run lint`, and a build without node_modules (npx fallback) keeps the previous list.
 */
function writeLicenses(target = WEB) {
  if (!fs.existsSync(path.join(ROOT, 'node_modules'))) return;
  const { entries } = require('./checks/check-licenses').collect(ROOT);
  fs.mkdirSync(target, { recursive: true });
  // Parallel test processes write it at once; a rename never leaves a half file to a reading server.
  const file = path.join(target, 'third-party-licenses.json');
  fs.writeFileSync(`${file}.${process.pid}.tmp`, `${JSON.stringify(entries)}\n`);
  fs.renameSync(`${file}.${process.pid}.tmp`, file);
}

/** The whole web root: copies of public/, both pages, the bundles. */
function buildWebRoot() {
  syncStatic();
  writeLicenses();
  buildPage();
  writeStyles();
  buildDelivery();
}

function main() {
  checkComplete();
  checkActions();
  checkNoInlineStyle();
  if (process.argv.includes('--minify-static')) {
    minifyStatic();
    return;
  }
  if (process.argv.includes('--check')) {
    console.log('[build-frontend] File mapping complete.');
    return;
  }

  // --outfile=…: only bundle, to a different place (test/ops/bundle-built.test.js).
  const target = process.argv.find(a => a.startsWith('--outfile='))?.slice('--outfile='.length);
  if (target) {
    buildBundle(path.resolve(target));
    return;
  }
  // Vendor files land in public/vendor first, so the copy into the web root takes them along.
  const pdfjs = require('./copy-pdfjs').copyPdfjs();
  if (pdfjs) console.log(`[build-frontend] PDF.js ${pdfjs} aus pdfjs-dist → public/vendor/pdfjs/`);
  const qr = require('./copy-qrcode').copyQrcode();
  if (qr) console.log(`[build-frontend] QRCode.js ${qr} aus qrcodejs → public/vendor/qrcode/`);
  buildWebRoot();
  const jsDir = path.join(WEB, 'js');
  const kb = (/** @type {string[]} */ files) =>
    (files.reduce((n, f) => n + fs.statSync(path.join(jsDir, f)).size, 0) / 1024).toFixed(0);
  const { startup, onDemand } = startupFiles(jsDir);
  console.log(
    `[build-frontend] ${ENTRY} → dist/public/${OUT_REL}: ${kb(startup)} KB at startup, ${kb(onDemand)} KB on demand (${CHUNKS_REL}/)`,
  );
}

if (require.main === module) main();

module.exports = {
  ENTRY,
  WEB,
  isProduct,
  syncStatic,
  buildWebRoot,
  actionEventProblems,
  OUT_REL,
  CHUNKS_REL,
  GUEST_ENTRY,
  TEST_BUNDLE,
  STANDALONE,
  TIERS,
  isAppModule,
  appModule,
  buildBundle,
  buildDelivery,
  startupFiles,
  splitLocales,
  jsdomEntry,
  styleSplit,
  writeStyles,
  assemblePage,
  buildPage,
  placeBundleSafe,
  placeDeliverySafe,
  newestSource,
};
