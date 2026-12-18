/**
 * The structure tools still fire: every Biome grit plugin and every dependency-cruiser rule meets a
 * planted violation in test/fixtures/structure-rules and must report exactly the rules the fixture
 * names. The fixtures sit at the paths of the real tree and run against the real biome.json and
 * .dependency-cruiser.cjs, so a rule whose pattern or path regex no longer matches turns red here.
 *
 * Counter-checks (measured 02.12.2026, each alone):
 *   A  in biome/silent-catch.grit the empty-block branch removed → red: "silent-catch.ts reports
 *      what biome/silent-catch.grit says" (no diagnostic)
 *   B  in biome.json the includes of outbound-http.grit set to ["server/**"] → red: "outbound-http.ts
 *      reports what biome/outbound-http.grit says"
 *   C  in .dependency-cruiser.cjs `foreign-repository` from `^src/([^/]+)/` changed to `^source/` →
 *      red: "src/sets/toRepository.ts reports exactly its rules"
 *   D  ui-generic-imports-no-component deleted from .dependency-cruiser.cjs → red: "public/js/generic/dom.js
 *      reports exactly its rules"
 *   E  (02.12.2026) ui-core-imports-only-core matching no file → red: "public/js/core/escaping.js reports
 *      exactly its rules"
 *   F  (02.12.2026) routes-no-file-system matching no file → red: "routes/toFs.ts reports exactly its rules"
 *   G  (08.12.2026) the new config-at-start.grit, clock.grit and no-orphans without fixtures → red: "15 plugins;
 *      a new one needs a fixture" and "every named dependency-cruiser rule has a fixture"
 *   H  (08.12.2026) ui-inline-style.grit without its fixture → red: "no fixture for ui-inline-style.grit"
 *   I  (11.12.2026) the stems of german-names.grit reduced to one that matches nothing → red: "german-names.ts
 *      reports what biome/german-names.grit says"
 *   J  (12.12.2026) ui-raw-html.grit back to the old rawHtml rule of ui-markup.grit (only a template with
 *      ${…} or a join() inside the call) → red: "ui-raw-html.ts reports what biome/ui-raw-html.grit says"
 *      (the joined list in a variable passes)
 *   K  (12.12.2026) genitive-names.grit and the two account sub-area rules without fixtures → red: "20 plugins;
 *      a new one needs a fixture" and "every named dependency-cruiser rule has a fixture"
 *   L  (12.12.2026) ui-view-to-view without its pathNot (no import inside the own view directory) → red:
 *      "public/js/views/b/view-b2.js reports exactly its rules"
 *   M  (12.12.2026) ui-no-entry-import matching no file → red: "public/js/components/to-entry.js reports
 *      exactly its rules"
 *   N  (12.12.2026) ui-static-markup-importers matching no file → red: "public/js/views/a/adopt.js reports
 *      exactly its rules"
 *   O  (13.12.2026) ui-app-no-guest-view without its fixture → red: "every named dependency-cruiser rule
 *      has a fixture"
 *   P  (13.12.2026) in scripts/checks/check-table-owners.js `UPDATE` dropped from WRITE → red: "the table owner check
 *      reports foreign writes, foreign reads, unowned tables and stale exceptions" (write.ts missing); the
 *      lexer without comment handling → red there too (the comments of read.ts count as statements)
 *   Q  (13.12.2026) clock.grit without routes/**, startup/** and jobs/** in biome.json → red: "every fixture
 *      file reports its plugin" (startup/clock.ts, jobs/clock.ts)
 *   R  (13.12.2026) german-names.grit without the stems blickfeld|fertig|abbrechen|freigeben|eines → red:
 *      "every fixture file reports its plugin" (src/values/german-names.ts)
 *   S  (13.12.2026) genitive-names.grit without the OfSet(s)/OfJob/JobOne/startNone branches → red: "every
 *      fixture file reports its plugin" (src/translated/genitive-names.ts)
 *   T  (14.12.2026) row-names.grit matching r"^zz$" instead of r"^z$" → red: "row-names.ts reports what
 *      biome/row-names.grit says: nothing reported"; without `not … within JsImport()` npm run lint is red on
 *      every zod import
 *   U  (16.12.2026) numeric-row-fields.grit without its fixture → red: "22 plugins …"/"no fixture for
 *      numeric-row-fields.grit"; its includes in biome.json without the repository folders → red:
 *      "numeric-row-fields.ts reports what biome/numeric-row-fields.grit says: nothing reported"
 *   V  (16.12.2026) ui-url-attributes.grit without `after JsTemplateChunkElement()` matching the attribute
 *      (regex r"^zz$") → red: "ui-url-attributes.ts reports what biome/ui-url-attributes.grit says: nothing
 *      reported"; without its fixture → red: "23 plugins …"/"no fixture for ui-url-attributes.grit"
 *   W  (17.12.2026) german-identifiers.grit without its fixture → red: "no fixture for german-identifiers.grit"
 *   X  (17.12.2026) area-only-via-index without the `http/index.ts` exception → red: "src/sets/toHttp.ts
 *      reports exactly its rules"
 *   Y  (18.12.2026) the four sub-area rules (SUB_AREAS) without fixtures → red: "every named dependency-cruiser
 *      rule has a fixture"; sub-area-not-to-assembly without the slash after the area → red:
 *      "src/management/setup/toAssembly.ts reports exactly its rules"
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const FIXTURES = path.join(__dirname, '..', 'fixtures', 'structure-rules');
const BIN = path.join(ROOT, 'node_modules', '.bin');

/** Every file under dir, relative and with forward slashes. @param {string} dir @returns {string[]} */
const filesIn = dir =>
  fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => fs.statSync(path.join(dir, f)).isFile());
