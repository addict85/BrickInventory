/**
 * The dependencies point inwards. Import rules live in .dependency-cruiser.cjs (npm run deps), code bans
 * in biome.json and biome/*.grit (npm run lint); this file runs the cruiser on the tree and on a broken
 * sample, and keeps the rules no tool expresses: where SQL lives and what a route file is.
 *
 * Counter-checks (30.11.2026, each on its own):
 *   `import type { Db } from '../../db/database'` in src/infra/area.ts → “the cruiser accepts the tree” red
 *     (level:src/infra); the sample with routes → db/ → “… rejects a broken layer” red after deleting the
 *     rule routes-not-to-data-or-jobs
 *   `src/catalog` renamed in LEVELS (scripts/layers.js) → “every area has a level” red;
 *   `import './valuation'` in src/finances/calculation/condition.ts → npm run deps red (finance-layer)
 *   `await db.get('SELECT 1')` in src/household/household.ts → “SQL only in repositories” red
 *   `import { all as q } from '../../db/database'` in src/sets/delete.ts → “nobody outside … queries” red
 *   `buildCatalogRouter(d: Services)` in routes/api/catalog.ts → “router factories take Pick” red
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { withoutComments } = require('./helpers/sources');
const { DEPS_SCOPE } = require('../scripts/baselines');

const ROOT = path.join(__dirname, '..');
const CONFIG = path.join(ROOT, '.dependency-cruiser.cjs');
const KNOWN = path.join(ROOT, '.dependency-cruiser-known-violations.json');
const CRUISER = path.join(ROOT, 'node_modules', 'dependency-cruiser', 'bin', 'dependency-cruiser.mjs');

const tsBelow = (/** @type {string[]} */ ...dirs) =>
  dirs.flatMap(d =>
    fs
      .readdirSync(path.join(ROOT, d), { recursive: true, withFileTypes: true })
      .filter(e => e.isFile() && e.name.endsWith('.ts'))
      .map(e => path.relative(ROOT, path.join(e.parentPath, e.name)).split(path.sep).join('/')),
  );
