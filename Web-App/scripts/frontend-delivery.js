'use strict';

// What the server delivers: the dictionary split into the signed-out part and the rest, and the precache list.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  WEB,
  ENTRY,
  OUT_REL,
  CHUNKS_REL,
  PRECACHE_REL,
  SHARE_PRECACHE_REL,
  PRELOAD_REL,
  PUBLIC,
  SHARE_ENTRY,
  SHARE_OUT_REL,
  PAGES,
  writeAtomic,
  esbuild,
  staticGraph,
} = require('./frontend-layout');
const { assemblePage, partImports } = require('./frontend-markup');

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
    execFileSync(process.execPath, [path.join(__dirname, 'frontend-split.js'), temp], { stdio: 'inherit' });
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
    writePreloads(path.join(temp, 'meta.json'), jsDir, locales);
    fs.renameSync(path.join(temp, path.basename(OUT_REL)), path.join(jsDir, path.basename(OUT_REL)));
    fs.renameSync(
      path.join(temp, 'share', path.basename(SHARE_OUT_REL)),
      path.join(jsDir, path.basename(SHARE_OUT_REL)),
    );
    const shareStart = startupFiles(jsDir, path.basename(SHARE_OUT_REL)).startup.slice(1);
    fs.writeFileSync(
      path.join(jsDir, path.basename(SHARE_PRECACHE_REL)),
      JSON.stringify(shareStart.map(f => `/js/${f}`).sort()),
    );
    for (const f of fs.readdirSync(chunksDir))
      if (!fresh.includes(f)) fs.rmSync(path.join(chunksDir, f), { force: true });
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
 * The chunks the entry imports statically and those each part (main.js registerPart) adds, as
 * addresses: the start page names them as module preloads, so the browser fetches a level of imports
 * at once instead of discovering one after the other (src/profile/indexHtml.ts).
 * @param {string} metaFile esbuild's metafile of the app build
 * @param {string} jsDir
 * @param {{ lang: string, restName: string }[]} locales
 */
function writePreloads(metaFile, jsDir, locales) {
  /** @type {{ outputs: Record<string, { entryPoint?: string, imports: { path: string, kind: string }[] }> }} */
  const meta = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
  const url = (/** @type {string} */ out) => `/${CHUNKS_REL}/${path.basename(out)}`;
  /** @param {string[]} roots @returns {Set<string>} */
  const closure = roots => {
    const seen = new Set();
    const pending = [...roots];
    while (pending.length) {
      const out = /** @type {string} */ (pending.pop());
      if (seen.has(out) || !meta.outputs[out]) continue;
      seen.add(out);
      for (const i of meta.outputs[out].imports) if (i.kind === 'import-statement') pending.push(i.path);
    }
    return seen;
  };
  const outputOf = (/** @type {string} */ source) =>
    Object.keys(meta.outputs).find(k => {
      const e = meta.outputs[k]?.entryPoint;
      return e !== undefined && path.resolve(e) === path.join(PUBLIC, 'js', source);
    });
  const entryOut = Object.keys(meta.outputs).find(k => path.basename(k) === path.basename(OUT_REL));
  const entry = closure(entryOut ? [entryOut] : []);
  /** @type {Record<string, string[]>} */
  const parts = {};
  for (const [name, imports] of partImports()) {
    const roots = imports.map(outputOf).filter(o => o !== undefined);
    parts[name] = [...closure(roots)]
      .filter(o => !entry.has(o))
      .map(url)
      .sort();
  }
  const preloads = {
    entry: [...entry]
      .filter(o => o !== entryOut)
      .map(url)
      .sort(),
    parts,
    locales: Object.fromEntries(locales.map(l => [l.lang, `/${CHUNKS_REL}/${l.restName}`])),
  };
  fs.writeFileSync(path.join(jsDir, path.basename(PRELOAD_REL)), JSON.stringify(preloads));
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

module.exports = { splitLocales, buildDelivery, startupFiles };
