/**
 * Invariants no standard tool expresses: counts that may only fall (test/baselines.json, lowered by
 * npm run baselines:update), the language of the code, and the hygiene of the tests themselves.
 * Layers: layers.test.js and .dependency-cruiser.cjs; code bans: biome.json and biome/*.grit.
 *
 * Counter-checks (30.11.2026, each on its own):
 *   uiSilentCatches in test/baselines.json one below the count → “counts stay at or below …” red
 *   lower() takes Math.max → “the update only lowers” red
 *   `let _probe = 0;` at the top of src/sets/read.ts → “module-wide state …” red
 *   `const _k = config();` in src/sets/content.ts → “module-wide state and config() …” red
 *   in public/js/vouchers.js `rawHtml(`<b>${x}</b>`)` → “rawHtml() …” red
 *   the counter-check line removed from asset-version.test.js → “every test file names …” red
 *   `const fehlerZahl = 1;` in src/infra/config.ts → “German identifiers …” red (server);
 *   the same in test/app-scrollbar.test.js → red (tests); `'zuLaden'` added to NOT_OURS.STORED → red
 *   `assert.ok(1, 'Die Liste fehlt')` in app-scrollbar.test.js → “no German assertion messages” red
 *   (01.12.2026) the old German comment back in startup/database.ts → “German comment sentences …” red;
 *   germanCommentLinesInTests one below the count → “counts stay at or below …” red;
 *   FROZEN altbestand_v2 pointed at db/migrate.ts → “frozen German names still live …” red
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { withoutComments } = require('./helpers/sources');

const WEB = path.join(__dirname, '..');
const SERVER_DIRS = ['src', 'routes', 'db', 'clients', 'startup', 'jobs'];

/** @param {string} d @param {RegExp} name @returns {string[]} */
function files(d, name = /\.ts$/) {
  return fs
    .readdirSync(d, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && name.test(e.name) && !e.name.endsWith('.d.ts'))
    .filter(e => !/node_modules|[\\/](dist|vendor|data|coverage)([\\/]|$)/.test(e.parentPath))
    .map(e => path.join(e.parentPath, e.name));
}
const rel = (/** @type {string} */ f) => path.relative(WEB, f).split(path.sep).join('/');
const read = (/** @type {string} */ f) => fs.readFileSync(f, 'utf8');
const serverFiles = () => [path.join(WEB, 'server.ts'), ...SERVER_DIRS.flatMap(d => files(path.join(WEB, d)))];
const testFiles = () => fs.readdirSync(__dirname).filter(n => n.endsWith('.test.js'));

test('counts stay at or below test/baselines.json; the update only lowers', () => {
  const { measure, lower, FILE } = require('../scripts/baselines');
  const baselines = JSON.parse(read(FILE));
  const actual = measure();
  assert.ok(actual.uiSilentCatches > 30 && actual.logAndContinue > 20, 'does the counting still find anything?');
  const over = Object.keys(actual).filter(k => !(actual[k] <= baselines[k]));
  assert.deepEqual(
    over.map(k => `${k}: ${actual[k]} > ${baselines[k]}`),
    [],
    'reduce the count; baselines never rise',
  );
  assert.deepEqual(lower({ a: 5, b: 5, lint: 0 }, { a: 7, b: 3 }), { a: 5, b: 3, lint: 0 });
});

test('module-wide state and config() readers stay where they are named', () => {
  // All requests of a process share module state; what is process-wide stands in src/infra/processWide.ts
  // with a reason. Domain areas get the configuration as k.config instead of reading config().
  const STATE = /^(?:export )?(?:let |const \w+(?:: [^=\n]+)? = new (?:Map|Set|WeakMap|WeakSet)\b(?:<[^\n]*>)?\(\))/m;
  const state = serverFiles()
    .filter(f => STATE.test(read(f)))
    .map(rel);
  assert.deepEqual(state, ['db/transaction.ts'], 'module-wide state: k.compartments or src/infra/processWide.ts');
  const CONFIG_READERS = /^(startup\/|server\.ts$|src\/(infra|http)\/|db\/|src\/account\/bcryptLimit\.ts$)/;
  const readers = serverFiles().filter(f => /\bconfig\(\)/.test(withoutComments(read(f))));
  assert.ok(readers.length > 3, 'does the search still find config()?');
  assert.deepEqual(
    readers.map(rel).filter(r => !CONFIG_READERS.test(r)),
    [],
    'take k.config or a parameter',
  );
});

