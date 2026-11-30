/**
 * The dependencies point inwards.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

/**
 * What is still fetched inwards from a route — and why it is still there.
 */
const EXCEPTIONS = new Set([]);

/** Source text without comments, line by line: a regex would take the /* in '/data/x/*' for a comment. */
function withoutComments(s) {
  const lines = [];
  let inBlock = false;
  for (const z of String(s).split('\n')) {
    const t = z.trim();
    if (inBlock) {
      lines.push('');
      if (t.endsWith('*/')) inBlock = false;
      continue;
    }
    if (t.startsWith('/*')) {
      lines.push('');
      if (!t.includes('*/')) inBlock = true;
      continue;
    }
    lines.push(t.startsWith('//') || t.startsWith('*') ? '' : z);
  }
  return lines.join('\n');
}

/** All .ts files of the inner layers. */
function innerFiles() {
  const found = [];
  const run = rel => {
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) return;
    for (const e of fs.readdirSync(full, { withFileTypes: true })) {
      const kind = path.posix.join(rel, e.name);
      if (e.isDirectory()) run(kind);
      else if (e.name.endsWith('.ts')) found.push(kind);
    }
  };
  // startup/ is the outsourced server start (only server.ts uses it) and
  // counts to the outer layer; its own rule stands further below.
  ['src', 'jobs', 'clients', 'db'].forEach(run);
  return found;
}

