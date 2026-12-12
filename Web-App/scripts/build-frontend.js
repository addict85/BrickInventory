#!/usr/bin/env node
'use strict';

/**
 * Bundles and minifies the frontend.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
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
/** Entries of those parts: what they import belongs to the module graph as much as main.js's imports. */
const PART_ENTRIES = ['admin-entry.js', 'setup-entry.js'];
/** The guest page of a share (public/share.html): its own small bundle, none of the app's views. */
const SHARE_ENTRY = 'js/share-main.js';
const SHARE_OUT_REL = 'js/share.bundle.js';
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
  path.basename(OUT_REL),
  path.basename(SHARE_ENTRY),
  path.basename(SHARE_OUT_REL),
]);

/**
 * Layers of the UI. The file name says what a module does, not where it lives; the layer is
 * therefore listed here, and .dependency-cruiser.cjs checks the direction: core < generic <
 * components < views. Everything not listed is a view.
 */
const CORE = [
  'on-demand.js',
  'styles.js',
  'roving-grid.js',
  'escaping.js',
  'events.js',
  'view-hooks.js',
  'view-state.js',
  'targets.js',
  'state.js',
  'load-guard.js',
  'registry.js',
  'storage.js',
  'theme-boot.js',
];
/** Tools without knowledge of sets, parts or money: page, server, forms, dialogs, navigation, chart axes. */
const GENERIC = [
  'actions.js',
  'dom.js',
  'format.js',
  'currencies.js',
  'messages.js',
  'connection.js',
  'api.js',
  'images.js',
  'form.js',
  'dialogs.js',
  'confirm-prompt.js',
  'router.js',
  'error-capture.js',
  'menus.js',
  'scrollbar.js',
  'zoom-gestures.js',
  'lightbox.js',
  'pdfviewer.js',
  'qr-loader.js',
  'import-stream.js',
  'progress-steps.js',
  'crosshair.js',
  'time-axis.js',
  'chart-axes.js',
];
/** Domain widgets that several views share (cards, rows, dialogs, filters); no tab of their own. */
const COMPONENTS = [
  'components.js',
  'account.js',
  'account-filter.js',
  'account-locations.js',
  'detail-fields.js',
  'entry-state.js',
  'purchase-price-display.js',
  'purchase-dialogs.js',
  'manual-items.js',
  'manual-acquisitions.js',
  'set-suggest.js',
  'set-commands.js',
  'set-cards.js',
  'set-quantity.js',
  'set-instructions.js',
  'sets-table.js',
  'catalog-card.js',
  'catalog-pages.js',
  'brick-colors.js',
  'parts-filter.js',
  'parts-cards.js',
  'fig-cards.js',
  'wanted-list.js',
  'wanted-xml-table.js',
  'bricklink-xml.js',
  'build-list-state.js',
  'voucher-list.js',
  'price-alert-field.js',
  'finance-rows.js',
  'finance-metrics.js',
  'value-curve.js',
  'charts.js',
  'portfolio-chart.js',
  'metrics.js',
  'trash.js',
  'deletion.js',
  'progress.js',
  'job-names.js',
  'job-list.js',
  'text-parts.js',
  'monitor.js',
  // The login mask (session.js) shows these; they have no screen of their own.
  'login-panels.js',
  'mail-link.js',
  'start-box.js',
  'setup-status.js',
  'app-shell.js',
];

/** Outside the app modules: entry point, bundle and the standalone scripts without relation to the bundle. */
const NO_APP_MODULE = new Set([
  'main.js',
  ...PART_ENTRIES,
  path.basename(OUT_REL),
  path.basename(SHARE_ENTRY),
  path.basename(SHARE_OUT_REL),
  'logviewer.js',
  'pdfjs-boot.js',
]);

/** Whether a file name under public/js is a module of the UI (core, generic, components, views). */
const isAppModule = (/** @type {string} */ f) => f.endsWith('.js') && !NO_APP_MODULE.has(f);

/** The UI modules under public/js, sorted. */
function appModule() {
  return fs.readdirSync(path.join(PUBLIC, 'js')).filter(isAppModule).sort();
}

/**
 * Checks that every file either hangs in the module graph or is deliberately
 * excluded, and that the layer lists only name files that exist.
 * A newly created .js that nobody imports would otherwise silently be missing.
 */
function checkComplete() {
  const missing = [...CORE, ...GENERIC, ...COMPONENTS].filter(f => !fs.existsSync(path.join(PUBLIC, 'js', f)));
  if (missing.length) {
    console.error(`[build-frontend] CORE/GENERIC/COMPONENTS name missing files: ${missing.join(', ')}`);
    process.exit(1);
  }
  // Transitively from main.js: a part's modules hang off its entry, which main.js loads with import().
  const imported = new Set();
  const pending = [path.basename(ENTRY), path.basename(SHARE_ENTRY)];
  while (pending.length) {
    const f = /** @type {string} */ (pending.pop());
    if (imported.has(f) || !fs.existsSync(path.join(PUBLIC, 'js', f))) continue;
    imported.add(f);
    const s = fs.readFileSync(path.join(PUBLIC, 'js', f), 'utf8');
    for (const m of s.matchAll(/from\s+'\.\/([^']+)'|import\s*\(?\s*'\.\/([^']+)'/g)) pending.push(m[1] || m[2] || '');
  }
  const actual = fs.readdirSync(path.join(PUBLIC, 'js')).filter(f => f.endsWith('.js'));
  const orphans = actual.filter(f => !STANDALONE.has(f) && !imported.has(f) && f !== 'registry.js');
  if (orphans.length) {
    console.error(`[build-frontend] Nicht im Modulgraphen: ${orphans.join(', ')}`);
    console.error('[build-frontend] Import it in js/main.js or list it in STANDALONE.');
    process.exit(1);
  }
}

