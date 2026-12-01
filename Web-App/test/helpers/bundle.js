/**
 * The bundle (public/js/app.bundle.js) is a product and not in git.
 * Every test that reads it or starts a server with a UI fetches it
 * here; the build itself is only in scripts/build-frontend.js.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { OUT_REL, placeBundleSafe } = require('../../scripts/build-frontend');

const ROOT = path.join(__dirname, '..', '..');
const BUNDLE_FILE = path.join(ROOT, 'public', OUT_REL);

/**
 * A bundle from main.js plus `extra` (source text with imports relative to
 * public/js), for example to put the registry on window. The shipped
 * bundle stays unchanged; the file is deleted at process end.
 * Usage: `process.env.TEST_BUENDEL = buildTestbuendel(…)` before helpers/oberflaeche.
 * @param {string} name
 * @param {string} extra
 */
function buildTestBundle(name, extra) {
  const esbuild = require(path.join(ROOT, 'node_modules', 'esbuild'));
  const { allowedStyles } = require('../../scripts/build-frontend');
  const target = path.join(os.tmpdir(), `${name}-${process.pid}.js`);
  esbuild.buildSync({
    stdin: {
      contents: `import './main.js';\n${extra}`,
      resolveDir: path.join(ROOT, 'public', 'js'),
      loader: 'js',
      sourcefile: `${name}-einstieg.js`,
    },
    bundle: true,
    format: 'iife',
    charset: 'utf8',
    outfile: target,
    logLevel: 'error',
    define: { __ALLOWED_STYLES__: JSON.stringify(allowedStyles()) },
  });
  process.on('exit', () => fs.rmSync(target, { force: true }));
  return target;
}

/** @type {Map<string, string>} */
const _moduleBundles = new Map();

/**
 * Real frontend modules in a jsdom window, bundled by esbuild like the shipped bundle but without
 * main.js: a test drives one view without booting the whole app. `w.__modules[name]` holds the
 * exports of each module; `w.fetch` answers through `o.fetch`.
 * @param {Record<string, string>} modules name → file in public/js, e.g. { catalog: 'catalog.js' }
 * @param {{ html?: string, url?: string, before?: (w: any) => void, fetch?: (url: string, init: any) => any }} [o]
 */
function moduleWindow(modules, o = {}) {
  const key = JSON.stringify(modules);
  let file = _moduleBundles.get(key);
  if (!file) {
    const esbuild = require(path.join(ROOT, 'node_modules', 'esbuild'));
    const { allowedStyles } = require('../../scripts/build-frontend');
    const names = Object.keys(modules);
    const contents =
      names.map((n, i) => `import * as m${i} from './${modules[n]}';`).join('\n') +
      `\nwindow.__modules = { ${names.map((n, i) => `${JSON.stringify(n)}: m${i}`).join(', ')} };\n`;
    file = path.join(os.tmpdir(), `modules-${process.pid}-${_moduleBundles.size}.js`);
    esbuild.buildSync({
      stdin: { contents, resolveDir: path.join(ROOT, 'public', 'js'), loader: 'js', sourcefile: 'modules-entry.js' },
      bundle: true,
      format: 'iife',
      charset: 'utf8',
      outfile: file,
      logLevel: 'error',
      define: { __ALLOWED_STYLES__: JSON.stringify(allowedStyles()) },
    });
    const built = file;
    process.on('exit', () => fs.rmSync(built, { force: true }));
    _moduleBundles.set(key, file);
  }
  const { JSDOM } = require(path.join(ROOT, 'node_modules', 'jsdom'));
  const dom = new JSDOM(o.html ?? '<!doctype html><html><body></body></html>', {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: o.url ?? 'http://localhost/',
  });
  const w = dom.window;
  if (o.fetch) {
    const answer = o.fetch;
    w.fetch = async (/** @type {string} */ url, /** @type {any} */ init = {}) => {
      const data = await answer(String(url).replace(/^\/api/, ''), init);
      return {
        ok: (data?.$status ?? 200) < 400,
        status: data?.$status ?? 200,
        headers: { get: () => 'application/json' },
        json: async () => JSON.parse(JSON.stringify(data)),
      };
    };
  }
  // index.html loads the dictionaries as separate <script> tags.
  for (const l of ['de', 'en']) w.eval(fs.readFileSync(path.join(ROOT, 'public', 'locales', `${l}.js`), 'utf8'));
  o.before?.(w);
  new (require('node:vm').Script)(fs.readFileSync(file, 'utf8'), { filename: file }).runInContext(
    dom.getInternalVMContext(),
  );
  return w;
}

module.exports = { BUNDLE_FILE, placeBundleSafe, buildTestBundle, moduleWindow };