const code = (/** @type {string} */ rel) => withoutComments(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const isRepository = (/** @type {string} */ rel) => /(^|\/)repository(\/|\.ts$)/.test(rel);

/** @param {string} cwd @param {string[]} args */
function cruise(cwd, args) {
  return spawnSync(process.execPath, [CRUISER, '--config', CONFIG, '--no-progress', ...args], {
    cwd,
    encoding: 'utf8',
  });
}

test('the cruiser accepts the tree and rejects a broken layer', () => {
  const r = cruise(ROOT, ['--ignore-known', KNOWN, ...DEPS_SCOPE]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /no dependency violations found \((\d{3,}) modules/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cruise-'));
  const put = (/** @type {string} */ f, /** @type {string} */ s) => {
    fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
    fs.writeFileSync(path.join(tmp, f), s);
  };
  put('db/database.ts', 'export type Db = { q(): void };\n');
  put('routes/api/sets.ts', "import type { Db } from '../../db/database';\nexport const x: Db | null = null;\n");
  put('src/infra/area.ts', "import { x } from '../../routes/api/sets';\nexport const y = x;\n");
  const broken = cruise(tmp, ['--output-type', 'json', 'src', 'routes', 'db']);
  const names = JSON.parse(broken.stdout).summary.violations.map((/** @type {any} */ v) => v.rule.name);
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const rule of ['routes-not-to-data-or-jobs', 'inner-layers-not-to-routes', 'level:src/infra'])
    assert.ok(names.includes(rule), `${rule} missing in ${names}`);
});

test('every area has a level, every finance calculation file a layer', () => {
  const { LEVELS, FINANCE_LAYERS } = require('../scripts/layers');
  const calc = fs.readdirSync(path.join(ROOT, 'src/finances/calculation')).map(n => n.replace(/\.ts$/, ''));
  assert.deepEqual(calc.sort(), [...FINANCE_LAYERS].sort(), 'a new finance file needs its place in FINANCE_LAYERS');
  const known = new Set(LEVELS.flat());
  const areas = fs.readdirSync(path.join(ROOT, 'src')).map(n => `src/${n}`);
  assert.ok(areas.length >= 20, `only ${areas.length} areas`);
  assert.deepEqual(
    areas.filter(a => !known.has(a)),
    [],
    'an area without a level: add it to LEVELS',
  );
});

/** SQL in code: a statement in a string, a fragment or a call on a connection. */
const SQL = [
  /[`'"]\s*(?:SELECT|INSERT\s+INTO|UPDATE\s+\w+\s+(?:\w+\s+)?SET|DELETE\s+FROM|WITH\s+(?:RECURSIVE\s+)?\w+|CREATE\s+(?:TABLE|INDEX|UNIQUE)|ALTER\s+TABLE|DROP\s|TRUNCATE|LISTEN|NOTIFY|UNLISTEN|SET\s+LOCAL|LOCK\s+TABLE|ANALYZE|VACUUM)\b/,
  /\b(?:db|tx|client|pool)\.(?:run|get|all|query|exec)\s*(?:<[^>]*>)?\(/,
  /\bSELECT\b[^;`'"]*\bFROM\b/,
  /[`'"][^`'"\n]*\b(?:ILIKE|COALESCE\(|ON CONFLICT|EXCLUDED\.|NULLS (?:LAST|FIRST)|ORDER BY|GROUP BY|(?:LEFT |INNER )?JOIN \w+ \w+ ON|RETURNING|WHERE \w)/,
];
const hasSql = (/** @type {string} */ rel) => SQL.some(re => re.test(code(rel)));

test('SQL only in repositories and in db/', () => {
  const files = [...tsBelow('src', 'jobs', 'clients', 'routes', 'startup'), 'server.ts'];
  assert.ok(files.length > 150, `only ${files.length} files`);
  assert.deepEqual(
    files.filter(d => !isRepository(d) && hasSql(d)),
    [],
    'SQL belongs in src/<area>/repository…',
  );
  const repos = tsBelow('src').filter(isRepository);
  assert.ok(repos.length > 30 && repos.every(hasSql), 'a repository without SQL is not one (or the search broke)');
});

/** What a service may take from db/database: the unit of work, the access type and its factory, no query. */
const DB_OUTSIDE = new Set(
  'transaction pool ownConnection databaseResponds getPoolStats asSuperuserConnected escapesRowSecurity initSchemaOnce DbInterface Db createDb dbConfigFromEnvironment TxOptions TxGriff'.split(
    ' ',
  ),
);

test('nobody outside repositories and db/ queries the database', () => {
  // The SQL search reads text; `database.all(repo.SQL)` with the text from a repository would pass it.
  const hits = [];
  for (const d of [...tsBelow('src', 'jobs', 'clients', 'routes', 'startup'), 'server.ts'].filter(
    f => !isRepository(f),
  )) {
    const s = code(d);
    for (const m of s.matchAll(
      /import\s+(?:type\s+)?(?:\*\s+as\s+(\w+)|\{([^}]*)\})\s+from\s+'[./]+\/db\/database'/g,
    )) {
      const names = m[1]
        ? [...s.matchAll(new RegExp(`\\b${m[1]}\\.(\\w+)`, 'g'))].map(x => x[1])
        : m[2].split(',').map(
            n =>
              n
                .trim()
                .replace(/^type\s+/, '')
                .split(/\s+as\s+/)[0],
          );
      for (const n of names.filter(Boolean)) if (!DB_OUTSIDE.has(n)) hits.push(`${d}: ${n}`);
    }
  }
  assert.deepEqual(hits, []);
});

test('router factories take Pick<Services, …>; every file in routes/ defines routes', () => {
  // A factory names the services it calls; a helper without a route belongs in src/<area>/.
  const files = tsBelow('routes');
  const factories = files.flatMap(d =>
    [...code(d).matchAll(/export function (build\w*Router)\(\s*\w+: ([^,)]+?)[,)]/g)].map(m => ({
      name: m[1],
      kind: m[2],
    })),
  );
  assert.ok(factories.length >= 23, `only ${factories.length} router factories`);
  assert.deepEqual(
    factories.filter(f => !f.kind.trim().startsWith('Pick<')).map(f => f.name),
    [],
  );
  const WITHOUT_ROUTER = ['routes/imgProxy.ts', 'routes/api/middleware.ts'];
  assert.deepEqual(
    files.filter(
      d =>
        !WITHOUT_ROUTER.includes(d) &&
        !/\b(router|app)\.(get|post|put|delete|patch|use|endpoint|attachOne)\s*\(/.test(code(d)),
    ),
    [],
  );
});