/** The keys of the top-level entries of an object literal that starts at `open` (`{`). */
function objectKeys(/** @type {string} */ s, /** @type {number} */ open) {
  const keys = [];
  let depth = 0;
  let entry = '';
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if ('{(['.includes(c ?? '')) depth++;
    if ('})]'.includes(c ?? '')) depth--;
    if (depth === 0 || (depth === 1 && c === ',')) {
      const key = /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)/.exec(entry)?.[1];
      if (key) keys.push(key);
      entry = '';
      if (depth === 0) return keys;
    } else if (!(depth === 1 && c === '{' && i === open)) entry += c;
  }
  return keys;
}

/**
 * Every handler name in the markup (data-click="…" etc. in index.html and the templates) must be
 * registered by some registerActions({ … }): the dispatcher ignores an unknown name, so the button
 * would silently do nothing. The log viewer runs in its own window with its own table.
 */
function checkActions() {
  const own = new Set(['loadLogs', 'renderLogs', 'toggleAuto', 'toggleLevel']);
  const named = new Set();
  const registered = new Set();
  for (const f of ['index.html', 'share.html', ...appModule().map(m => `js/${m}`), SHARE_ENTRY]) {
    const s = fs
      .readFileSync(path.join(PUBLIC, f), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    for (const m of s.matchAll(/data-(?:click|change|input|blur|keydown)="([A-Za-z_$][\w$]*)"/g)) named.add(m[1]);
    for (const m of s.matchAll(/registerActions\(\{/g))
      for (const k of objectKeys(s, (m.index ?? 0) + m[0].length - 1)) registered.add(k);
  }
  const missing = [...named].filter(n => !registered.has(n) && !own.has(n)).sort();
  if (missing.length) {
    console.error(`[build-frontend] Handlers in the markup that no registerActions() registers: ${missing.join(', ')}`);
    process.exit(1);
  }
}

/**
 * The CSP drops style attributes, and js/styles.js no longer turns data-style into one: such an
 * attribute would silently do nothing. Visibility goes through `hidden`, layout through classes.
 */
function checkNoInlineStyle() {
  const files = ['index.html', ...appModule().map(m => `js/${m}`)];
  const found = files.filter(f => /\bdata-style=/.test(fs.readFileSync(path.join(PUBLIC, f), 'utf8')));
  if (found.length) {
    console.error(`[build-frontend] data-style has no effect (use hidden or a class): ${found.join(', ')}`);
    process.exit(1);
  }
}

/** @param {string[]} args */
function esbuild(args, entry = ENTRY) {
  // Local esbuild instead of npx — see the reasoning in scripts/build-ts.js.
  const local = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
  const [cmd, prefix] = fs.existsSync(local) ? [local, []] : ['npx', ['--yes', `esbuild@${ESBUILD_VERSION}`]];
  execFileSync(cmd, [...prefix, path.join(PUBLIC, entry), '--bundle', '--charset=utf8', ...args], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
}

/**
 * One classic script at `outAbs`, for jsdom (test/helpers/ui.js) and the coverage measurement.
 * @param {string} outAbs
 * @param {{ sourceMap?: boolean }} [opt]  sourceMap: source map embedded, only for the
 *   coverage measurement (test-run.js --coverage).
 */
function buildBundle(outAbs, opt = {}) {
  esbuild([
    '--format=iife',
    ...(opt.sourceMap ? ['--sourcemap=inline', '--sources-content=true'] : ['--minify']),
    `--outfile=${outAbs}`,
  ]);
}

/**
 * The delivered bundle: an ES module at js/app.bundle.js and its chunks under js/chunks/. Built
 * next to the target and moved in chunks first, entry last, so a reader never sees an entry whose
 * chunks are missing; chunks of earlier builds are removed afterwards.
 * @param {string} [jsDir] directory that receives app.bundle.js and chunks/
 */
function buildDelivery(jsDir = path.join(PUBLIC, 'js')) {
  const temp = path.join(jsDir, `.build-${process.pid}`);
  const chunksDir = path.join(jsDir, path.basename(CHUNKS_REL));
  try {
    esbuild([
      '--format=esm',
      '--splitting',
      '--minify',
      `--outdir=${temp}`,
      `--entry-names=${path.basename(OUT_REL, '.js')}`,
      `--chunk-names=${path.basename(CHUNKS_REL)}/[name]-[hash]`,
    ]);
    const fresh = fs.readdirSync(path.join(temp, path.basename(CHUNKS_REL)));
    fs.mkdirSync(chunksDir, { recursive: true });
    for (const f of fresh) fs.renameSync(path.join(temp, path.basename(CHUNKS_REL), f), path.join(chunksDir, f));
    fs.renameSync(path.join(temp, path.basename(OUT_REL)), path.join(jsDir, path.basename(OUT_REL)));
    for (const f of fs.readdirSync(chunksDir)) if (!fresh.includes(f)) fs.rmSync(path.join(chunksDir, f));
    esbuild(['--format=esm', '--minify', `--outfile=${path.join(temp, path.basename(SHARE_OUT_REL))}`], SHARE_ENTRY);
    fs.renameSync(path.join(temp, path.basename(SHARE_OUT_REL)), path.join(jsDir, path.basename(SHARE_OUT_REL)));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * What the page loads at startup: the entry and every chunk it imports statically, transitively.
 * The rest (import()) waits until a part is asked for.
 * @param {string} [jsDir]
 * @returns {{ startup: string[], onDemand: string[] }} paths relative to jsDir
 */
function startupFiles(jsDir = path.join(PUBLIC, 'js')) {
  const startup = new Set();
  const pending = [path.basename(OUT_REL)];
  while (pending.length) {
    const rel = /** @type {string} */ (pending.pop());
    if (startup.has(rel)) continue;
    startup.add(rel);
    const s = fs.readFileSync(path.join(jsDir, rel), 'utf8');
    for (const m of s.matchAll(/\b(?:import|export)\s*(?:[^"'();]*?\bfrom\s*)?["'](\.[^"']+\.js)["']/g))
      pending.push(path.posix.join(path.posix.dirname(rel), m[1] ?? ''));
  }
  const all = fs.readdirSync(path.join(jsDir, path.basename(CHUNKS_REL))).map(f => `${path.basename(CHUNKS_REL)}/${f}`);
  return { startup: [...startup], onDemand: all.filter(f => !startup.has(f)) };
}

/** Most recent change to everything the bundle is built from (also index.html, which the checks read). */
function newestSource() {
  const files = [
    ...fs
      .readdirSync(path.join(PUBLIC, 'js'))
      .filter(f => f.endsWith('.js') && f !== path.basename(OUT_REL) && f !== path.basename(SHARE_OUT_REL))
      .map(f => path.join(PUBLIC, 'js', f)),
    ...fs.readdirSync(path.join(PUBLIC, 'locales')).map(f => path.join(PUBLIC, 'locales', f)),
    path.join(PUBLIC, 'i18n.js'),
    path.join(PUBLIC, 'index.html'),
    path.join(PUBLIC, 'share.html'),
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

/** The delivered bundle, rebuilt only when a source is newer; true if a build happened. */
function placeDeliverySafe() {
  const entry = path.join(PUBLIC, OUT_REL);
  const fresh = (/** @type {string} */ f) => fs.existsSync(f) && fs.statSync(f).mtimeMs >= newestSource();
  if (fresh(entry) && fresh(path.join(PUBLIC, SHARE_OUT_REL))) return false;
  buildDelivery();
  return true;
}

function main() {
  checkComplete();
  checkActions();
  checkNoInlineStyle();
  if (process.argv.includes('--check')) {
    console.log('[build-frontend] File mapping complete.');
    return;
  }

  // --outfile=…: only bundle, to a different place (test/bundle-built.test.js).
  const target = process.argv.find(a => a.startsWith('--outfile='))?.slice('--outfile='.length);
  if (target) {
    buildBundle(path.resolve(target));
    return;
  }
  buildDelivery();
  const jsDir = path.join(PUBLIC, 'js');
  const kb = (/** @type {string[]} */ files) =>
    (files.reduce((n, f) => n + fs.statSync(path.join(jsDir, f)).size, 0) / 1024).toFixed(0);
  const { startup, onDemand } = startupFiles(jsDir);
  console.log(
    `[build-frontend] ${ENTRY} → ${OUT_REL}: ${kb(startup)} KB at startup, ${kb(onDemand)} KB on demand (${CHUNKS_REL}/)`,
  );

  const pdfjs = require('./copy-pdfjs').copyPdfjs();
  if (pdfjs) console.log(`[build-frontend] PDF.js ${pdfjs} aus pdfjs-dist → public/vendor/pdfjs/`);
  const qr = require('./copy-qrcode').copyQrcode();
  if (qr) console.log(`[build-frontend] QRCode.js ${qr} aus qrcodejs → public/vendor/qrcode/`);
}

if (require.main === module) main();

module.exports = {
  ENTRY,
  OUT_REL,
  CHUNKS_REL,
  TEST_BUNDLE,
  STANDALONE,
  CORE,
  GENERIC,
  COMPONENTS,
  isAppModule,
  appModule,
  buildBundle,
  buildDelivery,
  startupFiles,
  placeBundleSafe,
  placeDeliverySafe,
  newestSource,
};
