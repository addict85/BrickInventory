/**
 * Two price services side by side: Brick Owl's numbers and prices are loaded into the database whichever service is
 * chosen, every price stays under its service, and switching shows the chosen one's at once.
 *
 * Counter-checks (each alone, as patches in test-counterchecks/):
 *   A  currentPrices() without the source filter → red: “a switch shows only the chosen service's price”
 *   B  the colour left out of priceBoid() → red: “a part without a known colour has no price”
 *   C  brickowlReady() always true → red: “numbers or prices that are not loaded are no answer”
 *   D  dropOlderBoPrices() without the empty-file check before it → red: “an empty file keeps the prices”
 *   E  LOOKED_UP always true → red: “a number only Brick Owl named is still looked up at BrickLink”
 *   F  the missing rate no longer an error → red: “a missing exchange rate leaves the price as it was”
 *   G  NumberNotLookedUp no longer told apart in fetchAndCachePrice() → red: “a set newer than the lists …”
 *   H  the check of the used-up quota left out of syncBrickowl() → red: “a used-up quota waits for the next day”
 *   I  KEPT_FOR_LISTS 0 → red: “look-ups leave calls for the price files”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { httpsStub, reply } = require('../helpers/https-stub');

const FIELDS = ['average', 'qty_average', 'min', 'max'];
const HEADER = [
  'boid',
  ...['6months', 'current'].flatMap(p => ['new', 'used'].flatMap(c => FIELDS.map(f => `${p}_${f}_${c}`))),
];
/** @param {[string, number][]} rows  BOID and price of a new one, in pounds */
const csv = rows =>
  [
    HEADER.join(','),
    ...rows.map(([boid, p]) => HEADER.map(h => (h === 'boid' ? boid : /^6months.*new$/.test(h) ? p : '')).join(',')),
  ].join('\n');
const JOB = /** @type {any} */ ({
  signal: new AbortController().signal,
  ended: false,
  attempt: 1,
  progress: async () => true,
  heartbeat: async () => true,
});

