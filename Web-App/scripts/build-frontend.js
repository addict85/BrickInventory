#!/usr/bin/env node
'use strict';

/**
 * Bundles and minifies the frontend into the web root dist/public: the sources under public/ and views/
 * stay as they are in git, and everything the server delivers is built or copied there.
 */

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
 * Checks that every file either hangs in the module graph or is deliberately
 * excluded, and that the layer lists only name files that exist.
 * A newly created .js that nobody imports would otherwise silently be missing.
 */
function checkComplete() {
  const stray = allScripts().filter(f => f.includes('/') && !isAppModule(f));
  if (stray.length) {
    console.error(`[build-frontend] Not in a layer directory (${TIERS.join(', ')}): ${stray.join(', ')}`);
    process.exit(1);
  }
  const used = new Set();
  for (const page of PAGES) assemblePage(used, page);
  const parts = partTemplates();
  const missingPart = parts.filter(f => !fs.existsSync(path.join(VIEWS, f)));
  if (missingPart.length) {
    console.error(`[build-frontend] Parts import missing templates: ${missingPart.join(', ')}`);
    process.exit(1);
  }
  const twice = parts.filter(f => used.has(f));
  if (twice.length) {
    console.error(`[build-frontend] Templates both in the page and in a part: ${twice.join(', ')}`);
    process.exit(1);
  }
  const unused = viewTemplates().filter(f => !used.has(f) && !parts.includes(f) && !PAGES.includes(f));
  if (unused.length) {
    console.error(`[build-frontend] Templates under views/ that nothing includes: ${unused.join(', ')}`);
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
    for (const m of s.matchAll(/from\s+'(\.{1,2}\/[^']+)'|import\s*\(?\s*'(\.{1,2}\/[^']+)'/g))
      pending.push(path.posix.join(path.posix.dirname(f), m[1] || m[2] || ''));
  }
  const orphans = allScripts().filter(f => !STANDALONE.has(f) && !imported.has(f) && f !== 'core/registry.js');
  if (orphans.length) {
    console.error(`[build-frontend] Nicht im Modulgraphen: ${orphans.join(', ')}`);
    console.error('[build-frontend] Import it in js/main.js or list it in STANDALONE.');
    process.exit(1);
  }
}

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
    if (!written.has(rel) && rel.endsWith('.css')) fs.rmSync(path.join(root, rel));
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
    rel === 'styles.css' ||
    rel === 'mobile.css' ||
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
  for (const rel of filesUnder(target)) if (!known.has(rel) && !isProduct(rel)) fs.rmSync(path.join(target, rel));
  return copied;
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

/** The keys of the top-level entries of an object literal that starts at `open` (`{`). */
function objectKeys(/** @type {string} */ s, /** @type {number} */ open) {
  const keys = [];
  let depth = 0;
  let entry = '';
  for (let i = open; i < s.length; i++) {
    const c = s[i] ?? '';
    depth += bracketStep(c);
    const ends = depth === 0 || (depth === 1 && c === ',');
    if (!ends) {
      if (!(depth === 1 && c === '{' && i === open)) entry += c;
      continue;
    }
    const key = /^\s*(?:async\s+)?([A-Za-z_$][\w$]*)/.exec(entry)?.[1];
    if (key) keys.push(key);
    entry = '';
    if (depth === 0) return keys;
  }
  return keys;
}

/** @param {string} c @returns {number} */
function bracketStep(c) {
  if (!c) return 0;
  if ('{(['.includes(c)) return 1;
  return '})]'.includes(c) ? -1 : 0;
}

/**
 * The dispatcher (js/generic/actions.js) rejects a non-click handler that ACTION_EVENTS does not list for
 * its event, with only a console warning: every such name in the markup must stand there, and every entry
 * must still be used, or the list outlives the markup.
 * @param {string[]} texts markup and modules without comments
 * @param {Record<string, string[]>} events ACTION_EVENTS from js/core/action-events.js
 * @param {Set<string>} [own] names the log viewer dispatches itself, in its own window
 * @returns {string[]}
 */
function actionEventProblems(texts, events, own = new Set()) {
  /** @type {Map<string, Set<string>>} */
  const used = new Map(Object.keys(events).map(type => [type, new Set()]));
  for (const s of texts)
    for (const m of s.matchAll(/data-(change|input|blur|keydown)="([A-Za-z_$][\w$]*)"/g))
      used.get(m[1] ?? '')?.add(m[2] ?? '');
  return [...used].flatMap(([type, names]) => eventListProblems(type, names, events[type] ?? [], own));
}

