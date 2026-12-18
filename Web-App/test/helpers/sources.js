/**
 * The built server for tests: buildAndRequire() compiles to dist/ and loads modules with this test file's
 * services, database access and clock; mounting() and mountRouters() take the API routers from startup/app.ts.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

/**
 * Builds the .ts sources to dist/ (never next to the sources) and returns a
 * require helper for it: `buildAndRequire()('src/sets/index.js')`.
 */
let _built = false;

/** @returns {number} 0 if the directory does not exist
 * @param {string} dir
 * @param {RegExp} match
 */
function newestMtime(dir, match) {
  if (!fs.existsSync(dir)) return 0;
  let newest = 0;
  /** @param {string} d */
  const walk = d => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else if (match.test(e.name)) newest = Math.max(newest, fs.statSync(abs).mtimeMs);
    }
  };
  walk(dir);
  return newest;
}

/** Without this check every test file would rebuild the tree in its own process
 *  and break the test runner's time limit on weak hardware. */
function distIsFresh() {
  const dist = path.join(ROOT, 'dist');
  const distAt = newestMtime(dist, /\.js$/);
  if (!distAt) return false;
  let srcAt = fs.statSync(path.join(ROOT, 'server.ts')).mtimeMs;
  for (const d of ['db', 'src', 'routes', 'jobs', 'clients', 'startup']) {
    srcAt = Math.max(srcAt, newestMtime(path.join(ROOT, d), /\.ts$/));
  }
  // Migrations are .sql and are copied along: a new one counts like a
  // changed source, a deleted one via the time of the directory.
  const mig = path.join(ROOT, 'db/migrations');
  srcAt = Math.max(srcAt, newestMtime(mig, /\.sql$/), fs.existsSync(mig) ? fs.statSync(mig).mtimeMs : 0);
  return distAt >= srcAt;
}

/** Bring dist/ and the bundle up to date with the sources without loading anything from them.
 *  The bundle belongs to it because every server with a UI delivers it. */
function buildDist() {
  if (_built) return;
  require('../../scripts/build-frontend').placeDeliverySafe();
  if (!distIsFresh()) {
    const { execFileSync } = require('node:child_process');
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build-ts.js'), '--outdir', path.join(ROOT, 'dist')], {
      stdio: 'ignore',
    });
  }
  _built = true;
}

/** The test file's access: db/database no longer knows an access of the process;
 *  a test gets it like the server from its entry point, here from here. */
/** @type {any} */
let _testDb = null;
/** @type {any} */
let _ownDb = null;
/** Create the accesses; set by buildAndRequire(). */
/** @type {(() => any) | null} */
let _accessFactory = null;
/** Builds services and contexts of this test file; set by buildAndRequire(). */
/** @type {(() => { d: any, contexts: Record<string, any> }) | null} */
let _serviceFactory = null;
/** @type {{ d: any, contexts: Record<string, any> } | null} */
let _builtOnce = null;
/** Replacements (replaceServices), remembered even before the first build. @type {[string, object][]} */
const _spare = [];

/** The services of this test file: buildServices(testAccess()) as in the server, once per file. */
/** @returns {any} */
function testServices() {
  if (!_serviceFactory) throw new Error('testServices() only after buildAndRequire()');
  if (!_builtOnce) {
    const built = _serviceFactory();
    for (const [b, e] of _spare) Object.assign(built.d[b], e);
    _builtOnce = built;
  }
  return _builtOnce.d;
}

/** The context of a scope (repositories, access, dependencies) for tests that
 *  look inside; the services themselves do not hand it out. */
/** @param {string} area @returns {any} */
function testContext(area) {
  testServices();
  const k = _builtOnce?.contexts[area];
  if (!k) throw new Error(`no context for ${area}`);
  return k;
}

/** Replaces services of a scope for this test file, also for other scopes that
 *  call them via their context (the same object). Before or after the first build.
 * @param {string} area
 */
function replaceServices(area, /** @type {object} */ spare) {
  _spare.push([area, spare]);
  if (_builtOnce) Object.assign(_builtOnce.d[area], spare);
}

/** The public side of a scope (index.js) together with its services of this test file:
 *  whatever index.js does not export is passed on to testServices()[area] on call,
 *  so that a file only builds the services when a test calls them. */