test('Brick Owl beside BrickLink', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  t.after(() => db.pool.end().catch(() => {}));
  const { setGlobalSetting } = _req('src/settings/settings.js');
  const { syncBrickowl, brickowlKeyChanged } = _req('src/finances/brickowlSync.js');
  const { lookUpBrickowlIds } = _req('src/finances/brickowlIds.js');
  const { fetchPrice } = _req('src/finances/calculation/prices.js');
  const { fetchAndCachePrice } = _req('src/finances/priceRun.js');
  const { fetchPartPrice } = _req('src/finances/calculation/piecePrices.js');
  const { effectiveNumber } = _req('src/catalog/repository/blMapping.js');

  await db.run('DELETE FROM exchange_rates');
  await db.run(
    `INSERT INTO exchange_rates (currency, day, per_eur) VALUES ('GBP', CURRENT_DATE, 0.8), ('CHF', CURRENT_DATE, 1)`,
  );
  await db.run(
    `INSERT INTO rb_parts (part_num, name) VALUES ('3001', 'Brick'), ('3002', 'Brick') ON CONFLICT DO NOTHING`,
  );
  await db.run(
    `INSERT INTO rb_colors (id, name, rgb, bl_color_id) VALUES (4, 'Red', 'C91A09', 5), (1777, 'Odd', '000000', 77)
     ON CONFLICT (id) DO UPDATE SET bl_color_id = EXCLUDED.bl_color_id`,
  );
  await db.run(`INSERT INTO bl_mapping (type, rb_id) VALUES ('part', '3001') ON CONFLICT DO NOTHING`);

  /** @type {Record<string, [string, number][]>} */
  const files = { set: [['500', 80]], gear: [['600', 8]], minifigure: [['700', 4]], part: [['800-38', 0.8]] };
  /** @type {Record<string, object>} */
  const lists = {
    'Set|set_number': { 500: ['10294-1'], 499: ['99999-1'] },
    'Gear|set_number': { 600: ['5005358-1'] },
    'Part|rebrickable_id': { '800-38': ['3001'], '801-38': ['3002'] },
    'Part|bl_item_no': {},
    'Minifigure|rebrickable_id': { 700: ['fig-000001'] },
    'Minifigure|bl_item_no': {},
  };
  const stub = await httpsStub(t, (c, res) => {
    const u = new URL(c.path, 'https://x');
    const type = u.searchParams.get('type') ?? '';
    if (c.host !== 'api.brickowl.com') return reply(res, 404, {});
    if (u.pathname.endsWith('price_history_bulk')) return reply(res, 200, csv(files[type] ?? []));
    if (u.pathname.endsWith('color_list')) return reply(res, 200, { 38: { bl_ids: ['5'] } });
    if (u.pathname.endsWith('id_list'))
      return reply(res, 200, { boids: lists[`${type}|${u.searchParams.get('id_type')}`] ?? [] });
    if (u.pathname.endsWith('id_lookup'))
      return reply(res, 200, { boids: type === 'Set' && u.searchParams.get('id') === '40806-1' ? ['510'] : [] });
    return reply(res, 404, {});
  });
  const price = (/** @type {string} */ sn, ttl = 0) => fetchPrice(sn, 'N', 'sold', 'CHF', ttl);

  await t.test('numbers or prices that are not loaded are no answer', async () => {
    await setGlobalSetting('brickowl_api_key', 'bo-secret');
    await setGlobalSetting('price_service', 'brickowl');
    // The number alone is not enough: without the price file a stored zero would read as “no price”.
    await db.run(`INSERT INTO bl_mapping (type, rb_id, bo_id) VALUES ('set', '10294-1', '500')`);
    await assert.rejects(price('10294-1'));
    assert.equal((await db.get('SELECT count(*)::int AS n FROM price_cache')).n, 0);
    await db.run(`DELETE FROM bl_mapping WHERE type = 'set'`);
  });

  await t.test('numbers and prices load while BrickLink is chosen, beside its numbers', async () => {
    await setGlobalSetting('price_service', 'bricklink');
    await syncBrickowl(JOB);
    const rows = await db.all(
      `SELECT type, rb_id, bl_id, bo_id FROM bl_mapping WHERE bo_id IS NOT NULL ORDER BY type, rb_id`,
    );
    assert.deepEqual(
      rows.map((/** @type {any} */ r) => `${r.type} ${r.rb_id} ${r.bl_id} ${r.bo_id}`),
      [
        'color 4 5 38',
        'fig fig-000001 null 700',
        'part 3001 null 800',
        'part 3002 null 801',
        'set 10294-1 null 500',
        'set 5005358-1 null 600',
        'set 99999-1 null 499',
      ],
    );
  });

  await t.test('a number only Brick Owl named is still looked up at BrickLink', async () => {
    assert.equal(await effectiveNumber(db, 'part', '3002'), null);
    assert.equal(await effectiveNumber(db, 'part', '3001'), '3001');
  });

  await t.test("a switch shows only the chosen service's price", async () => {
    await db.run(
      `INSERT INTO price_cache (set_number, condition, currency_code, avg_price, qty_avg_price, fetched_at)
       VALUES ('10294-1', 'N', 'CHF', 555, 555, NOW())`,
    );
    assert.equal(Number((await price('10294-1', 24)).avg_price), 555);
    await setGlobalSetting('price_service', 'brickowl');
    // 80 pounds at 0.8 pounds and 1 franc per euro.
    assert.equal(Number((await price('10294-1', 24)).avg_price), 100);
    await setGlobalSetting('price_service', 'bricklink');
    assert.equal(Number((await price('10294-1', 24)).avg_price), 555);
    await setGlobalSetting('price_service', 'brickowl');
    const kept = await db.all(
      `SELECT source, avg_price::float AS p FROM price_cache WHERE set_number = '10294-1' ORDER BY source`,
    );
    assert.deepEqual(kept, [
      { source: 'bricklink', p: 555 },
      { source: 'brickowl', p: 100 },
    ]);
    const history = await db.all(`SELECT DISTINCT source FROM price_history WHERE set_number = '10294-1'`);
    assert.deepEqual(history, [{ source: 'brickowl' }]);
  });

  await t.test('a part is priced in its colour', async () => {
    assert.equal(Number((await fetchPartPrice('3001', 4, 'N', 'CHF', 0)).avg_price), 1);
  });

  await t.test('a part without a known colour has no price', async () => {
    const r = await fetchPartPrice('3001', 1777, 'N', 'CHF', 0);
    assert.equal(Number(r.avg_price ?? 0), 0);
  });

  await t.test('a set newer than the lists is noted and looked up', async () => {
    // No answer yet: a stored zero would hide the price for a day once the number is known.
    await assert.rejects(price('40806-1'));
    // … and only this set waits, not the whole price run.
    assert.equal(await fetchAndCachePrice('40806-1', 'N', 'sold', 'CHF'), 'skipped');
    stub.calls.length = 0;
    await syncBrickowl(JOB);
    await lookUpBrickowlIds(JOB);
    const { bo_id } = await db.get(`SELECT bo_id FROM bl_mapping WHERE type = 'set' AND rb_id = '40806-1'`);
    assert.equal(bo_id, '510');
    // Lists and files are fresh: Brick Owl is asked for the missing number only.
    assert.deepEqual([...new Set(stub.calls.map(c => c.path.split('?')[0]))], ['/v1/catalog/id_lookup']);
  });

  await t.test('a missing exchange rate leaves the price as it was', async () => {
    await db.run(`DELETE FROM exchange_rates WHERE currency = 'GBP'`);
    await price('10294-1').catch(() => {});
    const { p } = await db.get(
      `SELECT avg_price::float AS p FROM price_cache WHERE set_number = '10294-1' AND source = 'brickowl'`,
    );
    assert.equal(p, 100);
  });

  await t.test('an empty file keeps the prices', async () => {
    files.set = [];
    await db.run(`UPDATE run_state SET value = (value::jsonb #- '{loaded,set}')::text WHERE key = 'brickowl_stand'`);
    await brickowlKeyChanged();
    await assert.rejects(syncBrickowl(JOB), /holds no prices/);
    assert.equal((await db.get(`SELECT count(*)::int AS n FROM bo_prices WHERE file = 'set'`)).n, 1);
  });

  await t.test('look-ups leave calls for the price files', async () => {
    await db.run(`INSERT INTO bl_mapping (type, rb_id) VALUES ('set', '77777-1') ON CONFLICT DO NOTHING`);
    const used = (await db.get(`SELECT count FROM api_calls WHERE api = 'brickowl' AND account_id = 0`)).count;
    assert.ok(used > 0, 'the calls so far were counted');
    // Enough for the lists and files of a day, so nothing may be spent on a single number.
    await setGlobalSetting('api_limit_brickowl', String(used + 20));
    const before = stub.calls.length;
    await lookUpBrickowlIds(JOB);
    assert.equal(stub.calls.length, before);
    await setGlobalSetting('api_limit_brickowl', '5000');
    await lookUpBrickowlIds(JOB);
    assert.ok(stub.calls.at(-1)?.path.includes('id_lookup'), 'with room the number is looked up');
  });

  await t.test('a used-up quota waits for the next day', async () => {
    await db.run(`UPDATE run_state SET value = (value::jsonb #- '{loaded,set}')::text WHERE key = 'brickowl_stand'`);
    await brickowlKeyChanged();
    await setGlobalSetting('api_limit_brickowl', '1');
    const before = stub.calls.length;
    await syncBrickowl(JOB);
    assert.equal(stub.calls.length, before);
    const { value } = await db.get(`SELECT value FROM run_state WHERE key = 'brickowl_stand'`);
    assert.deepEqual(JSON.parse(value).tried, {}, 'nothing counts as tried');
  });
});
