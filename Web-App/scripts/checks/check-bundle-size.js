#!/usr/bin/env node
'use strict';

/**
 * Size budget of what the browser loads, gzip-compressed as it travels: the page, the JavaScript and the
 * stylesheets of the signed-out page, the largest on-demand chunk, the guest page's bundle and its viewer
 * and the largest dictionary. Builds into a temporary directory, so it needs no prior build; `npm run lint` runs it.
 * A budget only grows on purpose: raise it in scripts/checks/bundle-budget.json in the same change and say
 * why in the commit message.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { assemblePage, buildDelivery, startupFiles, writeStyles } = require('../build-frontend');

const ROOT = path.join(__dirname, '..', '..');
const PUBLIC = path.join(ROOT, 'public');
const DEFAULT_BUDGET = path.join(__dirname, 'bundle-budget.json');

const gzip = (/** @type {string | Buffer} */ data) => zlib.gzipSync(data, { level: 9 }).length;
/** The page as the server delivers it: stripComments() in src/profile/indexHtml.ts drops developer comments,
 * so they do not count against the budget. @param {string} html */
const delivered = html => {
  let before;
  do {
    before = html;
    html = html.replace(/[ \t]*<!--[\s\S]*?-->[ \t]*\n?/g, '');
  } while (html !== before);
  return html;
};
const gzipFile = (/** @type {string} */ f) => gzip(fs.readFileSync(f));
/** Minified as the image delivers it (build-frontend.js --minify-static). @param {string} file */
const gzipMinified = file => {
  const esbuild = path.join(ROOT, 'node_modules', '.bin', 'esbuild');
  return gzip(require('node:child_process').execFileSync(esbuild, [file, '--minify', '--log-level=warning']));
};

/** Compressed bytes per budget entry, from a fresh build in a temporary directory. */
function measure() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle-size-'));
  const dir = path.join(root, 'js');
  const sum = (/** @type {string[]} */ files) => files.reduce((n, f) => n + gzipFile(path.join(dir, f)), 0);
  try {
    buildDelivery(dir, path.join(root, 'locales'));
    writeStyles(root);
    const { startup, onDemand } = startupFiles(dir);
    // The core dictionaries as delivered load with the page; their rests and an area's texts are chunks.
    const locales = fs
      .readdirSync(path.join(root, 'locales'))
      .filter(f => f.endsWith('.js'))
      .map(f => path.join(root, 'locales', f));
    const startupJs = sum(startup);
    const share = startupFiles(dir, 'share.bundle.js');
    // The guest page's chunks carry a prefix of their own (buildDelivery); the app's parts are the rest.
    const isShare = (/** @type {string} */ f) => path.basename(f).startsWith('share-');
    const isLocale = (/** @type {string} */ f) => path.basename(f).startsWith('locale-');
    const largestLocale = Math.max(...locales.map(gzipFile));
    return {
      page: gzip(delivered(assemblePage())),
      startupJs,
      // Everything the login page runs: the bundle at start, the largest delivered dictionary and the theme script.
      signedOutJs: startupJs + largestLocale + gzipMinified(path.join(PUBLIC, 'js', 'theme-boot.js')),
      largestChunk: Math.max(
        0,
        ...onDemand.filter(f => !isShare(f) && !isLocale(f)).map(f => gzipFile(path.join(dir, f))),
      ),
      // The texts the delivered dictionary leaves out, loaded with the app (build-frontend.js splitLocales).
      localeRest: Math.max(0, ...onDemand.filter(isLocale).map(f => gzipFile(path.join(dir, f)))),
      // The guest page's start: the code page with every chunk it imports statically.
      shareBundle: sum(share.startup),
      // What the guest page loads once a share is open: the owner's views (guest-app.js) in one go.
      guestViewer: sum(share.onDemand.filter(isShare)),
      // The login page's stylesheets: fonts, tokens and its share of styles.css and mobile.css (split-styles.js).
      styles:
        gzipMinified(path.join(PUBLIC, 'vendor', 'fonts', 'fonts.css')) +
        gzipMinified(path.join(PUBLIC, 'tokens.css')) +
        gzipFile(path.join(root, 'styles.css')) +
        gzipFile(path.join(root, 'mobile.css')),
      largestLocale,
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

/** The entries over budget, and the budget entries without a measurement. @param {Record<string, number>} sizes @param {Record<string, number>} budget */
function overBudget(sizes, budget) {
  const over = Object.entries(sizes)
    .filter(([k, v]) => v > (budget[k] ?? 0))
    .map(([k]) => k);
  const unknown = Object.keys(budget).filter(k => !(k in sizes));
  return [...over, ...unknown];
}

function main() {
  const at = process.argv.indexOf('--budget');
  const file = at > 0 ? path.resolve(process.argv[at + 1] ?? '') : DEFAULT_BUDGET;
  const { $comment: _, ...budget } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const sizes = measure();
  const kb = (/** @type {number | undefined} */ n) => (n === undefined ? '—' : `${(n / 1024).toFixed(1)} KB`);
  for (const [k, v] of Object.entries(sizes)) console.log(`[bundle-size] ${k}: ${kb(v)} of ${kb(budget[k])} (gzip)`);
  const bad = overBudget(sizes, budget);
  if (bad.length) {
    console.error(`[bundle-size] over budget or without one: ${bad.join(', ')} (${path.relative(ROOT, file)})`);
    process.exit(1);
  }
}

main();