/** @param {string} area @returns {any} */
function areaPage(area) {
  const mod = require(path.join(ROOT, 'dist', 'src', area, 'index.js'));
  return new Proxy(mod, {
    get: (m, n) => (n in m ? m[n] : (/** @type {unknown[]} */ ...a) => testServices()[area][n](...a)),
  });
}

/** Records what the images note (rememberUsed, src/images/imageDemand.ts): at the buffer
 *  itself, so that every path there counts. `end()` stops again. */
/** @param {any} [context] @returns {{ notes: [string, string][], end: () => void }} */
function imageNotes(context = testContext('images')) {
  const buffer = context.compartments.slot('image_demand:buffer', () => new Map());
  /** @type {[string, string][]} */
  const notes = [];
  buffer.set = (/** @type {string} */ url, /** @type {string} */ sn) => {
    notes.push([url, sn]);
    return Map.prototype.set.call(buffer, url, sn);
  };
  return { notes, end: () => delete buffer.set };
}

/** Services of a scope; read access falls back to its context.
 *  Writing goes to the services. */
/** @param {string} area @returns {any} */
function testArea(area) {
  return new Proxy(
    {},
    {
      get: (_z, n) => {
        const d = testServices()[area];
        return n in d ? d[n] : testContext(area)[n];
      },
      set: (_z, n, v) => {
        testServices()[area][n] = v;
        return true;
      },
      has: (_z, n) => n in testServices()[area] || n in testContext(area),
      ownKeys: () => [...new Set([...Reflect.ownKeys(testContext(area)), ...Reflect.ownKeys(testServices()[area])])],
      getOwnPropertyDescriptor: (_z, n) => {
        const d = testServices()[area];
        const source = n in d ? d : testContext(area);
        return n in source ? { value: source[n], enumerable: true, configurable: true, writable: true } : undefined;
      },
    },
  );
}
/** @type {(() => any) | null} */
let _dataFactory = null;
/** The services' image machinery (src/catalog/context.ts): one per file, even if it
 *  calls buildAndRequire() several times, so that a replaced part does not get lost. */
const _imageWorker = {
  loadSetImage: (/** @type {unknown[]} */ ...a) =>
    require(path.join(ROOT, 'dist', 'src/images/setImages.js')).downloadSetImage(testContext('images'), ...a),
  createPreview: (/** @type {unknown[]} */ ...a) =>
    require(path.join(ROOT, 'dist', 'src/images/thumbs.js')).previewFrom(...a),
};

/** The replaced clients of the services (src/externalSources/sources.ts): empty means real. */
/** @type {Record<string, unknown>} */
const _sources = {};

/** The clock of this test file's services (k.clock, settableClock from src/infra/clock.ts): it runs
 *  with the system time, a test jumps over a deadline with ago(ms) instead of waiting it out. */
/** @type {{ now(): number, date(): Date, ago(ms: number): void } | null} */
let _clock = null;
function testClock() {
  if (!_clock) _clock = require(path.join(ROOT, 'dist', 'src/infra/clock.js')).settableClock();
  return _clock;
}

/**
 * A module of dist/ by its path below the Web-App root; untyped, since the tests load the built
 * JavaScript and not the sources.
 * @typedef {(rel: string) => any} DistRequire
 */
/** @returns {DistRequire} */
function buildAndRequire() {
  // In tests every response of a route with a contract runs through its schema (src/http/contractRouter.ts).
  process.env.CHECK_CONTRACT ??= '1';
  // Without NODE_ENV the production rules apply (superuser ban, APP_BASE_URL);
  // outside npm test (and with `@superuser`) the test DB is superuser, and started servers inherit that.
  process.env.NODE_ENV ??= 'test';
  buildDist();
  const V = () => require(path.join(ROOT, 'dist', 'startup/wiring.js'));
  const dbModule = require(path.join(ROOT, 'dist', 'db/database.js'));
  // Like server.ts: the access creates the first account in an empty database.
  const firstStart = () => testServices().registration.createStartAdmin();
  const testDb = () =>
    (_testDb ??= dbModule.createDb(dbModule.dbConfigFromEnvironment(currentConfig()), { firstStart }));
  _accessFactory = testDb;
  // The same wiring as the server (buildServices), built only on first use:
  // a test provides clients via testSources(), even after this call.
  _serviceFactory = () => {
    const contexts = {};
    // The configuration that buildServices passes reads on access: a test that
    // changes a value with environment()/setConfig() also sees it in k.config.
    const d = V().buildServices(testDb(), {
      imageWorker: _imageWorker,
      sources: _sources,
      contexts,
      config: liveConfig(),
      clock: testClock(),
    });
    return { d, contexts };
  };
  // The owner creates test data (bypassing row security, without FORCE); the code
  // under test queries via testDb() as the runtime role as in production (helpers/own-db.js).
  const ownDb = () => (_ownDb ??= ownerAccess(dbModule, testDb, firstStart));
  _dataFactory = ownDb;
  return rel => {
    const m = withContext(rel, require(path.join(ROOT, 'dist', rel)));
    return rel.startsWith('routes/') ? withRequestAccount(m) : m;
  };
}

