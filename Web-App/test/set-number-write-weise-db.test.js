/**
 * A set number is written the same everywhere.
 *
 * Counter-checks: see at the respective substep.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const ROOT = path.join(__dirname, '..');
const { buildAndRequire, testData } = require('./helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('./helpers/db');
const db = testData();

// Set up BrickLink BEFORE the price paths pull out priceGuideQuery. The
// real client throws in exactly this situation — here it is only COUNTED how
// often it is asked at all.
const blPath = require.resolve(path.join(ROOT, 'dist', 'src/catalog/bricklinkPrices.js'));
const original = require(blPath);
let fetches = [];
require.cache[blPath].exports = Object.assign({}, original, {
  priceGuideQuery: async (_k, sn, cond) => {
    fetches.push(`${sn}|${cond}`);
    throw new Error(`${sn} — kein BrickLink-Preis verfuegbar`);
  },
});

test('the spelling of a set number is one rule', () => {
  const { withVersion, withoutVersion } = _req('src/infra/setNumber.js');
  assert.equal(withVersion('10179'), '10179-1');
  assert.equal(withVersion('10179-1'), '10179-1');
  assert.equal(withVersion('75192-2'), '75192-2');
  assert.equal(withoutVersion('10179'), '10179');
  assert.equal(withoutVersion('75192-2'), '75192');
});

test('the catalog answers the same no matter how the number is written', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req, { runMigrate: false }))) return;

  const BLANK = `g${process.pid}`; // this is how the caller asks
  const WITH_V = `${BLANK}-1`; // this is how clients/bricklink.ts stores it
  const cleanUp = () =>
    db.run('DELETE FROM catalog_cache WHERE set_number = ANY($1)', [[BLANK, WITH_V]]).catch(() => {});
  await cleanUp();

  try {
    // Write the marker exactly as clients/bricklink.ts writes it.
    await db.run(
      `INSERT INTO catalog_cache (set_number, bl_type, is_gear) VALUES ($1,'NONE',true)
       ON CONFLICT (set_number) DO UPDATE SET bl_type='NONE', is_gear=true`,
      [WITH_V],
    );

    const { fetchAndCachePrice } = _req('src/finances/priceRun.js');
    const { fetchPrice } = _req('src/finances/financeCalc.js');

    // Counter-check: in src/infra/setNumber.ts the withVersion() removed from catalogEntry()
    // -> the row with „without version suffix" turns red.
    for (const number of [BLANK, WITH_V]) {
      fetches = [];
      const r = await fetchAndCachePrice(number, 'N', 'sold', 'EUR', 24);
      assert.equal(
        r,
        'skipped_gear',
        `„${number}": the job asks BrickLink although the catalogue says there is ` +
          'no price — and counts the result as an error instead of as skipped',
      );
      assert.equal(fetches.length, 0, `„${number}": ${fetches.length} BrickLink-Abruf(e) umsonst`);

      fetches = [];
      const p = await fetchPrice(number, 'N', 'sold', 'EUR', 24);
      assert.equal(p.no_price, true, `„${number}": the request path reports no priceless entry`);
      assert.equal(fetches.length, 0, `„${number}": ${fetches.length} BrickLink-Abruf(e) umsonst`);
    }
  } finally {
    await cleanUp();
    await db.pool.end();
  }
});
