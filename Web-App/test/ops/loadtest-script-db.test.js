/**
 * npm run loadtest: the load script starts with minimal load against the
 * current routers, seeds its collection and gets only HTTP 200. It loaded
 * router files that no longer existed, and nobody noticed.
 *
 * Counter-checks (13.11.2026, each on its own):
 *   A  in scripts/ops/loadtest.js the path of the gallery reset to the former `/api/sets/?page=1…`
 *      → red (exit code 1, „Galerie (Seite 1) → HTTP 404“)
 *   B  the insert into set_parts left out in the seed → red (the count says „parts 0“;
 *      measured empty, the parts list would be worth nothing)
 *   C  (17.12.2026) the database cost per request not printed → red (no “… statements … connections”
 *      line; the measurement in docs/ relies on it)
 *   D  (18.12.2026) readsTogether() taken off financeOverview in src/finances/area.ts → red: “within
 *      budget” (Finanzübersicht over its connections; every query takes its own); the same with
 *      readTogether() in partsQuery → red there (Teile-Liste)
 *   E  the budget of `overview` deleted from scripts/ops/loadtest-budget.json → red: “no budget for overview”
 *   F  (20.12.2026) traceParts back to resolving the BrickLink color per part (blColorResolver not used;
 *      the seed has no rb_colors, an empty chart is not remembered) → red: GuV and Finanzübersicht
 *      269 statements, budget 32
 *   G  (26.12.2026) environmentOf() in scripts/ops/loadtest-db.js hands out the superuser's address →
 *      red (“the measured role escapes row security”): the budget would leave out what the policies cost
 *   H  (26.12.2026) readSet() without readTogether() → red: “within budget” (Set-Detail 52 statements, 13 connections)
 *   I  the seed's prices in EUR while the accounts count in CHF (seedPrices() with 'EUR') → red: “the seeded
 *      household has no market prices in CHF”; every finance number would be that of an empty calculation
 *   J  the call of roomForAllUsers() removed from scripts/ops/loadtest.js → red (exit code 1, “Bewertung
 *      Sets → HTTP 429”): the users share one account, whose waiting room for finances has eight places
 *
 * @superuser: the script empties the database and creates the roles it measures with.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const _req = require('../helpers/sources').buildAndRequire();
const { accessOrSkip } = require('../helpers/db');

const SCRIPT = path.join(__dirname, '..', '..', 'scripts', 'ops', 'loadtest.js');

test('the load script runs through without errors and within the database budget', async t => {
  if (!(await accessOrSkip(t, _req, { runMigrate: false }))) return;
  // 60 users: enough that some twenty finance requests of the one account wait at the same time.
  const r = spawnSync(process.execPath, [SCRIPT, '--users', '60', '--dauer', '1', '--sets', '20', '--budget'], {
    encoding: 'utf8',
    env: { ...process.env },
    timeout: 120_000,
  });
  const out = `${r.stdout}\n${r.stderr}`;
  assert.doesNotMatch(r.stdout, /Over budget/, `within budget\n${out}`);
  assert.equal(r.status, 0, out);
  // As superuser every policy is skipped, and the numbers are those of no installation.
  assert.match(r.stdout, /^Measured as loadtest_\w+_app: row security applies\.$/m, out);
  assert.match(r.stdout, /accounts 4, sets 31, parts 2725, minifigs 424, price_history \d{4}/, out);
  // 900 days touch 30 or 31 calendar months, depending on the day the test runs; fewer means a gap in the seed.
  assert.match(r.stdout, /^Market prices: \d+ of \d+ positions, 3[01] months\.$/m, out);
  for (const name of [
    'Galerie (Seite 1)',
    'Set-Detail',
    'Teile-Liste',
    'Minifiguren',
    'Bewertung Sets',
    'Finanzübersicht',
  ])
    assert.match(r.stdout, new RegExp(`^  ${name.replace(/[()]/g, '\\$&')}\\s+\\d+ ms$`, 'm'), name);
  assert.match(r.stdout, /^ {2}Galerie \(Seite 1\)\s+[\d.]+ statements\s+[\d.]+ connections$/m, out);
  // The cost does not depend on the machine: statements and connections per request against the budget.
  assert.match(r.stdout, /Every endpoint within its budget/, `within budget\n${out}`);
  assert.match(r.stdout, /No errors; every response HTTP 200/);
});