/** Inner services of a scope take the context as their first parameter (src/infra/area.ts).
 *  A test that loads such a module directly calls them with the context of this test file. */
const _withContext = new Map();
const CONTEXT_FN =
  /^(?:export )?(?:async )?function (\w+)(?:<[^(]*>)?\(\s*kx?: \w+Context\b|^(?:export )?const (\w+) = (?:async )?\(\s*kx?: \w+Context\b/gm;
/** The names of the context services of a source, also passed-on ones (export { a as b } [from './x']).
 * @param {string} ts
 */
function contextNames(ts, depth = 0) {
  const source = fs.existsSync(ts) ? fs.readFileSync(ts, 'utf8') : '';
  const names = new Set([...source.matchAll(CONTEXT_FN)].map(x => x[1] || x[2]));
  if (depth < 2)
    for (const i of source.matchAll(/^import \{([^}]*)\} from '(\.[^']+)';/gm)) {
      const there = contextNames(path.join(path.dirname(ts), `${i[2]}.ts`), depth + 1);
      for (const n of i[1].split(',').map(x => x.trim())) if (there.has(n)) names.add(n);
    }
  // `export * from './x'`: a module split in two still offers the services of both halves.
  if (depth < 2)
    for (const e of source.matchAll(/^export \* from '(\.[^']+)';/gm))
      for (const n of contextNames(path.join(path.dirname(ts), `${e[1]}.ts`), depth + 1)) names.add(n);
  for (const e of source.matchAll(/^export \{([^}]*)\}(?: from '(\.[^']+)')?;/gm)) {
    const quellNames = e[2] && depth < 2 ? contextNames(path.join(path.dirname(ts), `${e[2]}.ts`), depth + 1) : names;
    for (const part of e[1].split(',')) {
      const [a, b = a] = part.trim().split(/\s+as\s+/);
      if (a && quellNames.has(a)) names.add(b);
    }
  }
  return names;
}
/** @param {string} rel @param {Record<string, any>} mod a module of dist/ */
function withContext(rel, mod) {
  const m = /^src\/(\w+)\/(?!index\.js$|area\.js$|context\.js$|repository\/|http\/)[\w/]+\.js$/.exec(rel);
  if (!m || !fs.existsSync(path.join(ROOT, 'src', m[1], 'area.ts'))) return mod;
  if (!_withContext.has(rel)) {
    const names = contextNames(path.join(ROOT, rel.replace(/\.js$/, '.ts')));
    const area = () => testContext(m[1]);
    _withContext.set(
      rel,
      names.size
        ? new Proxy(mod, {
            get: (target, n) =>
              typeof n === 'string' && names.has(n) && typeof target[n] === 'function'
                ? (/** @type {unknown[]} */ ...a) => target[n](area(), ...a)
                : target[/** @type {string} */ (n)],
          })
        : mod,
    );
  }
  return _withContext.get(rel);
}

/** The owner's access if the run separates roles, otherwise the test access itself.
 * Whoever closes one of the two pools closes both: it used to be one.
 * @param {Record<string, any>} dbModule dist/db/database.js
 * @param {() => import('./db').TestDb} testDb
 * @param {() => unknown} firstStart */
