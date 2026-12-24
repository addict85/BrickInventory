#!/usr/bin/env node
'use strict';

/**
 * The delivered app bundle with code splitting (scripts/frontend-delivery.js runs this file in a child
 * process, because esbuild takes plugins only in its asynchronous API).
 *
 * esbuild puts every module into the chunk of the exact set of entries that reach it, so the modules the
 * start page needs were spread over some sixty small files: over HTTP/1.1 each costs a round trip on one
 * of six connections. Every part therefore also imports the start page's modules, and every part that
 * only opens with a session the app's modules: they share one set and one chunk each. Nothing runs
 * earlier for it, since those modules have always run before such a part loads.
 */

const path = require('node:path');
const fs = require('node:fs');
const { PUBLIC, ENTRY, OUT_REL, CHUNKS_REL, staticGraph } = require('./frontend-layout');
const { partImports } = require('./frontend-markup');

/** Parts the login page may load before the app exists (login-panels.js, the licences in its footer). */
const BEFORE_APP = new Set(['app', 'setup', 'licenses']);

/** The shared imports each part root gets: absolute paths of the modules, per barrel. */
function barrels() {
  const entry = path.join(PUBLIC, ENTRY);
  const boot = staticGraph(path.basename(ENTRY)).filter(f => f !== entry);
  const bootSet = new Set([entry, ...boot]);
  const appEntry = path.join(PUBLIC, 'js', 'app-entry.js');
  const app = staticGraph('app-entry.js').filter(f => f !== appEntry && !bootSet.has(f));
  /** @type {Map<string, string[]>} part root → barrels */
  const roots = new Map();
  for (const [name, imports] of partImports())
    for (const rel of imports) {
      const file = path.join(PUBLIC, 'js', rel);
      roots.set(file, [...(roots.get(file) ?? []), 'boot', ...(BEFORE_APP.has(name) ? [] : ['app'])]);
    }
  return { modules: { boot, app }, roots };
}

/** @param {string} outdir */
async function build(outdir) {
  const esbuild = require('esbuild');
  const { modules, roots } = barrels();
  /** @type {import('esbuild').Plugin} */
  const shared = {
    name: 'shared-chunks',
    setup(b) {
      b.onResolve({ filter: /^shared-chunk:/ }, a => ({
        path: a.path.slice('shared-chunk:'.length),
        namespace: 'shared-chunk',
      }));
      b.onLoad({ filter: /.*/, namespace: 'shared-chunk' }, a => ({
        contents: (modules[/** @type {'boot' | 'app'} */ (a.path)] ?? [])
          .map(f => `import ${JSON.stringify(f)};`)
          .join('\n'),
        resolveDir: path.join(PUBLIC, 'js'),
        loader: 'js',
      }));
      b.onLoad({ filter: /\.js$/ }, a => {
        const names = roots.get(a.path);
        if (!names) return undefined;
        const head = [...new Set(names)].map(n => `import 'shared-chunk:${n}';`).join('');
        return { contents: `${head}${fs.readFileSync(a.path, 'utf8')}`, loader: 'js' };
      });
    },
  };
  await esbuild
    .build({
      entryPoints: [path.join(PUBLIC, ENTRY)],
      bundle: true,
      charset: 'utf8',
      loader: { '.html': 'text' },
      logLevel: 'warning',
      format: 'esm',
      splitting: true,
      minify: true,
      outdir,
      metafile: true,
      entryNames: path.basename(OUT_REL, '.js'),
      chunkNames: `${path.basename(CHUNKS_REL)}/[name]-[hash]`,
      plugins: [shared],
    })
    .then(r => fs.writeFileSync(path.join(outdir, 'meta.json'), JSON.stringify(r.metafile)));
}

if (require.main === module) {
  const outdir = process.argv[2];
  if (!outdir) throw new Error('usage: frontend-split.js <outdir>');
  build(outdir).catch(e => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { barrels };