/** Source text of a file (relative to ROOT) without comments. */
function sourceText(rel) {
  return withoutComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

/** All targets of import/require of a file (relative to ROOT), raw. */
function importList(rel) {
  const src = sourceText(rel);
  return [...src.matchAll(/(?:from\s+|require\()\s*['"]([^'"]+)['"]/g)].map(m => m[1]);
}

/** Imports and require() from routes/, per file. */
function afterOuter(rel) {
  const hits = new Set();
  for (const target of importList(rel).filter(z => /routes\//.test(z)))
    hits.add(target.replace(/^.*?(routes\/)/, '$1').replace(/\.js$/, ''));
  return [...hits];
}

test('no domain layer imports from routes/ — except the named cases', () => {
  const files = innerFiles();
  // Self-proof: if the search finds no files, the check below would be
  // silently green. MEASURED there are over sixty.
  assert.ok(files.length > 40, `Only ${files.length} files found in the inner layers — folder renamed?`);

  const fresh = [];
  for (const d of files)
    for (const target of afterOuter(d)) {
      const mark = `${d} -> ${target}`;
      if (!EXCEPTIONS.has(mark)) fresh.push(mark);
    }
  assert.deepEqual(
    fresh,
    [],
    'New dependency from a domain file on a ROUTE. The function belongs ' +
      'in the layer that needs it — otherwise every user pulls in the HTTP machinery ' +
      'too. If it cannot be placed otherwise, it belongs in EXCEPTIONS above, with a reason.',
  );
});

test('a v1 route imports no other route file', () => {
  // Shared things belong in src/<bereich>/ (manualParts, manualMinifigs). A
  // route that imports a route drags its router including middleware along.
  // Counter-check (28.10.2026): require('../parts') in wanted.ts → red.
  const folder = path.join(ROOT, 'routes/api');
  const files = fs.readdirSync(folder).filter(f => f.endsWith('.ts'));
  assert.ok(files.length > 10, `only ${files.length} v1 files found`);
  const hits = [];
  for (const f of files)
    for (const target of importList(`routes/api/${f}`).filter(z => /^\.\.\/[^.]/.test(z)))
      hits.push(`api/${f} -> ${target}`);
  assert.deepEqual(hits, []);
});

test('no route imports another route file', () => {
  // Only the guard (api/middleware) and the assembly in
  // api/index.ts, auth.ts (from routes/auth/) and api/settings.ts (settingsGlobal behind requireLogin) are allowed.
  // Counter-check (10.11.2026): `import { requireLogin } from '../auth'` in routes/api/minifigs.ts → red;
  // (14.11.2026) `import { buildSetsRouter } from './sets'` in routes/api/settingsGlobal.ts → rot.
  const files = [];
  const run = rel => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const kind = path.posix.join(rel, e.name);
      if (e.isDirectory()) run(kind);
      else if (e.name.endsWith('.ts')) files.push(kind);
    }
  };
  run('routes');
  assert.ok(files.length > 15, `only ${files.length} route files found`);
  const hits = [];
  for (const d of files.filter(d => d !== 'routes/api/index.ts'))
    for (const target of importList(d).filter(z => z.startsWith('.'))) {
      const full = path.posix.normalize(path.posix.join(path.posix.dirname(d), target)).replace(/\.js$/, '');
      if (
        full.startsWith('routes/') &&
        full !== 'routes/api/middleware' &&
        !(d === 'routes/auth.ts' && full.startsWith('routes/auth/')) &&
        !(d === 'routes/api/settings.ts' && full === 'routes/api/settingsGlobal')
      )
        hits.push(`${d} -> ${target}`);
    }
  assert.deepEqual(hits, []);
});

test('no state on global', () => {
  // What processes share stands in one module (src/jobQueue/startState.ts) and
  // can be found via the import. Counter-check (29.10.2026): a line
  // `global.startupStatus = …` in server.ts → rot.
  const hits = [];
  for (const d of [
    'server.ts',
    ...innerFiles(),
    ...fs.readdirSync(path.join(ROOT, 'startup')).map(f => `startup/${f}`),
    ...fs
      .readdirSync(path.join(ROOT, 'routes'))
      .filter(f => f.endsWith('.ts'))
      .map(f => `routes/${f}`),
  ])
    for (const m of sourceText(d).matchAll(
      /\b(?:global|globalThis)\s*(?:as\s+\w+\s*\)\s*)?\.\s*\w+\s*=[^=]|\(\s*(?:global|globalThis)\s+as\s+any\s*\)/g,
    ))
      hits.push(`${d}: ${m[0].trim()}`);
  // The UI shares state via public/js/state.js, not via `window._…`.
  // Counter-check (15.11.2026): `window._finGrandTotal = kopfWert` back in finanzen.js → red.
  const js = path.join(ROOT, 'public', 'js');
  for (const f of fs.readdirSync(js).filter(f => f.endsWith('.js') && !f.includes('bundle')))
    for (const m of withoutComments(fs.readFileSync(path.join(js, f), 'utf8')).matchAll(/\bwindow\._[a-zA-Z]\w*/g))
      hits.push(`public/js/${f}: ${m[0]}`);
  assert.deepEqual(hits, []);
});

test('src/ and clients/ import nothing from jobs/', () => {
  // Whatever background work src/ triggers, it enqueues as a job (src/jobQueue);
  // the execution is set up by startup/wiring.ts.
  // Counter-check (28.10.2026): require('../jobs/imageQueue') in wanted.ts → red.
  const hits = [];
  for (const d of innerFiles().filter(f => /^(src|clients)\//.test(f)))
    for (const target of importList(d).filter(z => /jobs\//.test(z))) hits.push(`${d} -> ${target}`);
  assert.deepEqual(hits, []);
});

test('db/, clients/ and jobs/ know no HTTP response', () => {
  // They report errors via src/infra/error.ts; only the HTTP side knows the way
  // to the response (src/http/httpResponse.ts, routes).
  // Counter-check (05.11.2026): `import { fehlertext } from '../src/http/httpResponse'`
  // in db/migrate.ts → rot.
  const hits = [];
  for (const d of innerFiles().filter(f => /^(db|clients|jobs)\//.test(f)))
    for (const target of importList(d).filter(z => /httpAntwort|^express$/.test(z))) hits.push(`${d} -> ${target}`);
  assert.deepEqual(hits, []);
});

/** Code lines without blank lines and comments. */
const codeRows = rel =>
  sourceText(rel)
    .split('\n')
    .filter(z => z.trim()).length;

test('jobs/ executes jobs, the work of a job lives in src/', () => {
  // jobs/ holds the worker (lease, retry, abort), the handler table
  // and the entry of the import process; what a job does in domain terms lies in src/<bereich>/.
  // Code lines in Biome format (line width 120).
  // Counter-checks (09.11.2026): `import * as db from '../db/database'` in jobs/startJobs.ts → red
  // (db/); fetchAndCachePrice and statesJeSet back to jobs/startJobs.ts → red (113
  // lines); `import { BATCH } from '../src/images/imageDemand'` in jobs/jobWorker.ts → red.
  const KERN = 'jobs/jobWorker.ts';
  const files = tsBelow('jobs');
  assert.ok(files.includes(KERN) && files.includes('jobs/startJobs.ts'), 'Worker or handler table is missing');
  assert.deepEqual(
    files.flatMap(d =>
      importList(d)
        .filter(z => /(?:^|\/)db\//.test(z))
        .map(z => `${d} -> ${z}`),
    ),
    [],
    'jobs/ reaches the database only via src/jobQueue and the domain services',
  );
  const foreign = resolvedImports(KERN).filter(
    z => z.startsWith('src/') && !['jobQueue', 'infra'].includes(areaOf(`${z}/`)),
  );
  assert.deepEqual(foreign, [], 'The worker knows no domains, only jobs');
  const tooLong = files.filter(d => d !== KERN && codeRows(d) > 80).map(d => `${d} (${codeRows(d)})`);
  assert.deepEqual(tooLong, [], 'A handler calls a service; its work belongs in src/<domain>/');
  const LIMIT = 286;
  const sum = files.reduce((n, d) => n + codeRows(d), 0);
  assert.ok(sum <= LIMIT, `${sum} lines of code in jobs/, ${LIMIT} are allowed`);
  if (sum < LIMIT) console.log(`  ℹ lines of code in jobs/: ${sum} (limit ${LIMIT}) — tighten the limit`);
});

test('db/ imports nothing from jobs/', () => {
  // The database layer is the lowest; the image services are started by
  // startup/database.ts. Counter-check (28.10.2026): the import of
  // setUpImageDemand back in db/database.ts → red.
  const hits = [];
  for (const d of innerFiles().filter(f => f.startsWith('db/')))
    for (const target of importList(d).filter(z => /jobs\//.test(z))) hits.push(`${d} -> ${target}`);
  assert.deepEqual(hits, []);
});

/** All .ts files under routes/, relative to ROOT. */
function routesFiles() {
  const files = [];
  const run = rel => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const kind = path.posix.join(rel, e.name);
      if (e.isDirectory()) run(kind);
      else if (e.name.endsWith('.ts')) files.push(kind);
    }
  };
  run('routes');
  return files;
}

test('no route executes SQL or imports from db/', () => {
  // Routes read the request, call a service and write the response;
  // data access, locks and notifications stand behind src/<bereich>/.
  // Counter-checks: `import * as db from '../../db/database'` and a db.get line
  // in routes/api/catalog.ts → red, both hits (29.10.2026);
  // `import { withInventoryLock } from '../../db/txLock'` in api/sets.ts → rot (05.11.2026).
  const files = routesFiles();
  assert.ok(files.length > 15, `only ${files.length} route files found`);
  const hits = [];
  for (const d of files) {
    for (const m of sourceText(d).matchAll(/\b(?:db|tx)\.(?:get|all|run|exec|transaction|pool)\b/g))
      hits.push(`${d}: ${m[0]}`);
    for (const target of importList(d).filter(z => /(?:^|\/)db\//.test(z))) hits.push(`${d} -> ${target}`);
  }
  assert.deepEqual(hits, []);
});

test('no route imports from jobs/ or clients/', () => {
  // A route controls jobs via the services of src/jobQueue and the job table,
  // it reaches foreign services via a service in src/<bereich>/.
  // Counter-check (29.10.2026): `import { triggerNow } from '../../jobs/priceJob'`
  // in admin.ts and `import { getSetByEan } from '../../clients/brickset'` in
  // api/sets.ts → red, both hits.
  const hits = [];
  for (const d of routesFiles())
    for (const target of importList(d).filter(z => /(?:^|\/)(?:jobs|clients)\//.test(z)))
      hits.push(`${d} -> ${target}`);
  assert.deepEqual(hits, []);
});

test('only clients/ goes to the network, via src/infra/fetch.ts', () => {
  // Host list, size cap, deadline and abort stand in abruf.ts; the clients
  // set hosts and headers. A fetch beside it would have none of that.
  // Counter-check (05.11.2026): `import { holeHttps } from '../infra/abruf'` in
  // src/catalog/partsImport.ts back → red: “src/catalog/partsImport.ts”.
  const ALLOWED = new Set(['src/infra/fetch.ts']);
  const hits = tsBelow('src', 'routes', 'jobs', 'startup', 'db')
    .concat('server.ts')
    .filter(d => !ALLOWED.has(d))
    .filter(d => /\b(holeHttps|openHttps)\b|from '(?:node:)?https'|\bfetch\(/.test(sourceText(d)));
  assert.deepEqual(hits, []);
});

test('startup/ and routes/ know each other in only one direction, router factories take Pick<Dienste, …>', () => {
  // What the start triggers (cleanup runs) stands in src/; a route only belongs in
  // the assembly of the app (startup/app.ts). Conversely routes/ and jobs/ do not depend
  // on startup/: the type Dienste exists in src/services.ts, and every router factory
  // narrows it to the scopes it calls.
  // Counter-checks: `import { startPdfJobCleanup } from '../routes/api/pdf'` in
  // startup/jobsProcess.ts → red (10.11.2026); `import type { Dienste } from
  // '../../startup/wiring'` back in routes/api/catalog.ts → red with this file,
  // `buildCatalogRouter(d: Dienste)` in the same place → red with “buildCatalogRouter” (14.11.2026).
  const hits = [];
  for (const f of fs.readdirSync(path.join(ROOT, 'startup')).filter(f => f.endsWith('.ts') && f !== 'app.ts'))
    for (const target of importList(`startup/${f}`).filter(z => /routes\//.test(z)))
      hits.push(`startup/${f} -> ${target}`);
  assert.deepEqual(hits, []);

  const files = [];
  const run = rel => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const kind = path.posix.join(rel, e.name);
      if (e.isDirectory()) run(kind);
      else if (e.name.endsWith('.ts')) files.push(kind);
    }
  };
  ['routes', 'jobs'].forEach(run);
  assert.ok(files.length > 20, `only ${files.length} files in routes/ and jobs/ — does the search still match?`);
  const toStartup = files.flatMap(d =>
    importList(d)
      .filter(z => /(^|\/)startup\//.test(z))
      .map(z => `${d} -> ${z}`),
  );
  assert.deepEqual(toStartup, []);

  const factories = files.flatMap(d =>
    [...sourceText(d).matchAll(/export function (build\w*Router)\(\s*\w+: ([^,)]+?)[,)]/g)].map(m => ({
      name: m[1],
      kind: m[2].trim(),
    })),
  );
  assert.ok(factories.length >= 23, `only ${factories.length} router factories found — does the search still match?`);
  assert.deepEqual(
    factories.filter(f => !f.kind.startsWith('Pick<')).map(f => f.name),
    [],
  );
});

test('no import cycles in the inner layers', () => {
  // A cycle forces delayed require() and makes the load order
  // a gamble. `import type` counts too: a type cycle is the same
  // entanglement, only without consequences when loading.
  // Counter-checks: marketPrice.ts via financeCalc again → red (28.10.2026);
  // (05.11.2026) `import type { SetMaster } from '../dienst'` in
  // src/sets/repository/setDetail.ts → red (setDetail → dienst → setDetail).
  // (08.11.2026) `import('./database')` as a type in db/migrate.ts → red (migrate ↔ database).
  const files = new Set(innerFiles());
  const edges = new Map();
  for (const d of files) {
    const src = sourceText(d);
    // Two separate searches: `import … from` only at the start of a line, `require(…)`/`import(…)` everywhere.
    const head = [...src.matchAll(/^\s*(?:import|export)\s[^;]*?from\s+['"](\.[^'"]+)['"]/gm)].map(m => m[1]);
    const call = [...src.matchAll(/(?:require|import)\(\s*['"](\.[^'"]+)['"]\s*\)?/g)].map(m => m[1]);
    const targets = [...head, ...call]
      .map(r => path.posix.normalize(path.posix.join(path.posix.dirname(d), r)).replace(/\.js$/, ''))
      .flatMap(z => [z + '.ts', z + '/index.ts'])
      .filter(z => files.has(z));
    edges.set(d, targets);
  }
  const cycles = [];
  const visitState = new Map(); // 1 = on the path, 2 = done
  const trail = [];
  const visit = d => {
    visitState.set(d, 1);
    trail.push(d);
    for (const z of edges.get(d) || []) {
      if (visitState.get(z) === 1) cycles.push(trail.slice(trail.indexOf(z)).concat(z).join(' → '));
      else if (!visitState.has(z)) visit(z);
    }
    trail.pop();
    visitState.set(d, 2);
  };
  for (const d of files) if (!visitState.has(d)) visit(d);
  assert.deepEqual(cycles, []);
});

test('the exception list stays honest — every entry still has a case', () => {
  // ── Why this second half is needed ────────────────────────────────────────
  // An exception list that never shrinks is no longer a list of open points
  // but wallpaper. If a case drops away, the entry must go with it — otherwise
  // in a year a collection of claims about code that no longer exists
  // stands here.
  const alive = new Set();
  for (const d of innerFiles()) for (const target of afterOuter(d)) alive.add(`${d} -> ${target}`);

  const tot = [...EXCEPTIONS].filter(a => !alive.has(a));
  assert.deepEqual(tot, [], 'These exceptions no longer apply to anything — please remove them from the list');
});

test('nothing lies in routes/ that is not a route', () => {
  // Where this check comes from
  const allowedWithoutRouter = {
    'imgProxy.ts': 'registriert seine Routen ueber app.get() statt router.get()',
    'api/middleware.ts': 'Waechter FUER Routen; ohne Routen sinnlos',
  };
  // As with EXCEPTIONS: an entry without a file is dead.
  // Counter-check: 'mailer.ts' registered again → red.
  assert.deepEqual(
    Object.keys(allowedWithoutRouter).filter(d => !fs.existsSync(path.join(ROOT, 'routes', d))),
    [],
    'allowedWithoutRouter names files that no longer exist',
  );
  const files = [];
  const run = rel => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const kind = path.posix.join(rel, e.name);
      if (e.isDirectory()) run(kind);
      else if (e.name.endsWith('.ts')) files.push(kind);
    }
  };
  run('routes');
  assert.ok(files.length > 5, `Only ${files.length} route files — folder renamed?`);

  const withoutRoute = files.filter(d => {
    const src = withoutComments(fs.readFileSync(path.join(ROOT, d), 'utf8'));
    if (/\b(router|app)\.(get|post|put|delete|patch|use|endpoint|attachOne)\s*\(/.test(src)) return false;
    return !allowedWithoutRouter[d.replace(/^routes\//, '')];
  });
  assert.deepEqual(
    withoutRoute,
    [],
    'This file is in routes/ but defines no route. Either it belongs ' +
      'in src/<domain>/, or its reason belongs in allowedWithoutRouter — the silent variant ' +
      'already produced nine imports in the wrong direction once.',
  );
});

// ── Domain areas: src/<bereich>/ with repository (SQL), service and routes ──────

/** Does the file lie in a repository (src/<bereich>/repository.ts or …/repository/…)? */
const isRepository = rel => /(^|\/)repository(\/|\.ts$)/.test(rel);
/** The domain area of a file under src/, otherwise null. */
const areaOf = rel => (rel.match(/^src\/([^/]+)\//) || [])[1] || null;

/** All targets of relative imports of a file, resolved to ROOT, with import().
 * `import type` only with `withTypes`: for the load order types disappear
 * on compilation, for the dependency between layers they do not. */
function resolvedImports(rel, { withTypes = false } = {}) {
  const raw = sourceText(rel);
  const src = withTypes ? raw : raw.replace(/^\s*(?:import|export) type\b[^;]*;/gm, '');
  return [...src.matchAll(/(?:from\s+|import\(\s*)['"](\.[^'"]+)['"]/g)].map(m =>
    path.posix.normalize(path.posix.join(path.posix.dirname(rel), m[1])).replace(/\.js$/, ''),
  );
}

/** All .ts files under the folders, relative to ROOT. */
function tsBelow(...folder) {
  const result = [];
  const run = rel => {
    for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const kind = path.posix.join(rel, e.name);
      if (e.isDirectory()) run(kind);
      else if (e.name.endsWith('.ts')) result.push(kind);
    }
  };
  folder.forEach(run);
  return result;
}

/** SQL in code: a statement as a string or a call on a connection. */
const SQL_TEXT =
  /[`'"]\s*(?:SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+(?:\w+\s+)?SET|DELETE\s+FROM|WITH\s+(?:RECURSIVE\s+)?\w+|CREATE\s+(?:TABLE|INDEX|UNIQUE)|ALTER\s+TABLE|DROP\s|TRUNCATE|LISTEN|NOTIFY|UNLISTEN|SET\s+LOCAL|LOCK\s+TABLE|ANALYZE|VACUUM)\b/;
const SQL_CALL = /\b(?:db|tx|client|pool)\.(?:run|get|all|query|exec)\s*(?:<[^>]*>)?\(/;
/** Also a fragment in the middle of a string, e.g. `EXISTS (SELECT 1 FROM …)`. */
const SQL_FRAGMENT = /\bSELECT\b[^;`'"]*\bFROM\b/;
/** A piece of a statement in a string: sorting, condition, upsert, join. */
const SQL_CLAUSE =
  /[`'"][^`'"\n]*\b(?:ILIKE|COALESCE\(|ON CONFLICT|EXCLUDED\.|NULLS (?:LAST|FIRST)|ORDER BY|GROUP BY|(?:LEFT |INNER )?JOIN \w+ \w+ ON|RETURNING|WHERE \w)/;
const hasSql = rel => {
  const s = sourceText(rel);
  return SQL_TEXT.test(s) || SQL_CALL.test(s) || SQL_FRAGMENT.test(s) || SQL_CLAUSE.test(s);
};

test('SQL only lives in repositories and in db/', () => {
  // A ban, no longer a ratchet: the list of exceptions has been empty since
  // 31.10.2026. Counter-checks (31.10.2026): `await db.get('SELECT 1')` in
  // src/household/household.ts → rot; `'SELECT 1'` in src/management/cleanup.ts → rot;
  // (05.11.2026) the EXISTS fragment back to src/finances/priceAlert.ts → red.
  const files = tsBelow('src', 'jobs', 'clients', 'routes', 'startup').concat('server.ts');
  assert.ok(files.length > 150, `only ${files.length} files found`);
  assert.deepEqual(
    files.filter(d => !isRepository(d) && hasSql(d)),
    [],
    'SQL belongs in the repository of the domain (src/<domain>/repository…).',
  );
  assert.ok(tsBelow('src').filter(isRepository).every(hasSql), 'a repository without SQL is not one');
  // The clause search must work in the repositories, otherwise it would see nothing outside either.
  assert.ok(
    tsBelow('src')
      .filter(isRepository)
      .filter(d => SQL_CLAUSE.test(sourceText(d))).length > 30,
  );
});

/** What a service may take from db/database: the unit of work and the operation, no query. */
// Since 09.11.2026 also creating the access (createDb …): only server.ts and startup/ do that;
// since 10.11.2026 the type Db (context of a scope); standardDb() no longer exists since 11.11.2026.
const DB_OUTSIDE = new Set([
  'transaction',
  'pool',
  'ownConnection',
  'databaseResponds',
  'getPoolStats',
  'asSuperuserConnected',
  'escapesRowSecurity',
  'initSchemaOnce',
  'DbInterface',
  'Db',
  'createDb',
  'dbConfigFromEnvironment',
  'TxOptions',
  'TxGriff',
]);

test('outside of repository/ and db/ nobody queries the database', () => {
  // The SQL search above reads text; a call under another name (`datenbank.all(SQL)` with the
  // text from a repository) would get past it. Counter-checks (09.11.2026):
  // `import * as datenbank from '../../db/database'` and `datenbank.all(repo.SQL)` in
  // src/sets/delete.ts → red “src/sets/delete.ts: all”, the check above stayed green;
  // the wishlist sorting (COALESCE … NULLS LAST) back in src/wanted/wanted.ts → red above.
  const hits = [];
  let seen = 0;
  for (const d of tsBelow('src', 'jobs', 'clients', 'routes', 'startup')
    .concat('server.ts')
    .filter(d => !isRepository(d))) {
    const s = sourceText(d);
    for (const m of s.matchAll(/import\s+(type\s+)?(?:\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+'[./]+\/db\/database'/g)) {
      seen++;
      const names = m[2]
        ? [...s.matchAll(new RegExp(`\\b${m[2]}\\.(\\w+)`, 'g'))].map(x => x[1])
        : m[3]
            .split(',')
            .map(
              n =>
                n
                  .trim()
                  .replace(/^type\s+/, '')
                  .split(/\s+as\s+/)[0],
            )
            .filter(Boolean);
      for (const n of names) if (!DB_OUTSIDE.has(n)) hits.push(`${d}: ${n}`);
    }
  }
  assert.ok(seen > 20, `only ${seen} imports of db/database found — does the search still match?`);
  assert.deepEqual(hits, []);
  workUnitAtCallLocation();
});

test('routes, jobs and clients import no repositories', () => {
  // Counter-check (31.10.2026): `import * as r from '../../src/account/repository/accounts'`
  // in routes/api/admin.ts → rot.
  const hits = [];
  for (const d of tsBelow('routes', 'jobs', 'clients', 'startup').concat('server.ts'))
    for (const z of resolvedImports(d)) if (isRepository(z)) hits.push(`${d} -> ${z}`);
  assert.deepEqual(hits, []);

  // xBereich() delivers bound repositories and the access (db); a route takes
  // the services the scope offers in its index.ts. Counter-checks (13.11.2026):
  // `createAccount(d)` in routes/api/admin.ts → red (22.11.2026, since the English names;
  // before, the search looked for xBereich() and found nothing).
  // The scope factories as the wiring imports them from src/<scope>.
  const FACTORIES = [
    ...fs
      .readFileSync(path.join(ROOT, 'startup/wiring.ts'), 'utf8')
      .matchAll(/import \{([^}]*)\} from '\.\.\/src\/\w+'/g),
  ].flatMap(m =>
    m[1]
      .split(',')
      .map(n => n.trim())
      .filter(n => /^create[A-Z]\w*$/.test(n)),
  );
  assert.ok(FACTORIES.length >= 15, `only ${FACTORIES.length} area factories found`);
  const CALL = new RegExp(`\\b(?:${FACTORIES.join('|')})\\s*\\(`, 'g');
  const IMPORT = /import\s*\{([^}]*)\}\s*from\s*'[./]+\/src\/[^']+'/g;
  for (const d of tsBelow('routes')) {
    const s = sourceText(d);
    for (const m of s.matchAll(CALL)) hits.push(`${d}: ${m[0].replace(/\s/g, '')}`);
    for (const m of s.matchAll(IMPORT))
      for (const n of m[1].split(',').map(x => x.trim().split(/\s+as\s+/)[0]))
        if (FACTORIES.includes(n)) hits.push(`${d}: ${n} (Import)`);
  }
  assert.ok(
    CALL.test('createAccount(deps).accounts.accountShort(1)') && tsBelow('routes').length > 15,
    'Self-proof: the pattern finds a call, and there are routes',
  );
  assert.deepEqual(hits, []);
  routesOnlyViaFactory();
  routesWithoutSlotFlow();
});

/** Domain flows (mail, token hash, design cache) stand in services, not in routes. */
function routesWithoutSlotFlow() {
  // A route reads the request, calls d and answers; whoever imports src/mail, tokenDigest or
  // forgetTheme or a scope as a namespace builds the flow themselves.
  // Counter-checks (14.11.2026): `import { tokenDigest } from '../../src/account'` in
  // routes/api/settings.ts → rot; `import * as sets from '../../src/sets'` in
  // routes/api/sets.ts → rot; `import { createMail } from '../../src/mail'` in
  // routes/auth/registration.ts → rot.
  /** @type {[RegExp, string][]} */
  const PATTERN = [
    [
      /import\s*\{[^}]*\b(?:tokenDigest|forgetTheme)\b[^}]*\}\s*from\s*'[./]+\/src\/(?:account|profile)'/g,
      'Werkzeug aus src/account',
    ],
    [/import\s*\*\s*as\s*\w+\s*from\s*'[./]+\/src\/\w+'/g, 'Bereich als Namensraum'],
    [/from\s*'[./]+\/src\/mail(?:\/\w+)?'/g, 'src/mail'],
  ];
  assert.ok(
    PATTERN.every(([re], i) =>
      new RegExp(re.source).test(
        [
          "import { tokenDigest } from '../../src/account';",
          "import * as sets from '../../src/sets';",
          "import { sendMail } from '../../src/mail';",
        ][i],
      ),
    ),
    'Self-proof: every pattern finds its example',
  );
  const hits = [];
  for (const d of tsBelow('routes'))
    for (const [re, was] of PATTERN) for (const _ of sourceText(d).matchAll(re)) hits.push(`${d}: ${was}`);
  assert.deepEqual(hits, []);
}

/** The bound services per scope, as src/<bereich>/bereich.ts offers them. */
function boundServices() {
  const result = new Map();
  for (const b of fs.readdirSync(path.join(ROOT, 'src'))) {
    const f = ['bereich.ts', 'area.ts'].map(n => path.join(ROOT, 'src', b, n)).find(p => fs.existsSync(p));
    if (!f) continue;
    const s = fs.readFileSync(f, 'utf8');
    const names = new Set();
    for (const m of s.matchAll(/^ {4,8}(\w+): (?:bound\(|imSystem\(|\(\(|\(<)/gm)) names.add(m[1]);
    result.set(b, names);
  }
  return result;
}

/** Routes only take services via their factory (baueXRouter(d)). */
function routesOnlyViaFactory() {
  // An import from the index.ts would go via the process's facade; the route would not
  // see which services it needs. Excepted: the guards in front of all routers.
  // Counter-check (13.11.2026): `import { readParts } from '../../src/parts'` in
  // routes/api/parts.ts → rot „routes/api/parts.ts: parts.partsList“.
  const services = boundServices();
  assert.ok(services.get('parts')?.has('readParts') && services.size >= 14, 'Self-proof: bound services found');
  const hits = [];
  for (const d of tsBelow('routes')) {
    if (d === 'routes/api/middleware.ts') continue;
    for (const m of sourceText(d).matchAll(/import\s*\{([^}]*)\}\s*from\s*'[./]+\/src\/(\w+)'/g))
      for (const n of m[1]
        .split(',')
        .map(x => x.trim())
        .filter(x => x && !x.startsWith('type ')))
        if (services.get(m[2])?.has(n.split(/\s+as\s+/)[0])) hits.push(`${d}: ${m[2]}.${n}`);
  }
  assert.deepEqual(hits, []);
}

/** Services that still take a raw handle; the list may only shrink. The catalog
 * is being split right now (own branch): the switch to `t` follows there. */
const RAW_HANDLE_STILL = new Set(['src/catalog/catalogMaintenance.ts']);

/** A unit of work stands at the call site: k.transact(t => …). */
function workUnitAtCallLocation() {
  // One transaction form: services open it with k.transact, the body gets the
  // context of the transaction (t); repositories take the caller's tx. `.transaction(`
  // only stands in src/infra/area.ts and db/.
  // Counter-checks: (13.11.2026) in src/collection/deletion.ts again `k.db.transaction(async tx =>`
  // → red; (13.11.2026) likewise in src/inventory/setStorageLocation.ts and in
  // src/factors/repository/secondFactor.ts → rot „…: .transaction(“.
  // Likewise db/txLock.ts: stock locks are an option of k.transact, not a separate
  // path with a raw tx; and no service takes a raw handle (tx/dbh), it takes `t`.
  // Counter-checks (14.11.2026): a function with `z.transaction(` in db/txLock.ts → red
  // „db/txLock.ts: .transaction(“; `export async function probe(tx: DbInterface, …)` in
  // src/inventory/trash.ts → red “…: service with raw handle probe”.
  const hits = [];
  const all = [...tsBelow('src', 'routes', 'jobs', 'clients', 'startup'), 'server.ts', 'db/txLock.ts'];
  for (const d of all) {
    const s = sourceText(d);
    if (d !== 'src/infra/area.ts' && /\.transaction\s*(?:<[^>]*>)?\(/.test(s)) hits.push(`${d}: .transaction(`);
    if (/transact\(\s*(?:async\s*)?\(\)/.test(s)) hits.push(`${d}: transaktion ohne Kontext`);
    if (d.startsWith('src/') && !isRepository(d) && !RAW_HANDLE_STILL.has(d))
      for (const m of s.matchAll(/export\s+(?:async\s+)?function\s+(\w+)[^(]*\(([^)]*)\)/g))
        if (/\b(?:tx|dbh)\??\s*:\s*(?:Pick<\s*)?(?:DbInterface|Db|Writer)\b/.test(m[2]))
          hits.push(`${d}: Dienst mit rohem Griff ${m[1]}`);
  }
  assert.ok(
    tsBelow('src').some(d => /\.transact\(async t\b/.test(sourceText(d))) &&
      /\.transaction\(/.test(sourceText('src/infra/area.ts')),
    'self-proof: units of work exist, and the search finds the one place',
  );
  assert.deepEqual(hits, []);
}

test('a domain area accesses another only via its services and index.ts', () => {
  // A scope's repository is its inside; other scopes use the
  // services. Counter-check (31.10.2026): `import { accountShort } from
  // '../konto/repository/konten'` in src/household/household.ts → red.
  const hits = [];
  const files = tsBelow('src');
  assert.ok(files.filter(isRepository).length >= 10, 'too few repositories found');
  for (const d of files)
    for (const z of resolvedImports(d)) if (isRepository(z) && areaOf(z) !== areaOf(d)) hits.push(`${d} -> ${z}`);
  assert.deepEqual(hits, []);

  // And the services too only via the scope's index.ts:
  // how a scope cuts its files thus stays its own business. Excepted
  // are the helpers without a domain area (infra, vertrag, http) and the HTTP sides
  // under src/<bereich>/http/, which only routes and the assembly fetch.
  // Counter-check (11.11.2026): `export { catalogPart as _probe } from '../katalog/katalogPflege'`
  // in src/parts/manualParts.ts → rot.
  const FREE = ['infra', 'contract', 'http'];
  const deep = (d, z) => {
    const b = areaOf(`${z}/`);
    return (
      !!b &&
      !FREE.includes(b) &&
      b !== areaOf(d) &&
      z !== `src/${b}` &&
      z !== `src/${b}/index` &&
      !z.startsWith(`src/${b}/http/`)
    );
  };
  const depth = files =>
    files.flatMap(d =>
      resolvedImports(d, { withTypes: true })
        .filter(z => deep(d, z))
        .map(z => `${d} -> ${z}`),
    );
  // Counter-check (11.11.2026): `import { USERNAME_RE } from '../../src/account/nameRules'`
  // in routes/auth/users.ts → rot.
  assert.deepEqual(depth(tsBelow('src', 'jobs', 'startup', 'routes').concat('server.ts')), []);
  const indexes = tsBelow('src').filter(d => /^src\/[^/]+\/index\.ts$/.test(d));
  assert.ok(indexes.length >= 15, `only ${indexes.length} index.ts found`);
  indexWithoutAccess(indexes);
});

/** With access: a database access, context or service set as a parameter, or asynchronous (network, files). */
const ACCESS_PARAMETER = /\b(?:Db|DbInterface|Pool|PoolClient|ClientBase|\w+Kontext|\w+Dienste)\b/;

/** The declaration of an exported name, also via `export { … } from` and further imports. */
function declaration(rel, name, depth = 0) {
  const full = [`${rel}.ts`, `${rel}/index.ts`, rel].find(x => fs.existsSync(path.join(ROOT, x)) && x.endsWith('.ts'));
  if (!full) return null;
  const s = sourceText(full);
  const fn =
    new RegExp(
      `(?:^|\\n)(?:export )?(async )?function ${name}\\b(?:<[^(]*>)?\\(([\\s\\S]*?)\\)\\s*(?::\\s*([^{]+))?\\{`,
    ).exec(s) ??
    new RegExp(`export const ${name}\\s*(?::[^=]+)?=\\s*(async\\s*)?\\(([^)]*)\\)\\s*(?::\\s*([^=]+))?=>`).exec(s);
  if (fn) return { zugang: !!fn[1] || /Promise</.test(fn[3] ?? '') || ACCESS_PARAMETER.test(fn[2]) };
  if (new RegExp(`export (?:const|let|class|enum) ${name}\\b`).test(s)) return { zugang: false };
  for (const m of s.matchAll(/(?:export|import) \{([^}]*)\} from '(\.[^']+)'/g))
    for (const part of m[1].split(',')) {
      const [a, b = a] = part.trim().split(/\s+as\s+/);
      if (b === name && depth < 3) return declaration(path.posix.join(path.posix.dirname(full), m[2]), a, depth + 1);
    }
  return null;
}

/** What an index.ts hands out as a value, except the factory (erzeugeX), including access. */
function valueExports(index) {
  const result = [];
  for (const m of sourceText(index).matchAll(/export \{([^}]*)\} from '(\.[^']+)'/g))
    for (const part of m[1].split(',').map(x => x.trim())) {
      if (!part || part.startsWith('type ')) continue;
      const [a, b = a] = part.split(/\s+as\s+/);
      if (/^(?:erzeuge|create)[A-Z]/.test(b)) continue;
      const d = declaration(path.posix.join(path.posix.dirname(index), m[2]), a);
      result.push({ name: `${index.replace(/\/index\.ts$/, '')}.${b}`, zugang: !!d?.zugang });
    }
  return result;
}

/** A scope only hands out types, its factory and pure functions via index.ts: whatever needs a database,
 * network or files another scope calls via the context (`k.<bereich>.…`), so that it
 * runs in a transaction via `t` and a test replaces it at the wiring. */
function indexWithoutAccess(indexes) {
  // Counter-checks (14.11.2026): `export { catalogStatus } from './setMaster'` back in
  // src/catalog/index.ts → rot (src/catalog.catalogStatus); `export { vorschauErzeugenAus } from './thumbs'`
  // in src/images/index.ts → red (asynchronous).
  const all = indexes.filter(i => !/^src\/(?:infra|contract|http)\//.test(i)).flatMap(valueExports);
  assert.ok(all.length > 50, `only ${all.length} value exports found — does the search still match?`);
  assert.ok(
    all.some(x => x.name === 'src/household.asIds' && !x.zugang) &&
      declaration('src/sets/read', 'readSets')?.zugang &&
      declaration('src/images/thumbs', 'previewFrom')?.zugang,
    'Self-proof: asIds is pure, setsLesen (context) and vorschauErzeugenAus (async) have access',
  );
  assert.deepEqual(
    all.filter(x => x.zugang).map(x => x.name),
    [],
    'Pass it via the context (service of the domain), not as an import',
  );
}

/** A module without relative imports (row types, constants) depends on nothing. */
const isSheet = rel => !/(?:from\s+|import\(\s*)['"]\./.test(sourceText(rel + '.ts'));

test('a repository knows no services, not even their types', () => {
  // Counter-checks: `import { getSetting } from '../settings'` in
  // src/settings/repository/values.ts → rot (31.10.2026); (05.11.2026)
  // `import type { SetMaster } from '../dienst'` back in
  // src/sets/repository/setDetail.ts → rot.
  const hits = [];
  for (const d of tsBelow('src').filter(isRepository))
    for (const z of resolvedImports(d, { withTypes: true }))
      if (z.startsWith('src/') && !isRepository(z) && areaOf(z) !== 'infra' && !isSheet(z)) hits.push(`${d} -> ${z}`);
  assert.deepEqual(hits, []);
});

test('routes do not resolve accounts — the services do that', () => {
  // A route passes on the view (viewOf) or the request; the household rules
  // stand in src/household and the services that apply them.
  // Counter-check (05.11.2026): `await scopeIds(req.apiUser.user_id)` back in
  // routes/api/misc.ts → rot.
  const RESOLUTION =
    /\b(?:scopeIds|schreibbereich|writeTargetOrNull|scopeKind|darfSchreibenFuer|asIds|storageAccounts|scopeFrom|writeAreaFrom)\s*\(/;
  const files = tsBelow('routes');
  assert.ok(files.length > 15, 'too few route files found');
  assert.deepEqual(
    files.filter(d => RESOLUTION.test(sourceText(d))),
    [],
  );
});

/** The HTTP side of a scope (middleware, session): src/<bereich>/http/. */
const isHttp = rel => /^src\/[^/]+\/http\//.test(rel);

test("only src/http, the areas' HTTP sides and the routes know Express", () => {
  // Counter-checks (31.10.2026): `import type { Request } from 'express'` in
  // src/sets/service.ts → red; the same in src/account/loginLimiter.ts → red.
  // (10.11.2026): the same in src/infra/money.ts, src/contract/base.ts and
  // db/txLock.ts → rot.
  const usesExpress = d =>
    /from\s+['"]express['"]|import\(\s*['"]express['"]\s*\)|require\(\s*['"]express['"]\s*\)/.test(sourceText(d));
  // startup/app.ts assembles the app, as server.ts did before.
  const hits = tsBelow('src', 'db', 'clients', 'jobs', 'startup')
    .filter(d => areaOf(d) !== 'http' && !isHttp(d) && d !== 'startup/app.ts')
    .filter(usesExpress);
  assert.deepEqual(hits, []);
  assert.ok(tsBelow('src/http').filter(usesExpress).length >= 8, 'the search no longer finds Express in src/http');
  assert.ok(tsBelow('src').some(isHttp), 'no HTTP side found under src/<domain>/http/');

  // Services answer with an error kind, not with an HTTP status; clients/
  // itself speaks HTTP outward. Counter-check (10.11.2026): in
  // src/account/passwordConfirmation.ts again `return { status: 429, ...locked }` → red.
  const STATUS = /\bstatus\s*:\s*[1-5]\d\d\b|\bres\.status\(/;
  // Counter-check (11.11.2026): `res.status(304)` back in src/images/imgCacheServe.ts → red.
  const withStatus = tsBelow('src', 'db', 'jobs')
    .filter(d => areaOf(d) !== 'http' && !isHttp(d))
    .filter(d => STATUS.test(sourceText(d)));
  assert.deepEqual(withStatus, []);
});

test('only routes, server and HTTP sides import an HTTP side or src/http', () => {
  // A service that imports the HTTP side depends on the request again.
  // Counter-check (31.10.2026): `import { adresse } from './http/anmeldung'` in
  // src/account/deviceToken.ts → rot.
  const hits = [];
  for (const d of tsBelow('src', 'jobs', 'clients').filter(d => !isHttp(d)))
    for (const z of resolvedImports(d)) if (isHttp(z)) hits.push(`${d} -> ${z}`);
  assert.deepEqual(hits, []);

  // The same for src/http/: the shared helpers depend on the request, a service
  // that fetches them would too; conversely src/http only knows src/infra.
  // Counter-checks (08.11.2026): `import { errorResponse } from '../http/httpAntwort'`
  // in src/account/deviceToken.ts → red; `import { setKey } from '../sets/dienst'` in
  // src/http/httpResponse.ts → rot.
  const http = tsBelow('src').filter(d => areaOf(d) === 'http');
  assert.ok(http.length >= 8, `only ${http.length} files under src/http`);
  const afterHttp = z => areaOf(z) === 'http';
  const into = tsBelow('src', 'jobs', 'clients', 'db')
    .filter(d => !afterHttp(d) && !isHttp(d))
    .flatMap(d =>
      resolvedImports(d, { withTypes: true })
        .filter(afterHttp)
        .map(z => `${d} -> ${z}`),
    );
  assert.deepEqual(into, []);
  const up = http.flatMap(d =>
    resolvedImports(d, { withTypes: true })
      .filter(z => z.startsWith('src/') && !['http', 'infra', 'contract'].includes(areaOf(`${z}/`)))
      .map(z => `${d} -> ${z}`),
  );
  assert.deepEqual(up, []);
});

/** Routes catch nothing: streams pass their error on with .then(…, …) as the last event. */
const TRY_IN_ROUTES = new Map([]);
/** Where a route does answer itself, with a reason. Otherwise it throws (`fachfehler`, `notFound`). */
const SEND_ERROR_IN_ROUTES = new Map([
  // bodyDeadline: the clock runs after next(); a throw would no longer reach an error path.
  ['routes/api/middleware.ts', 1],
]);

test("routes catch no errors — the router's error path answers", () => {
  const CONVERSION =
    /\b(?:String|Number|parseInt|parseFloat|Boolean)\(\s*(?:String\()?req\.(?:input|queryArgs|pathArgs)\b/g;
  assert.equal("String(req.input.condition ?? '')".match(CONVERSION)?.length, 1, 'self-proof: conversion recognised');
  // Counter-checks: a route in routes/api/minifigs.ts wrapped again in `try { … } catch (e) {
  // handleRouteError(res, e, undefined, req); }` → red (31.10.2026). In parts.ts
  // `return sendError(req, res, 404, 'part_not_manual')` instead of notFound → red
  // “sendError in routes”; in settings.ts again `String(req.eingabe.condition ?? '')` → red
  // “conversions of checked inputs” (14.11.2026). Refusals of the services (15.11.2026): in
  // routes/auth/users.ts again `if (r === LAST_ADMIN) fachfehler(…)` → red “route
  // translates a refusal”; likewise `if ((await d.konto.kontoEntfernen(uid, null)) !== 'entfernt')
  // fachfehler(…)` in routes/auth.ts → rot.
  const actual = new Map();
  const sendIt = new Map();
  const conversions = [];
  const rejections = [];
  for (const d of tsBelow('routes')) {
    const q = sourceText(d);
    // The service throws a refusal (fachfehler); a state that shapes the response stays allowed.
    const results = [...q.matchAll(/\b(?:const|let)\s+(\w+)\s*=\s*await\s+d\./g)].map(m => m[1]);
    const comparison = n => new RegExp(`\\b${n}(?:\\.\\w+)?\\s*[!=]==\\s*(?:'[^']*'|[A-Z][A-Z_]{2,}\\b)`);
    for (const z of q.split('\n')) {
      const throws = /\b(?:failDomain|notFound)\(|\bthrow\b/.test(z);
      if (throws && (results.some(n => comparison(n).test(z)) || /\(await d\.[^;]*\)\s*[!=]==\s*'/.test(z)))
        rejections.push(`${d}: ${z.trim()}`);
    }
    const n = (q.match(/\btry\s*\{/g) || []).length;
    if (n) actual.set(d, n);
    const s = (q.match(/\bsendError\(/g) || []).length;
    if (s) sendIt.set(d, s);
    for (const m of q.matchAll(CONVERSION)) conversions.push(`${d}: ${m[0]}`);
  }
  assert.deepEqual(Object.fromEntries(actual), Object.fromEntries(TRY_IN_ROUTES));
  assert.deepEqual(Object.fromEntries(sendIt), Object.fromEntries(SEND_ERROR_IN_ROUTES), 'sendError in routes');
  // The contract delivers the domain format (z.transform); a route does not convert afterwards.
  assert.deepEqual(conversions, [], 'Conversions of validated input in routes');
  assert.deepEqual(rejections, [], 'Route translates a refusal of the service');
});

// ── Ranking of the scopes ───────────────────────────────────────────────────

/** From bottom to top. A scope only imports scopes of lower levels;
 * scopes of the same level do not know each other. A new folder needs
 * a level, otherwise the test is red. */
const LEVELS = [
  ['src/infra'],
  ['src/contract'],
  ['src/http'],
  ['db', 'clients'],
  ['src/throttle'],
  ['src/settings'],
  ['src/mail'],
  ['src/jobQueue'],
  ['src/externalSources'],
  ['src/household', 'src/devices', 'src/factors'],
  ['src/account'],
  ['src/images', 'src/profile'],
  ['src/idempotency', 'src/catalog'],
  ['src/finances'],
  ['src/inventory'],
  ['src/sets'],
  ['src/parts', 'src/minifigs', 'src/wanted', 'src/vouchers'],
  ['src/collection', 'src/management'],
  ['src/services.ts'],
  ['jobs', 'routes'],
  ['startup'],
  ['server.ts'],
];
const levelOf = new Map(LEVELS.flatMap((s, i) => s.map(b => [b, i])));
const areaName = rel => (rel.startsWith('src/') ? rel.split('/').slice(0, 2).join('/') : rel.split('/')[0]);

/** Per file, who imports it, as the compiler resolves it: also `import type`, import()
 * and `export … from`. A regex missed type imports and paths via index.ts. */
function translatorEdges(output) {
  const edges = [];
  let target = null;
  for (const z of output.split('\n')) {
    if (/^\S/.test(z)) target = z.trim();
    const m = /^\s+Imported via '[^']+' from file '([^']+)'/.exec(z);
    if (m && target && !target.includes('node_modules')) edges.push({ d: m[1], target });
  }
  return edges;
}

let _edges = null;
/** Edges between scopes from tsc --explainFiles over tsconfig.json; once per run. */
function areaEdges() {
  if (!_edges) {
    const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
    const r = require('node:child_process').spawnSync(
      process.execPath,
      [tsc, '-p', 'tsconfig.json', '--noEmit', '--explainFiles'],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    );
    _edges = translatorEdges(r.stdout)
      .filter(k => !/^test\//.test(k.d) && !/^test\//.test(k.target))
      .map(k => ({ ...k, from: areaName(k.d), to: areaName(k.target) }))
      .filter(k => k.from !== k.to);
  }
  return _edges;
}

test('every area only imports areas of lower levels', () => {
  // Counter-checks (05.11.2026): `import { getSetting } from '../src/settings/settings'`
  // in clients/brickset.ts → red (clients → src/settings); the same with
  // `import { withVersion } from '../sets/setNummer'` in src/catalog/service.ts,
  // after setNummer lay under src/sets again → red (katalog → sets).
  // Counter-checks (15.11.2026, compiler instead of regex): `import type { Db } from '../../db/database'`
  // in src/infra/area.ts → red (src/infra → db); the level of src/services.ts deleted
  // → red “scope without level”; the late binding `d().katalog.…` back in verdrahtung.ts → red.
  assert.deepEqual(
    translatorEdges("a.ts\n   Imported via './a' from file 'b.ts'\nc.ts\n   Matched by include pattern"),
    [{ d: 'b.ts', target: 'a.ts' }],
    'Self-proof: the output of --explainFiles is read',
  );
  // A higher scope listens to an event of the lower one; late binding would bypass the levels.
  assert.doesNotMatch(sourceText('startup/wiring.ts'), /\bd\(\)\.\w+/, 'late binding in the wiring');
  const edges = areaEdges();
  assert.ok(edges.length > 500, `only ${edges.length} edges found — does the search still match?`);
  const withoutLevel = [...new Set(edges.flatMap(k => [k.from, k.to]))].filter(b => !levelOf.has(b));
  assert.deepEqual(withoutLevel, [], 'Domain without a level: add it to LEVELS');
  const wrong = edges
    .filter(k => levelOf.get(k.to) >= levelOf.get(k.from))
    .map(k => `${k.d} -> ${k.target} (${k.from} → ${k.to})`);
  assert.deepEqual(wrong, []);
});

test('clients are only reached via src/externalSources/sources.ts', () => {
  // There they get key, quota and throttle of their access; a path past
  // it would find no key. `import type` counts too, there are no exceptions.
  // Counter-checks: `import { lookupPart } from '../../clients/rebrickable'` in
  // src/parts/manualParts.ts → rot (05.11.2026); `import { createBrickset } from
  // '../clients/brickset'` in startup/wiring.ts → rot (14.11.2026).
  const edges = areaEdges();
  const hits = edges
    .filter(k => k.to === 'clients' && k.from !== 'clients' && k.d !== 'src/externalSources/sources.ts')
    .map(k => `${k.d} -> ${k.target}`);
  assert.deepEqual(hits, []);
  assert.ok(
    edges.some(k => k.d === 'src/externalSources/sources.ts' && k.to === 'clients'),
    '„quellen.ts“ no longer fetches a client?',
  );
});

test('docs/architecture.md names the order of the areas like LEVELS', () => {
  // Counter-check: `src/mail` and `src/settings` swapped in the table → red.
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'architecture.md'), 'utf8');
  const table = doc.slice(doc.indexOf('## Rangfolge der Bereiche'), doc.indexOf('## API-Vertrag'));
  const levels = [...table.matchAll(/^\| (\d+) \| (.+) \|$/gm)].map(m =>
    [...m[2].matchAll(/`([^`]+)`/g)].map(b => b[1]),
  );
  assert.ok(levels.length > 5, 'The ranking table cannot be found');
  assert.deepEqual(levels, LEVELS);
});

/** Every file below `dir` (relative to ROOT), without products and dependencies. */
function filesBelow(dir) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return [dir];
  return fs
    .readdirSync(full, { withFileTypes: true })
    .flatMap(e =>
      ['node_modules', 'dist', 'data', 'coverage', 'locales'].includes(e.name)
        ? []
        : e.isDirectory()
          ? filesBelow(path.posix.join(dir, e.name))
          : [path.posix.join(dir, e.name)],
    );
}

/** `<bereich>` and `*` stand for one segment; without an extension also .ts/.js. */
function pathExists(p) {
  const segment = s => new RegExp(`^${s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/<[^>]+>|\*/g, '[^/]+')}$`);
  const from = base => {
    let candidates = [base];
    for (const part of p.replace(/\/$/, '').split('/')) {
      candidates = candidates.flatMap(k => {
        if (!fs.existsSync(k) || !fs.statSync(k).isDirectory()) return [];
        if (!/<|\*/.test(part)) return fs.existsSync(path.join(k, part)) ? [path.join(k, part)] : [];
        return fs
          .readdirSync(k)
          .filter(n => segment(part).test(n))
          .map(n => path.join(k, n));
      });
    }
    return candidates.length > 0;
  };
  return [p, `${p}.ts`, `${p}.js`].some(x => {
    const prior = p;
    p = x;
    const exists = from(ROOT) || from(path.join(ROOT, '..'));
    p = prior;
    return exists;
  });
}

test('docs/architecture.md names only what exists', () => {
  // Counter-checks: `fehlerAntwort` back in the chapter “Fehler” → red ['fehlerAntwort'];
  // `state.js` renamed to `00-staat.js` → red; `k.config` back to `k.konfig` → red ['k.konfig']
  // (word by word it had passed, since `konfig` survived in a test string).
  require('./helpers/bundle').placeBundleSafe(); // the chapter “Oberfläche” names the bundle, a product
  const doc = fs.readFileSync(path.join(ROOT, 'docs', 'architecture.md'), 'utf8').replace(/```[\s\S]*?```/g, '');
  const spans = [...doc.matchAll(/`([^`\n]+)`/g)].map(m => m[1]);
  const files = [
    ...['src', 'db', 'routes', 'startup', 'jobs', 'clients', 'scripts', 'test', 'public', 'biome', 'types'].flatMap(
      filesBelow,
    ),
    ...['frontend-types', 'postgres', 'server.ts', 'package.json', 'Caddyfile', 'compose.yaml'].flatMap(filesBelow),
  ];
  // Without comments: a German name that only survives in a comment does not count as code.
  const code = files
    .filter(d => /\.(ts|js|sql|grit|json|sh|yaml)$|Caddyfile$/.test(d))
    .map(d => withoutComments(fs.readFileSync(path.join(ROOT, d), 'utf8')).replace(/^\s*(--|#).*$/gm, ''))
    .join('\n');
  const words = new Set(code.match(/[A-Za-z_$][\w$]*/g));
  const names = new Set(files.map(d => path.posix.basename(d)));
  const upper = new Set([...fs.readdirSync(ROOT), ...fs.readdirSync(path.join(ROOT, '..'))]);
  // Spelling conventions, not names; `createX` stands for createVouchers, createRebrickable …
  const CONVENTIONS = new Set(['snake_case', 'camelCase']);
  const present = w =>
    words.has(w) ||
    CONVENTIONS.has(w) ||
    (/[a-z]X[A-Z]|[a-z]X$/.test(w) && [...words].some(v => new RegExp(`^${w.replace('X', '[A-Z]\\w*')}$`).test(v)));
  // A dotted name counts only as a whole: `k.config` must be written so in the code. Word by word,
  // `k.konfig` passed as long as any `konfig` survived somewhere.
  const DOTTED = /[A-Za-z_$][\w$]*(?:\([^()]*\))?(?:\??\.[A-Za-z_$][\w$]*(?:\([^()]*\))?)+/g;
  const chainInCode = chain => {
    const parts = chain.split(/\??\./).map(p => p.replace(/\(.*\)$/, ''));
    const call = '(?:\\([^()]*\\))?';
    return new RegExp(
      `(?<![\\w$])${parts.map(p => p.replace(/\$/g, '\\$')).join(`${call}\\s*\\??\\.\\s*`)}(?![\\w$])`,
    ).test(code);
  };
  const missing = [];
  for (const s of spans) {
    if (/^\/[\w/:-]*$/.test(s)) {
      if (![`'${s}`, `/api/v2${s}`, ` ${s}`].some(x => code.includes(x))) missing.push(s);
    } else if (
      /^[\w-]+\.(ts|js|json|md|sql|html|grit|sh|yaml|txt)$/.test(s) ||
      (/^[\w.<>*-]+\/[\w./<>*-]*$/.test(s) && (upper.has(s.split('/')[0]) || /^[<*]/.test(s)))
    ) {
      if (s.includes('/') ? !pathExists(s) : !names.has(s)) missing.push(s);
    } else {
      for (const chain of s.match(DOTTED) ?? []) if (!chainInCode(chain)) missing.push(chain);
      for (const w of s.replace(DOTTED, ' ').match(/[A-Za-z_$][\w$]*/g) ?? []) if (!present(w)) missing.push(w);
    }
  }
  assert.ok(spans.length > 300, `only ${spans.length} names in backticks — does the search still match?`);
  assert.ok(
    names.has('jobWorker.ts') && words.has('buildServices') && chainInCode('k.transact'),
    'Self-proof: files and code found',
  );
  assert.deepEqual([...new Set(missing)], [], 'named in docs/architecture.md, not present in the code');
});

test('the queue knows no domain areas and payload shapes, events go via ereignis.ts', () => {
  // Counter-checks (15.11.2026): `import type { CatalogServices } from '../katalog'` in
  // src/jobQueue/service.ts → red (edge src/jobQueue → src/catalog); `const P = z.object({})` in
  // src/jobQueue/kinds.ts → red (payload shape); `'brickset'` back in src/jobQueue/service.ts → red.
  const ALLOWED = new Set(['src/infra', 'src/settings', 'db']);
  const foreign = areaEdges()
    .filter(k => k.from === 'src/jobQueue' && !ALLOWED.has(k.to))
    .map(k => `${k.d} -> ${k.target}`);
  assert.deepEqual(foreign, [], 'src/jobQueue imports a domain area');

  const files = tsBelow('src/jobQueue');
  const shapes = files.filter(d => /\bz\.(?:object|enum|array|union|discriminatedUnion)\(/.test(sourceText(d)));
  assert.deepEqual(shapes, [], 'Payload shape in src/jobQueue: into the domain that registers the kind');

  // The kinds stand where the scopes register their payload (declare module … JobPayloads).
  const kinds = tsBelow('src')
    .flatMap(d => [...sourceText(d).matchAll(/interface JobPayloads \{([^}]*)\}/g)])
    .flatMap(m => [...m[1].matchAll(/^\s*(\w+):/gm)].map(a => a[1]));
  assert.ok(kinds.length > 15, `only ${kinds.length} registered kinds found — does the search still match?`);
  const literals = files.flatMap(d =>
    [...sourceText(d).matchAll(/['"`](\w+)['"`]/g)].filter(m => kinds.includes(m[1])).map(m => `${d}: ${m[1]}`),
  );
  assert.deepEqual(literals, [], 'src/jobQueue names a job kind');

  // Events go via src/infra/event.ts, not via own listeners.
  // Counter-checks (15.11.2026): in src/settings/userSetting.ts again
  // `fach('currencyChange', () => new Set<() => void>())` → red (own listeners);
  // in src/jobQueue/importJob.ts again `k.db.notification.listen('csv_import_progress', f)`
  // → red (NOTIFY by hand); `new EventEmitter()` back in importJob.ts → red.
  const EVENT = 'src/infra/event.ts';
  const all = tsBelow('src', 'routes', 'jobs').filter(d => d !== EVENT);
  const hits = pattern =>
    all.flatMap(d => [...sourceText(d).matchAll(pattern)].map(m => `${d}: ${m[0].replace(/\s+/g, ' ')}`));
  assert.ok(/new Set<Listener<A>>/.test(sourceText(EVENT)), 'Self-proof: the listeners are in „ereignis.ts“');
  assert.deepEqual(hits(/new Set<\s*(?:\(|\w*(?:Horcher|Listener)\b)/g), [], 'own listeners: use event()');
  assert.deepEqual(hits(/\bbenachrichtigung\s*\.\s*(?:listen|unlisten|notify)\(/g), [], 'NOTIFY von Hand');
  assert.deepEqual(hits(/\bnew EventEmitter\b/g), [], 'own event bus');
});
