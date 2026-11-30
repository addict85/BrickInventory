/**
 * Where modules lie — and that an API name is not a path.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const { withoutComments } = require('./helpers/sources');

/** All server sources (without tests, node_modules, dist). */
/**
 * The source folders to check — read FROM THE BUILD SCRIPT, not copied
 * here.
 */
function srcDirs() {
  const build = fs.readFileSync(path.join(ROOT, 'scripts', 'build-ts.js'), 'utf8');
  const row = build.match(/const SRC_DIRS = \[([^\]]*)\]/);
  assert.ok(row, 'SRC_DIRS not found in the build script');
  const dirs = [...row[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.ok(dirs.length >= 5, `only ${dirs.length} source folders — the pattern no longer matches`);
  return dirs;
}

function sources() {
  const result = [];
  for (const dir of srcDirs()) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) continue;
    const stack = [abs];
    while (stack.length) {
      const d = stack.pop();
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) stack.push(p);
        else if (e.name.endsWith('.ts')) result.push(p);
      }
    }
  }
  result.push(path.join(ROOT, 'server.ts'));
  return result;
}

test('the API quotas are named after the API, not after a path', () => {
  // The keys stand in rate_limits/global_settings. A path in them
  // means: a second, empty count next to the real one.
  const hits = [];
  for (const file of sources()) {
    const src = withoutComments(fs.readFileSync(file, 'utf8'));
    for (const fn of [
      'zaehleKontingent',
      'quotaStatus',
      'quotaLimit',
      'checkAndCountQuota',
      'quotaOverview',
      'limitTheSource',
    ]) {
      const re = new RegExp(`${fn}\\(\\s*'([^']+)'`, 'g');
      for (const m of src.matchAll(re)) {
        if (m[1].includes('/') || m[1].includes('.')) {
          hits.push(`${path.relative(ROOT, file)}: ${fn}('${m[1]}')`);
        }
      }
    }
  }
  assert.deepEqual(
    hits,
    [],
    'A quota key contains a path. That is almost certainly a ' +
      'botched replacement — the count would continue at zero under a new name ' +
      'without anything crashing:\n  ' +
      hits.join('\n  '),
  );
});

// Counter-checks (measured 11.11.2026, each on its own): in the Dockerfile `COPY . .` replaced by
// the earlier list without startup/ → red „Das Bau-Stage kopiert den
// Kontext nicht ganz …“; `startup` added in .dockerignore → red „startup wird
// von .dockerignore ausgeschlossen“; `*.ts` there → red „server.ts wird …“.
test('every source folder also arrives in the container', () => {
  // One list: SRC_DIRS. The Dockerfile copies the whole context, .dockerignore must not hit any source folder.
  const dockerfile = fs
    .readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8')
    .split('\n')
    .filter(z => !/^\s*#/.test(z))
    .join('\n');
  const dirs = srcDirs();
  const buildDir = dockerfile.slice(0, dockerfile.lastIndexOf('\nFROM '));
  const copy = buildDir.search(/^COPY \. \.\s*$/m),
    translate = buildDir.indexOf('scripts/build-ts.js');
  assert.ok(copy > 0 && copy < translate, 'The build stage does not copy the whole context before compiling');
  const excluded = fs
    .readFileSync(path.join(ROOT, '.dockerignore'), 'utf8')
    .split('\n')
    .map(z => z.trim())
    .filter(z => z && !z.startsWith('#'))
    .map(z => z.replace(/^\/|\/$/g, ''));
  assert.ok(excluded.includes('node_modules') && excluded.length >= 5, '.dockerignore not read');
  for (const target of [...dirs, 'server.ts', 'package.json', 'scripts', 'public']) {
    const hits = excluded.filter(
      m => !m.startsWith('!') && (path.matchesGlob(target, m) || path.matchesGlob(`${target}/x.ts`, m)),
    );
    assert.deepEqual(hits, [], `${target} is excluded by .dockerignore — it is missing in the container`);
  }

  // All folders with .ts files on the top level must stand in SRC_DIRS.
  for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    if (['node_modules', 'dist', 'data', 'test', 'public', 'scripts', '.git', 'pgdata'].includes(e.name)) continue;
    // Only files from which a runtime module arises. Pure
    // type declarations (.d.ts, e.g. types/augmentations.d.ts) produce no
    // .js and therefore need no SRC_DIRS.
    const hasTs = fs.readdirSync(path.join(ROOT, e.name)).some(f => f.endsWith('.ts') && !f.endsWith('.d.ts'));
    if (!hasTs) continue;
    assert.ok(
      dirs.includes(e.name),
      `${e.name}/ contains TypeScript but is not in SRC_DIRS — no ` +
        `dist/${e.name}/ is created and every import of it fails at start`,
    );
  }
});

test('the base schema is looked for where it lies at runtime', () => {
  // My first attempt took APP_ROOT. In the container the sources do not exist —
  // the runtime image only contains dist/. The .sql files end up there because
  // scripts/build-ts.js explicitly copies them along (ASSET_EXT); they must therefore
  // be looked for next to the compiled module, i.e. via __dirname.
  const dbSrc = withoutComments(fs.readFileSync(path.join(ROOT, 'db/schemaStart.ts'), 'utf8'));
  const load = dbSrc.slice(
    dbSrc.indexOf('async function initSchema'),
    dbSrc.indexOf('async function initSchema') + 1200,
  );
  assert.match(
    load,
    /path\.join\(__dirname, 'base\.sql'\)/,
    'initSchema() does not look for db/base.sql via __dirname — in the container the file is in ' +
      'dist/db/, and there is no source tree there',
  );
  assert.doesNotMatch(load, /APP_ROOT/, 'APP_ROOT points to the source tree, which the runtime image does not contain');

  const build = fs.readFileSync(path.join(ROOT, 'scripts', 'build-ts.js'), 'utf8');
  assert.match(
    build,
    /ASSET_EXT\s*=\s*\[[^\]]*'\.sql'/,
    'The build script no longer copies .sql files to dist/ — then the ' + 'base schema is missing in the container',
  );
  assert.ok(fs.existsSync(path.join(ROOT, 'db/base.sql')), 'db/base.sql is missing');
});