function ownerAccess(dbModule, testDb, firstStart) {
  const url = process.env.TEST_DB_OWN_URL;
  if (!url || url === process.env.DATABASE_URL) return testDb();
  const k = dbModule.dbConfigFromEnvironment(currentConfig());
  // Like server.ts: the first start creates the first account in the system context.
  const { inSystemContext } = require(path.join(ROOT, 'dist', 'src/infra/accountContext.js'));
  const own = dbModule.createDb(
    { ...k, connection: { connectionString: url }, system: null },
    { firstStart: () => inSystemContext('start', firstStart) },
  );
  const app = testDb();
  const endings = [own.pool, app.pool].map((/** @type {import('./db').TestPool} */ p) => {
    const end = p.end.bind(p);
    /** @type {Promise<void> | null} */
    let closed = null;
    return { p, close: () => (closed ??= end()) };
  });
  for (const { p } of endings) p.end = () => Promise.all(endings.map(e => e.close())).then(() => {});
  return own;
}

/** Like startup/app.ts (rememberRequest before all routes): a router from routes/ that a test
 * mounts itself runs in the account of its request, otherwise it would see nothing under row security.
 * @param {any} m a module of dist/routes or a router: built JavaScript, untyped like DistRequire
 * @returns {any} */
function withRequestAccount(m) {
  const isRouter = (/** @type {any} */ x) =>
    typeof x === 'function' && Array.isArray(x.stack) && typeof x.handle === 'function';
  if (!isRouter(m)) return m;
  const { asRequest } = require(path.join(ROOT, 'dist', 'src/infra/accountContext.js'));
  const { errorResponse } = require(path.join(ROOT, 'dist', 'src/http/httpResponse.js'));
  const { checkContract } = require(path.join(ROOT, 'dist', 'src/http/contractRouter.js'));
  // Like startup/app.ts: the app attaches the error path and the response check, not the router.
  const k = liveConfig();
  /**
   * @param {import('express').Request} req
   * @param {import('express').Response} res
   * @param {import('express').NextFunction} next
   */
  const nextPos = (req, res, next) => (/** @type {unknown} */ e) =>
    e && e !== 'route' && e !== 'router' ? errorResponse(k)(e, req, res, next) : next();
  const check =
    checkContract(k) ??
    ((
      /** @type {import('express').Request} */ _req,
      /** @type {import('express').Response} */ _res,
      /** @type {() => void} */ go,
    ) => go());
  return new Proxy(m, {
    apply: (target, thisArg, [req, res, next]) =>
      asRequest(req, () => check(req, res, () => target.call(thisArg, req, res, nextPos(req, res, next)))),
  });
}

/** A route module with a factory (baueXRouter(d)) as a router, with the services of this test file
 *  (testServices()); a module without a factory unchanged.
 * @param {DistRequire} _req
 * @param {string} rel
 */
function routerFrom(_req, rel) {
  const m = _req(rel);
  const build = Object.entries(m).find(([n, f]) => /^build\w*Router$/.test(n) && typeof f === 'function');
  // Like startup/app.ts: the built router runs in the account of its request.
  return build ? withRequestAccount(build[1](testServices())) : m;
}

/** The access from createDb() that the wired services of this test file also
 *  use: for code under test that should query as the runtime role as in production.
 *  Only after buildAndRequire().
 * @returns {import('./db').TestDb} */
function testAccess() {
  if (!_accessFactory) throw new Error('testAccess() only after buildAndRequire()');
  return _accessFactory();
}

/** The image machinery that buildServices() of this file got: a test replaces a part
 *  in it instead of bending the module on load. With `t` the replacement applies until the end of the test.
 *  @param {{ after: (f: () => void) => void } | null} [t] @param {Record<string, Function>} [spare] */
function testImageWorker(t, spare = {}) {
  const prior = { ..._imageWorker };
  Object.assign(_imageWorker, spare);
  t?.after(() => Object.assign(_imageWorker, prior));
  return _imageWorker;
}

/** Calls f on behalf of an account like a request (asRequest): the code under test sees
 *  only its household under row security, as in production.
 *  @template T @param {number} uid @param {() => T} f @param {{ admin?: boolean }} [o] @returns {T} */
function asAccount(uid, f, o = {}) {
  const { asRequest } = require(path.join(ROOT, 'dist', 'src/infra/accountContext.js'));
  return asRequest({ apiUser: { user_id: uid, is_admin: !!o.admin } }, f);
}