/** @param {string} type @param {Set<string>} names @param {string[]} listed @param {Set<string>} own */
function eventListProblems(type, names, listed, own) {
  const missing = [...names].filter(n => !listed.includes(n) && !own.has(n));
  const unused = listed.filter(n => !names.has(n));
  return [
    ...missing.map(n => `data-${type}="${n}" is missing from ACTION_EVENTS.${type} (js/core/action-events.js)`),
    ...unused.map(n => `ACTION_EVENTS.${type} lists ${n}, but no markup has data-${type}="${n}"`),
  ];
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
  const texts = [
    ...allMarkup(),
    ...[...appModule().map(m => `js/${m}`), SHARE_ENTRY, `js/${GUEST_ENTRY}`].map(f =>
      fs.readFileSync(path.join(PUBLIC, f), 'utf8'),
    ),
  ].map(text => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1'));
  const { ACTION_EVENTS } = require(path.join(PUBLIC, 'js', 'core', 'action-events.js'));
  const events = actionEventProblems(texts, ACTION_EVENTS, own);
  if (events.length) {
    console.error(`[build-frontend] ${events.join('\n[build-frontend] ')}`);
    process.exit(1);
  }
  for (const s of texts) {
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
 * The CSP drops style attributes, and js/core/styles.js no longer turns data-style into one: such an
 * attribute would silently do nothing. Visibility goes through `hidden`, layout through classes.
 */
function checkNoInlineStyle() {
  const files = appModule().map(m => `js/${m}`);
  const found = [
    ...(allMarkup().some(m => /\bdata-style=/.test(m)) ? ['views/'] : []),
    ...files.filter(f => /\bdata-style=/.test(fs.readFileSync(path.join(PUBLIC, f), 'utf8'))),
  ];
  if (found.length) {
    console.error(`[build-frontend] data-style has no effect (use hidden or a class): ${found.join(', ')}`);
    process.exit(1);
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
  'views/partslist/build-list.js',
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

/**
 * The keys the signed-out pages use: every literal key and every key under a `prefix.${…}` in the code
 * both entries run at start, and every key in the markup of both pages. What is left goes to the
 * dictionary's rest, which the app and the guest's viewer load first (i18n.js restOfLanguage).
 * @param {Set<string>} known every key of the German dictionary
 */
function signedOutKeys(known) {
  const texts = [
    ...[ENTRY, SHARE_ENTRY].flatMap(e => staticGraph(path.relative('js', e))).map(f => fs.readFileSync(f, 'utf8')),
    ...PAGES.map(page => assemblePage(new Set(), page)),
  ];
  const keys = new Set();
  for (const text of texts) keysIn(text, known, keys);
  return keys;
}

/** Literal keys, and every key a template prefix can complete to.
 * @param {string} text @param {Set<string>} known @param {Set<string>} keys */
function keysIn(text, known, keys) {
  for (const m of text.matchAll(/['"`]([a-z][\w-]*(?:\.[\w-]+)+)['"`]/g)) if (m[1] && known.has(m[1])) keys.add(m[1]);
  for (const m of text.matchAll(/`([a-z][\w-]*\.[\w.-]*)\$\{/g))
    for (const k of known) if (k.startsWith(m[1] ?? '')) keys.add(k);
}

/**
 * Splits every core dictionary: <lang>.js keeps the signed-out pages' texts and names the module with the
 * rest, a chunk with its content hash in the name (immutable, in the worker's precache).
 * @returns {{ lang: string, page: string, rest: string, restName: string }[]}
 */
function splitLocales() {
  const L = require('./generate/locales');
  const keep = signedOutKeys(new Set(Object.keys(L.core('de'))));
  return L.languages().map(lang => {
    const all = L.core(lang);
    const global = `I18N_${lang.toUpperCase()}`;
    const pick = (/** @type {boolean} */ signedOut) =>
      Object.fromEntries(Object.entries(all).filter(([k]) => keep.has(k) === signedOut));
    const rest = `export default ${JSON.stringify(pick(false))};\n`;
    const hash = require('node:crypto').createHash('sha256').update(rest).digest('base64url').slice(0, 10);
    const restName = `locale-${lang}-${hash}.js`;
    const page =
      `window.${global}=${JSON.stringify(pick(true))};\n` +
      `window.${global}_REST=${JSON.stringify(`/${CHUNKS_REL}/${restName}`)};\n`;
    return { lang, page, rest, restName };
  });
}

/**
 * The delivered bundle: an ES module at js/app.bundle.js and its chunks under js/chunks/. Built
 * next to the target and moved in chunks first, entry last, so a reader never sees an entry whose
 * chunks are missing; chunks of earlier builds are removed afterwards.
 * The core dictionaries go to `localeDir`, their rests beside the chunks (splitLocales).
 * @param {string} [jsDir] directory that receives app.bundle.js and chunks/
 * @param {string} [localeDir] directory that receives <lang>.js
 */
function buildDelivery(jsDir = path.join(WEB, 'js'), localeDir = path.join(WEB, 'locales')) {
  const temp = path.join(jsDir, `.build-${process.pid}`);
  const chunksDir = path.join(jsDir, path.basename(CHUNKS_REL));
  const locales = splitLocales();
  try {
    esbuild([
      '--format=esm',
      '--splitting',
      '--minify',
      `--outdir=${temp}`,
      `--metafile=${path.join(temp, 'meta.json')}`,
      `--entry-names=${path.basename(OUT_REL, '.js')}`,
      `--chunk-names=${path.basename(CHUNKS_REL)}/[name]-[hash]`,
    ]);
    // The guest page loads its viewer on demand (guest-app.js); its chunks share the directory under a
    // prefix of their own, so the two builds never write the same name.
    esbuild(
      [
        '--format=esm',
        '--splitting',
        '--minify',
        `--outdir=${path.join(temp, 'share')}`,
        `--entry-names=${path.basename(SHARE_OUT_REL, '.js')}`,
        `--chunk-names=${path.basename(CHUNKS_REL)}/share-[name]-[hash]`,
      ],
      SHARE_ENTRY,
    );
    const moved = [
      ...fs
        .readdirSync(path.join(temp, path.basename(CHUNKS_REL)))
        .map(f => path.join(temp, path.basename(CHUNKS_REL), f)),
      ...(fs.existsSync(path.join(temp, 'share', path.basename(CHUNKS_REL)))
        ? fs
            .readdirSync(path.join(temp, 'share', path.basename(CHUNKS_REL)))
            .map(f => path.join(temp, 'share', path.basename(CHUNKS_REL), f))
        : []),
    ];
    for (const l of locales) {
      const file = path.join(temp, path.basename(CHUNKS_REL), l.restName);
      fs.writeFileSync(file, l.rest);
      moved.push(file);
    }
    const fresh = moved.map(f => path.basename(f));
    fs.mkdirSync(chunksDir, { recursive: true });
    for (const f of moved) fs.renameSync(f, path.join(chunksDir, path.basename(f)));
    fs.mkdirSync(localeDir, { recursive: true });
    for (const l of locales) writeAtomic(path.join(localeDir, `${l.lang}.js`), l.page);
    writePrecache(
      path.join(temp, 'meta.json'),
      jsDir,
      locales.map(l => l.restName),
    );
    fs.renameSync(path.join(temp, path.basename(OUT_REL)), path.join(jsDir, path.basename(OUT_REL)));
    fs.renameSync(
      path.join(temp, 'share', path.basename(SHARE_OUT_REL)),
      path.join(jsDir, path.basename(SHARE_OUT_REL)),
    );
    for (const f of fs.readdirSync(chunksDir)) if (!fresh.includes(f)) fs.rmSync(path.join(chunksDir, f));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

/**
 * The app's chunks (static and lazy) for the service worker's precache (src/profile/serviceWorker.ts): the
 * page names only the entry, so without this list an offline start found no chunk of a view. The names
 * carry their content hash, so they need no stamp.
 * @param {string} metaFile esbuild's metafile of the app build
 * @param {string} jsDir
 * @param {string[]} [extra] further chunk names (the dictionaries' rests)
 */
function writePrecache(metaFile, jsDir, extra = []) {
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const chunks = [
    ...Object.keys(meta.outputs)
      .filter(k => k.endsWith('.js') && path.basename(path.dirname(k)) === path.basename(CHUNKS_REL))
      .map(k => path.basename(k)),
    ...extra,
  ]
    .map(f => `/${CHUNKS_REL}/${f}`)
    .sort();
  fs.writeFileSync(path.join(jsDir, path.basename(PRECACHE_REL)), JSON.stringify(chunks));
}

/**
 * What the page loads at startup: the entry and every chunk it imports statically, transitively.
 * The rest (import()) waits until a part is asked for.
 * @param {string} [jsDir]
 * @param {string} [entry] the entry whose start is meant: the app's or the guest page's
 * @returns {{ startup: string[], onDemand: string[] }} paths relative to jsDir
 */
function startupFiles(jsDir = path.join(WEB, 'js'), entry = path.basename(OUT_REL)) {
  const startup = new Set();
  const pending = [entry];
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
  fs.writeFileSync(path.join(target, 'third-party-licenses.json'), `${JSON.stringify(entries)}\n`);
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