test('rawHtml() takes no template with ${…} and no .join()', () => {
  // html`` escapes every inserted value; a template or join inside rawHtml() inserts them unescaped.
  const js = files(path.join(WEB, 'public', 'js'), /\.js$/).filter(f => !f.endsWith('bundle.js'));
  const argsOf = (/** @type {string} */ s) =>
    [...s.matchAll(/(?<![\w.])(?<!function )rawHtml\(/g)].map(m => {
      let i = (m.index ?? 0) + m[0].length;
      for (let depth = 0; i < s.length && !(s[i] === ')' && depth-- === 0); i++) if (s[i] === '(') depth++;
      return s.slice((m.index ?? 0) + m[0].length, i);
    });
  const args = js.flatMap(f => argsOf(withoutComments(read(f))).map(a => `${rel(f)}: ${a}`));
  assert.ok(args.length > 30, `only ${args.length} rawHtml() calls`);
  assert.deepEqual(
    args.filter(a => /:\s*`[^`]*\$\{|\.join\(/.test(a)),
    [],
    'use html`` and joinHtml()',
  );
});

test('every test file names its counter-check, reads no Android source and uses the real setup', () => {
  // A test that was never red is unproven (CLAUDE.md). What the app needs from the server stands in
  // shared/app-interface.json. Test data via testData(), code under test via testAccess().
  const all = [...testFiles(), ...fs.readdirSync(path.join(__dirname, 'helpers')).map(n => `helpers/${n}`)];
  const text = (/** @type {string} */ n) => read(path.join(__dirname, n));
  assert.deepEqual(
    testFiles().filter(n => !/Gegenprobe|counter-check/i.test(text(n))),
    [],
    'name a counter-check',
  );
  const others = all.filter(n => n !== 'ratchets.test.js');
  const ANDROID = /require\(['"]\.\/helpers\/android['"]\)|['"`]Android-App['"`/]|\.kt['"`]/;
  assert.deepEqual(
    others.filter(n => ANDROID.test(text(n))),
    [],
    'web tests read no Android source',
  );
  const FACADE =
    /(?<!\}\s*=\s*)(?:_req\w*|buildAndRequire\(\))\(\s*['"]db\/database(?:\.js)?['"]\s*\)|\bdbOderSkip\(|\.standardDb\(/;
  assert.deepEqual(
    others.filter(n => FACADE.test(withoutComments(text(n)))),
    [],
    'no DB facade',
  );
});

test('German identifiers: none in the server, none in the tests', () => {
  const { germanIdentifiers, isGerman } = require('./helpers/german-identifiers');
  const { NOT_OUR_FILES, NOT_OURS, NOT_OURS_IN_TESTS, NOT_OURS_UI } = require('./helpers/not-ours');
  assert.ok(isGerman('preiseNachladen') && isGerman('liesPause') && !isGerman('importStatus'), 'sample words');
  assert.deepEqual(
    [...germanIdentifiers("const a = `x ${`y`} w`; const r = /'/; const fehlerZahl = 1;")],
    ['fehlerZahl'],
  );
  const CODE = /\.(ts|js|mjs|cjs)$/;
  const server = [
    path.join(WEB, 'server.ts'),
    ...[...SERVER_DIRS, 'scripts'].flatMap(d => files(path.join(WEB, d), CODE)),
  ];
  const scan = (/** @type {string[]} */ list, /** @type {Set<string>} */ exempt) => {
    const found = new Map();
    const seen = new Set();
    for (const f of list)
      for (const id of germanIdentifiers(read(f))) {
        seen.add(id);
        if (!exempt.has(id) && !found.has(id)) found.set(id, rel(f));
      }
    return { found: [...found].map(([id, f]) => `${f}: ${id}`), seen };
  };
  const serverExempt = new Set(Object.values(NOT_OURS).flat());
  const s = scan(
    server.filter(f => !NOT_OUR_FILES.has(rel(f))),
    serverExempt,
  );
  assert.deepEqual(s.found, [], 'English identifiers; a stored or foreign name goes into helpers/not-ours.js');
  assert.deepEqual(
    [...serverExempt].filter(id => !s.seen.has(id)),
    [],
    'exception without an occurrence',
  );
  const own = Object.values(NOT_OURS_IN_TESTS).flat();
  const t = scan(files(__dirname, CODE), new Set([...serverExempt, ...Object.values(NOT_OURS_UI).flat(), ...own]));
  assert.ok(t.seen.has('getuid'), 'the test search finds nothing');
  assert.deepEqual(t.found, [], 'English identifiers in the tests');
  assert.deepEqual(
    own.filter(id => !t.seen.has(id)),
    [],
    'exception without an occurrence',
  );
  // Keys of compartments and process events are names of the code, though written as strings.
  const keys = serverFiles().flatMap(f =>
    [...read(f).matchAll(/\b(?:slot|processEvent)\(\s*'([^']+)'/g)]
      .filter(m => m[1].split(/[:_]/).some(isGerman))
      .map(m => `${rel(f)}: ${m[1]}`),
  );
  assert.deepEqual(keys, [], 'keys of compartments and process events in English');
});

test('no German assertion messages; no German names in the UI code', () => {
  const { messages, isGermanMessage, germanMessages } = require('./helpers/assert-messages');
  assert.ok(messages(`assert${'.'}ok(x, 'Die Liste fehlt')`).some(isGermanMessage), 'sample German message');
  assert.deepEqual(germanMessages(__dirname), [], 'assertion messages in English; quote user texts in „…“');
  const { germanNames, contractNames, germanWords } = require('./helpers/german-names');
  const { NOT_OURS_UI } = require('./helpers/not-ours');
  assert.deepEqual(germanWords('fehlerZustand'), ['fehler', 'zustand'], 'the word list does not apply');
  const allowed = new Set([...contractNames(), ...Object.values(NOT_OURS_UI).flat()]);
  assert.ok(allowed.has('tile_price'), 'the contract delivers no names');
  assert.deepEqual(germanNames(allowed), [], 'German names in the UI code: rename them to English');
});

test('German comment sentences: none in the server code and scripts', () => {
  const { germanCommentLines } = require('./helpers/german-comments');
  assert.deepEqual(
    germanCommentLines(
      '// Die Rolle hebt den Zeilenschutz auf, wenn sie die Tabellen besitzt.\n// Keeps the list as it is.',
    ),
    ['// Die Rolle hebt den Zeilenschutz auf, wenn sie die Tabellen besitzt.'],
    'sample sentence',
  );
  const found = [...serverFiles(), ...files(path.join(WEB, 'scripts'), /\.(ts|js)$/)].flatMap(f =>
    germanCommentLines(read(f)).map(l => `${rel(f)}: ${l.slice(0, 100)}`),
  );
  assert.deepEqual(found, [], 'German comment sentences; comments are English (CLAUDE.md)');
});

test('frozen German names still live where test/helpers/not-ours.js says', () => {
  const { FROZEN } = require('./helpers/not-ours');
  assert.ok(FROZEN.length >= 5, 'the list is empty');
  const gone = FROZEN.filter(({ name, file }) => !read(path.join(WEB, file)).includes(name)).map(
    ({ name, file }) => `${name} (${file})`,
  );
  assert.deepEqual(gone, [], 'renamed: remove the entry from FROZEN');
});