/** Replaces external sources (Rebrickable, BrickLink, Brickset; names as in buildSources(), src/externalSources/sources.ts)
 *  at the wiring instead of bending modules on load. With `t` until the end of the test.
 *  @param {{ after: (f: () => void) => void } | null} t @param {Record<string, unknown>} spare */
function testSources(t, spare) {
  Object.assign(_sources, spare);
  t?.after(() => {
    for (const k of Object.keys(spare)) delete _sources[k];
  });
  return _sources;
}

/** The owner's access for test data: it writes past row security so that
 *  a test creates rows of arbitrary accounts. Only built on first use so that a
 *  test file can still set the environment after the call. Only after buildAndRequire().
 * @returns {import('./db').TestDb} */
function testData() {
  if (!_dataFactory) throw new Error('testData() only after buildAndRequire()');
  return _dataHandle;
}
const _dataHandle = new Proxy(/** @type {any} */ ({}), { get: (_z, k) => _dataFactory?.()[k] });

/** Switches environment variables (undefined deletes) and lets config() reread
 *  them: the server reads them once at startup (src/infra/config.ts).
 * @param {Record<string, string | undefined>} values */
function environment(values) {
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  // Not loaded yet: the first config() call reads the new values anyway.
  const filePath = path.join(ROOT, 'dist', 'src/infra/config.js');
  if (require.cache[filePath]) require(filePath).readConfigNew();
}

/** Both language files together: i18n.js alone delivers an empty I18N.
 *  @returns {{de: Record<string,string>, en: Record<string,string>}} */
function loadTranslations() {
  const { dictionary } = require('../../scripts/generate/locales');
  return { de: dictionary('de'), en: dictionary('en') };
}

/** HTML comments until the fixed point: a leftover like “<!<!---->--” would otherwise form a new one.
 * @param {string} src
 */
function withoutHtmlComments(src) {
  let s = String(src);
  for (let prior; prior !== s; ) {
    prior = s;
    s = s.replace(/<!--[\s\S]*?-->/g, '');
  }
  return s;
}

/** The read queries per domain area as ONE source text. */
const HANDLER_MODULE = [
  'src/inventory/shared',
  'src/household/household',
  'src/parts/queries',
  'src/sets/read',
  'src/sets/delete',
  'src/minifigs/queries',
  'src/inventory/metrics',
];

/** The built module for a name from the read queries.
 * @param {DistRequire} _req
 */
function handlerModule(_req) {
  // The sets services of this test file, bound with their context.
  return Object.assign({}, ...HANDLER_MODULE.map(m => _req(`${m}.js`)), testServices().sets);
}

/**
 * The address of an API router as startup/app.ts mounts it (its ROUTERS table).
 * @param {'health' | 'api' | 'auth'} name
 */
function mounting(name) {
  buildDist();
  return require(path.join(ROOT, 'dist', 'startup', 'app.js')).ROUTERS[name].mount;
}

/** All API routers of startup/app.ts on a test bench, with the services of this test file. */
function mountRouters(/** @type {import('express').Express} */ app) {
  buildDist();
  for (const r of Object.values(require(path.join(ROOT, 'dist', 'startup', 'app.js')).ROUTERS))
    app.use(r.mount, withRequestAccount(r.build(testServices())));
}

/** A configuration that reads config() on every access: a test that changes a value with
 *  environment()/setConfig() also sees it in k.config and in the app of testServer(). */
function liveConfig() {
  const K = require(path.join(ROOT, 'dist', 'src/infra/config.js'));
  const config = {};
  for (const n of Object.keys(K.config()))
    Object.defineProperty(config, n, { enumerable: true, get: () => K.config()[n] });
  return config;
}

/** The configuration of the process as config() reads it now; a test passes it where the code takes k.config. */
function currentConfig() {
  return require(path.join(ROOT, 'dist', 'src/infra/config.js')).config();
}

module.exports = {
  ROOT,
  currentConfig,
  liveConfig,
  environment,
  buildAndRequire,
  testAccess,
  testData,
  testImageWorker,
  testSources,
  asAccount,
  testServices,
  testContext,
  testArea,
  replaceServices,
  imageNotes,
  areaPage,
  routerFrom,
  buildDist,
  loadTranslations,
  withoutHtmlComments,
  handlerModule,
  mountRouters,
  mounting,
  DIST: path.join(ROOT, 'dist'),
};
