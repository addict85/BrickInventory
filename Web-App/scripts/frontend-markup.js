'use strict';

// The pages' markup and styles: views with their fragments, and the stylesheet split into per-part files.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  ROOT,
  PUBLIC,
  WEB,
  ESBUILD_VERSION,
  ENTRY,
  VIEWS,
  PAGES,
  allScripts,
  filesUnder,
  writeAtomic,
  staticGraph,
} = require('./frontend-layout');

/** Every template under views/, relative to it. */
function viewTemplates() {
  return fs
    .readdirSync(VIEWS, { recursive: true, encoding: 'utf8' })
    .map(f => f.split(path.sep).join('/'))
    .filter(f => f.endsWith('.html'))
    .sort();
}

/**
 * Templates a part imports instead of the page (generic/templates.js), relative to views/: they
 * travel in the part's chunk, not in index.html.
 */
function partTemplates() {
  const found = new Set();
  for (const f of allScripts()) {
    const s = fs.readFileSync(path.join(PUBLIC, 'js', f), 'utf8');
    for (const m of s.matchAll(/from\s+'(\.{1,2}\/[^']+\.html)'/g))
      found.add(
        path
          .relative(VIEWS, path.resolve(PUBLIC, 'js', path.dirname(f), m[1] ?? ''))
          .split(path.sep)
          .join('/'),
      );
  }
  return [...found].sort();
}

/** Both pages and every part template: all markup the build checks. */
function allMarkup() {
  return [
    ...PAGES.map(page => assemblePage(new Set(), page)),
    ...partTemplates().map(f => fs.readFileSync(path.join(VIEWS, f), 'utf8')),
  ];
}

/**
 * A page: views/<root> with every `<!-- include x.html -->` line replaced by that fragment (relative to
 * views/), and the stylesheets of the parts in place of their markers (partStyleLinks). Fragments keep
 * their own indentation, so the page reads like one file.
 * @param {Set<string>} [used] collects the templates taken in
 * @param {string} [root] the page under views/: index.html (the app) or share.html (a share's guest)
 */
function assemblePage(used = new Set(), root = 'index.html') {
  return assembleMarkup(used, root).replace(
    /^([ \t]*)<!-- (mobile )?styles of the parts -->\n/gm,
    (_, indent, mobile) => partStyleLinks(root, !!mobile, indent),
  );
}

/** The page's markup alone, its includes resolved. @param {Set<string>} used @param {string} root */
function assembleMarkup(used, root) {
  /** @param {string} rel @param {string[]} chain @returns {string} */
  const take = (rel, chain) => {
    if (chain.includes(rel)) throw new Error(`[build-frontend] include cycle: ${[...chain, rel].join(' → ')}`);
    const abs = path.join(VIEWS, rel);
    if (!fs.existsSync(abs)) throw new Error(`[build-frontend] ${chain.at(-1) ?? 'views'} includes missing ${rel}`);
    used.add(rel);
    return fs
      .readFileSync(abs, 'utf8')
      .replace(/^[ \t]*<!-- include (\S+\.html) -->\n/gm, (_, inc) => take(inc, [...chain, rel]));
  };
  return take(root, []);
}

/** The media query of mobile.css, the same for every part's share of it. */
const MOBILE_MEDIA = '(max-width: 900px), (max-height: 500px)';

/**
 * The links to the parts' stylesheets: on the app's page in a template, from which core/part-styles.js
 * takes a part's link when the part loads; on the share page as links, because the guest's viewer shows
 * every view at once.
 * @param {string} root @param {boolean} mobile @param {string} indent
 */
function partStyleLinks(root, mobile, indent) {
  const buckets = [...styleSplit()[mobile ? 'mobile' : 'desktop'].keys()].filter(b => b !== 'boot');
  const link = (/** @type {string} */ b) =>
    `<link rel="stylesheet" href="/${styleFile(b, mobile)}?v=1"${root === 'index.html' ? ` data-part="${b}"` : ''}${
      mobile ? ` media="${MOBILE_MEDIA}"` : ''
    }>`;
  if (root !== 'index.html') return buckets.map(b => `${indent}${link(b)}\n`).join('');
  return `${indent}<template class="part-styles">${buckets.map(link).join('')}</template>\n`;
}

