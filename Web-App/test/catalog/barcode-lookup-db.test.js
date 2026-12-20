/**
 * A barcode scan asks as few external sources as it can, and never keeps the app waiting longer
 * than BARCODE_BUDGET_MS. Rebrickable, Brickset, UPCitemdb and the instruction host are one local
 * HTTPS stub (helpers/https-stub.js); the services run with the real throttle.
 *
 * Counter-checks (08.12.2026, each alone, then reverted):
 *   A  barcodeResult() asks Rebrickable even for a complete catalog row → red “a set the catalog
 *      knows …” (3 Rebrickable calls instead of 1)
 *   B  setCatalog() without the CSV inventory for the figures → red “a set the catalog knows …”
 *      (minifigs null instead of 3)
 *   C  fromBrickset() without `rb: r.rb` → red “the detail the number resolution fetched …”
 *      (/lego/sets/<n>/ fetched twice)
 *   D  resolveBarcode() without rememberedBarcode() → red “a second scan …” (search asked again)
 *   E  guesses remembered too (isGuess check removed) → red “a guess is asked again …”
 *   F  remembered number not followed through set_aliases → red “a remembered number follows …”
 *   G  findSetByBarcode() awaits the lookup without the budget → red “a slow Rebrickable …” (3 s)
 *   H  no joining of running lookups → red “a slow Rebrickable …” (search asked twice)
 *   I  productTitle() again through httpsGetRobust → red “UPCitemdb's 429 …” (three calls)
 *   J  httpsGetRobust() throttles Rebrickable on any host's 429 → red “another host's 429 …” (with a
 *      0 s wait in the 429 it stayed green: the pause was too short to see, hence 2 s)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testServices } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { httpsStub, reply } = require('../helpers/https-stub');

const n = String(process.pid % 10000).padStart(4, '0');
const LOCAL = `61${n}-1`;
const REMOTE = `62${n}-1`;
const GUESS = `64${n}-1`;
const OLD = `63${n}-1`;
const EAN = {
  local: '5702010000011',
  remote: '5702010000028',
  guess: '5702010000035',
  alias: '5702010000042',
  slow: '5702010000059',
  unknown: '5702010000066',
};
const BRICKSET = {
  [EAN.local]: LOCAL,
  [EAN.remote]: REMOTE,
  [EAN.slow]: LOCAL,
};
const SLOW_MS = 3000;

test('a barcode scan asks as few sources as it can', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const { setGlobalSetting, deleteGlobalValues } = _req('src/settings/settings.js');
  const { setConfig } = _req('src/infra/config.js');
  const numbers = [LOCAL, REMOTE, GUESS, OLD];
  const inventory = 900_000 + Number(n);
  const clean = async () => {
    await db.run('DELETE FROM barcode_sets WHERE barcode = ANY($1)', [Object.values(EAN)]);
    await db.run('DELETE FROM set_aliases WHERE alias = ANY($1)', [numbers]);
    await db.run('DELETE FROM rb_inventory_minifigs WHERE inventory_id = $1', [inventory]);
    await db.run('DELETE FROM rb_inventories WHERE id = $1', [inventory]);
    await db.run('DELETE FROM set_catalog WHERE set_number = ANY($1)', [numbers]);
    await db.run('DELETE FROM rb_sets WHERE set_num = ANY($1)', [numbers]);
  };
  await clean();
  t.after(async () => {
    setConfig(null);
    await clean().catch(() => {});
    await deleteGlobalValues('rebrickable_api_key', 'brickset_api_key').catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await setGlobalSetting('rebrickable_api_key', 'rb-key');
  await setGlobalSetting('brickset_api_key', 'bs-key');
  for (const [sn, name] of [
    [LOCAL, 'Local Set'],
    [GUESS, 'Guessed Set'],
  ])
    await db.run(
      `INSERT INTO rb_sets (set_num, name, year, num_parts, set_img_url, source)
       VALUES ($1, $2, 2023, 100, $3, 'csv')`,
      [sn, name, `https://cdn.rebrickable.com/media/sets/${sn}.jpg`],
    );
  await db.run('INSERT INTO rb_inventories (id, set_num, version) VALUES ($1, $2, 1)', [inventory, LOCAL]);
  await db.run(
    `INSERT INTO rb_inventory_minifigs (inventory_id, fig_num, quantity) VALUES ($1, 'fig-1', 2), ($1, 'fig-2', 1)`,
    [inventory],
  );

  const stub = await httpsStub(t, (c, res) => {
    const u = new URL(`https://${c.host}${c.path}`);
    if (c.host === 'brickset.com') {
      const query = JSON.parse(new URLSearchParams(c.body).get('params') || '{}').query;
      const sn = BRICKSET[query];
      const set = sn && {
        number: sn.replace(/-1$/, ''),
        numberVariant: 1,
        name: 'From Brickset',
        year: 2025,
        theme: 'City',
        pieces: 300,
        minifigs: /** @type {null} */ (null),
        image: /** @type {null} */ (null),
        barcode: {},
        itemNumber: /** @type {null} */ (null),
      };
      return reply(res, 200, { status: 'success', matches: set ? 1 : 0, sets: set ? [set] : [] });
    }
    if (c.host === 'api.upcitemdb.com') return reply(res, 429, { code: 'TOO_FAST', message: 'daily limit' });
    if (c.host === 'lego.brickinstructions.com')
      return reply(res, 429, { detail: 'Request was throttled. Expected available in 2 seconds.' });
    const search = u.searchParams.get('search');
    if (search === EAN.slow)
      return void setTimeout(() => reply(res, 200, { count: 0, next: null, previous: null, results: [] }), SLOW_MS);
    if (search === EAN.guess) {
      const results = [{ set_num: GUESS, name: 'Guessed Set', year: 2023, num_parts: 100 }];
      return reply(res, 200, { count: 1, next: null, previous: null, results });
    }
    if (search !== null) return reply(res, 200, { count: 0, next: null, previous: null, results: [] });
    if (u.pathname.includes('/minifigs/'))
      return reply(res, 200, { count: 4, next: null, previous: null, results: [] });
    const sn = /\/lego\/sets\/([^/]+)\/$/.exec(u.pathname)?.[1];
    if (sn === REMOTE || sn === GUESS)
      return reply(res, 200, {
        set_num: sn,
        name: 'Remote',
        year: 2025,
        num_parts: 300,
        theme_id: 1,
        external_ids: {},
      });
    return reply(res, 404, { detail: 'Not found.' });
  });
  const sets = () => testServices().sets;
  /** The Rebrickable calls of `scan`, as paths. */
  const rebrickableCalls = async (/** @type {() => Promise<unknown>} */ scan) => {
    const before = stub.calls.length;
    const value = /** @type {any} */ (await scan());
    const calls = stub.calls.slice(before).filter(c => c.host === 'rebrickable.com');
    return { value, calls: calls.map(c => c.path.replace('/api/v3', '')) };
  };

  await t.test('a set the catalog knows needs only the Rebrickable search', async () => {
    const { value, calls } = await rebrickableCalls(() => sets().findSetByBarcode(EAN.local));
    assert.deepEqual(calls, [`/lego/sets/?search=${EAN.local}&page_size=5`]);
    assert.equal(value.set_number, LOCAL);
    assert.equal(value.source, 'brickset-ean');
    assert.equal(value.uncertain, false);
    assert.equal(value.name, 'Local Set');
    assert.equal(value.minifigs, 3, 'the figures from the CSV inventory');
    assert.equal(value.image_url, `https://cdn.rebrickable.com/media/sets/${LOCAL}.jpg`);
  });

  await t.test('the detail the number resolution fetched is not fetched again', async () => {
    const { value, calls } = await rebrickableCalls(() => sets().findSetByBarcode(EAN.remote));
    assert.equal(value.set_number, REMOTE);
    assert.equal(value.minifigs, 4);
    assert.equal(calls.filter(p => p.startsWith(`/lego/sets/${REMOTE}/?`) || p === `/lego/sets/${REMOTE}/`).length, 1);
  });

  await t.test('a second scan of the same box asks no source', async () => {
    const before = stub.calls.length;
    const value = await sets().findSetByBarcode(EAN.remote);
    assert.deepEqual(stub.calls.slice(before), []);
    assert.equal(value.set_number, REMOTE);
    assert.equal(value.source, 'brickset-ean');
    assert.equal(value.uncertain, false);
    assert.equal(value.name, 'Remote', 'the catalog row the first scan stored');
  });

  await t.test('a guess is asked again at the next scan', async () => {
    const first = await rebrickableCalls(() => sets().findSetByBarcode(EAN.guess));
    assert.equal(first.value.set_number, GUESS);
    assert.equal(first.value.uncertain, true);
    const second = await rebrickableCalls(() => sets().findSetByBarcode(EAN.guess));
    assert.ok(second.calls.includes(`/lego/sets/?search=${EAN.guess}&page_size=5`), JSON.stringify(second.calls));
    assert.equal(second.value.uncertain, true);
  });

  await t.test('a remembered number follows a later renumbering', async () => {
    await db.run(`INSERT INTO barcode_sets (barcode, set_number, source) VALUES ($1, $2, 'brickset-ean')`, [
      EAN.alias,
      OLD,
    ]);
    await db.run(`INSERT INTO set_aliases (alias, set_number, source) VALUES ($1, $2, 'brickset_item')`, [OLD, LOCAL]);
    const { value, calls } = await rebrickableCalls(() => sets().findSetByBarcode(EAN.alias));
    assert.equal(value.set_number, LOCAL);
    assert.deepEqual(calls, []);
  });

  await t.test('a slow Rebrickable answers within the budget and the lookup finishes behind it', async () => {
    setConfig({ barcodeBudgetMs: 300 });
    const slow = (/** @type {any} */ e) => e?.code === 'barcode_sources_slow' && e?.kind === 'upstream_timeout';
    const start = Date.now();
    await assert.rejects(sets().findSetByBarcode(EAN.slow), slow);
    assert.ok(Date.now() - start < 2000, `${Date.now() - start} ms`);
    await assert.rejects(sets().findSetByBarcode(EAN.slow), slow);
    const deadline = Date.now() + 15_000;
    while (!(await db.get('SELECT 1 AS x FROM barcode_sets WHERE barcode = $1', [EAN.slow])) && Date.now() < deadline)
      await new Promise(r => setTimeout(r, 100));
    setConfig(null);
    const value = await sets().findSetByBarcode(EAN.slow);
    assert.equal(value.set_number, LOCAL);
    const searches = stub.calls.filter(c => c.path.includes(`search=${EAN.slow}`));
    assert.equal(searches.length, 1, 'the second scan joined the running lookup');
  });

  await t.test("UPCitemdb's 429 costs one call and no waiting", async () => {
    const before = stub.calls.length;
    assert.equal(await sets().findSetByBarcode(EAN.unknown), null);
    assert.equal(stub.calls.slice(before).filter(c => c.host === 'api.upcitemdb.com').length, 1);
  });

  await t.test("another host's 429 does not pause Rebrickable", async () => {
    await db.run(
      `INSERT INTO api_cadence (api, next_at) VALUES ('rebrickable', clock_timestamp())
       ON CONFLICT (api) DO UPDATE SET next_at = clock_timestamp()`,
    );
    const r = await testServices().externalSources.sources.instructionImage(
      'https://lego.brickinstructions.com/instructions/60000/60391/001.jpg',
      {},
      3000,
    );
    assert.equal(r.status, 429);
    // The pause is written without waiting for it (rateLimiter.ts suspendTick).
    await new Promise(res => setTimeout(res, 300));
    const row = await db.get(
      `SELECT next_at > clock_timestamp() + interval '1 second' AS paused FROM api_cadence WHERE api = 'rebrickable'`,
    );
    assert.equal(row.paused, false);
  });
});