const slash = (/** @type {string} */ p) => p.split(path.sep).join('/');

/** A temporary tree: the real configuration next to the fixture files at their real paths. @param {string} fixture @param {string[]} copied */
function tree(fixture, copied) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'structure-rules-'));
  for (const f of copied) fs.cpSync(path.join(ROOT, f), path.join(dir, f), { recursive: true });
  fs.cpSync(path.join(FIXTURES, fixture), dir, { recursive: true });
  return dir;
}

test('every grit plugin reports its planted violation and nothing else', t => {
  const dir = tree('biome', ['biome.json', 'biome']);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = spawnSync(path.join(BIN, 'biome'), ['lint', '--reporter=json', '--max-diagnostics=none', '.'], {
    cwd: dir,
    encoding: 'utf8',
  });
  const report = JSON.parse(r.stdout);
  /** @type {Map<string, Set<string>>} */
  const found = new Map();
  /** @type {Set<string>} */
  const hitFiles = new Set();
  for (const d of report.diagnostics.filter((/** @type {any} */ d) => d.category === 'plugin')) {
    const file = path.posix.basename(d.location.path, path.posix.extname(d.location.path));
    found.set(file, (found.get(file) ?? new Set()).add(d.message));
    hitFiles.add(slash(d.location.path));
  }
  const plugins = fs.readdirSync(path.join(ROOT, 'biome')).filter(f => f.endsWith('.grit'));
  assert.equal(plugins.length, 24, `${plugins.length} plugins; a new one needs a fixture`);
  const fixtures = filesIn(path.join(FIXTURES, 'biome')).map(f => path.basename(f, path.extname(f)));
  for (const plugin of plugins) {
    const name = path.basename(plugin, '.grit');
    assert.ok(fixtures.includes(name), `no fixture for ${plugin}`);
    const own = [...fs.readFileSync(path.join(ROOT, 'biome', plugin), 'utf8').matchAll(/message="([^"]+)"/g)].map(
      m => m[1],
    );
    const messages = [...(found.get(name) ?? [])];
    assert.ok(messages.length > 0, `${name}.ts reports what biome/${plugin} says: nothing reported`);
    assert.deepEqual(
      messages.filter(m => !own.includes(m)),
      [],
      `${name}: messages of another plugin`,
    );
  }
  assert.deepEqual(
    [...found.keys()].filter(f => !fixtures.includes(f)),
    [],
    'diagnostics outside the fixtures',
  );
  assert.deepEqual(
    filesIn(path.join(FIXTURES, 'biome'))
      .map(slash)
      .filter(f => !hitFiles.has(f)),
    [],
    'every fixture file reports its plugin',
  );
});

test('every dependency-cruiser rule reports its planted edge and nothing else', t => {
  const dir = tree('depcruise', [
    '.dependency-cruiser.cjs',
    'scripts/build-frontend.js',
    'scripts/checks/layers.js',
    'tsconfig.json',
  ]);
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sources = ['src', 'routes', 'jobs', 'db', 'clients', 'startup', 'public/js'];
  const r = spawnSync(
    path.join(BIN, 'depcruise'),
    ['--config', '.dependency-cruiser.cjs', '--output-type', 'json', ...sources],
    { cwd: dir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const result = JSON.parse(r.stdout);
  /** @type {Map<string, Set<string>>} */
  const found = new Map();
  for (const v of result.summary.violations) found.set(v.from, (found.get(v.from) ?? new Set()).add(v.rule.name));

  /** @type {Map<string, string[]>} */
  const expected = new Map();
  for (const f of filesIn(path.join(FIXTURES, 'depcruise'))) {
    const head = fs.readFileSync(path.join(FIXTURES, 'depcruise', f), 'utf8').split('\n')[0] ?? '';
    const rules = /^\/\/ expect:(.*)$/
      .exec(head)?.[1]
      ?.split(',')
      .map(s => s.trim())
      .filter(Boolean);
    assert.ok(rules, `${f}: first line names the rules ("// expect: …")`);
    expected.set(slash(f), rules.sort());
  }
  for (const [file, rules] of expected)
    assert.deepEqual([...(found.get(file) ?? [])].sort(), rules, `${file} reports exactly its rules`);
  assert.deepEqual(
    [...found.keys()].filter(f => !expected.has(f)),
    [],
    'violations outside the fixtures',
  );

  const config = require(path.join(ROOT, '.dependency-cruiser.cjs'));
  const named = config.forbidden
    .map((/** @type {{ name: string }} */ r) => r.name)
    .filter((/** @type {string} */ n) => !/^(level|finance-layer):/.test(n));
  const planted = new Set([...expected.values()].flat());
  assert.deepEqual(
    named.filter((/** @type {string} */ n) => !planted.has(n)),
    [],
    'every named dependency-cruiser rule has a fixture',
  );
});

test('the table owner check reports foreign writes, foreign reads, unowned tables and stale exceptions', () => {
  const { check } = require(path.join(ROOT, 'scripts', 'checks', 'check-table-owners.js'));
  assert.deepEqual(check(path.join(FIXTURES, 'table-owners')).sort(), [
    'db/schema-snapshot.sql: orphan_rows has no owner in scripts/checks/table-owners.js',
    'scripts/checks/table-owners.js: gone_table is no table of the schema',
    'scripts/checks/table-owners.js: read exception src/high/repository/listed.ts high_rows matches nothing; remove it',
    'src/high/repository/dynamic.ts:2: writes a table named by a variable (INSERT INTO ${table}); list it in DYNAMIC_WRITES',
    'src/high/repository/read.ts:4: reads low_rows, which src/low owns (its service or readPort.ts)',
    'src/high/repository/write.ts:2: writes low_rows, which src/low owns (call its service)',
  ]);
});