/** Where a bucket's stylesheet lies in the web root. @param {string} bucket @param {boolean} mobile */
const styleFile = (bucket, mobile) =>
  bucket === 'boot' ? (mobile ? 'mobile.css' : 'styles.css') : `css/${bucket}${mobile ? '.mobile' : ''}.css`;

/**
 * The parts main.js registers and the modules each imports, relative to public/js.
 * @returns {[string, string[]][]}
 */
function partImports() {
  return fs
    .readFileSync(path.join(PUBLIC, ENTRY), 'utf8')
    .split('registerPart(')
    .slice(1)
    .map(
      chunk =>
        /** @type {[string, string[]]} */ ([
          /^\s*'([\w-]+)'/.exec(chunk)?.[1] ?? '',
          [...chunk.matchAll(/import\('\.\/([^']+\.js)'\)/g)].map(m => m[1] ?? ''),
        ]),
    )
    .filter(([name, imports]) => name && imports.length);
}

/** @type {{ desktop: Map<string, string>, mobile: Map<string, string> } | null} */
let _styleSplit = null;

/**
 * styles.css and mobile.css split by who uses a rule (scripts/split-styles.js): the login page, the app,
 * or one part; once per run.
 */
function styleSplit() {
  if (_styleSplit) return _styleSplit;
  const { splitStyles } = require('./split-styles');
  const read = (/** @type {string} */ f) => fs.readFileSync(f, 'utf8');
  /** @param {string[]} files */
  const templatesOf = files =>
    files.flatMap(f =>
      [...read(f).matchAll(/from\s+'(\.{1,2}\/[^']+\.html)'/g)].map(m =>
        read(path.resolve(path.dirname(f), m[1] ?? '')),
      ),
    );
  /** @param {string[]} files */
  const texts = files => [...files.map(read), ...templatesOf(files)];
  const bootFiles = new Set(staticGraph(path.basename(ENTRY)));
  const appFiles = staticGraph('app-entry.js').filter(f => !bootFiles.has(f));
  const shared = new Set([...bootFiles, ...appFiles]);
  /** @type {import('./split-styles').Sources} */
  const sources = {
    boot: [...texts([...bootFiles, path.join(PUBLIC, 'js', 'theme-boot.js')]), assembleMarkup(new Set(), 'index.html')],
    app: texts(appFiles),
    parts: Object.fromEntries(
      partImports()
        .filter(([name]) => name !== 'app')
        .map(([name, imports]) => [
          name,
          texts([...new Set(imports.flatMap(staticGraph))].filter(f => !shared.has(f))),
        ]),
    ),
  };
  _styleSplit = {
    desktop: splitStyles(read(path.join(PUBLIC, 'styles.css')), sources),
    mobile: splitStyles(read(path.join(PUBLIC, 'mobile.css')), sources),
  };
  return _styleSplit;
}

/**
 * Writes every bucket of styleSplit(), minified: the login page's share as styles.css and mobile.css,
 * the rest under css/.
 * @param {string} [root] the web root
 */
function writeStyles(root = WEB) {
  const local = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild');
  const [cmd, prefix] = fs.existsSync(local) ? [local, []] : ['npx', ['--yes', `esbuild@${ESBUILD_VERSION}`]];
  const written = new Set();
  for (const [kind, buckets] of Object.entries(styleSplit()))
    for (const [bucket, css] of buckets) {
      const rel = styleFile(bucket, kind === 'mobile');
      const out = execFileSync(cmd, [...prefix, '--loader=css', '--minify', '--log-level=warning'], {
        input: css,
        stdio: ['pipe', 'pipe', 'inherit'],
        maxBuffer: 64 * 1024 * 1024,
      });
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      writeAtomic(path.join(root, rel), out.toString('utf8'));
      written.add(rel);
    }
  for (const rel of filesUnder(path.join(root, 'css')).map(f => `css/${f}`))
    if (!written.has(rel) && rel.endsWith('.css')) fs.rmSync(path.join(root, rel), { force: true });
}

module.exports = { viewTemplates, partTemplates, allMarkup, assemblePage, styleSplit, writeStyles, partImports };
