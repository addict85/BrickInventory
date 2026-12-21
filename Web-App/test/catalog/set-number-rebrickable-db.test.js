/**
 * A set carries the number Rebrickable lists it under. Brickset answers a promotional set's EAN with
 * LEGO's number 5010881-1, which Rebrickable does not know; Rebrickable lists it under the EU item
 * number as 6671145-1. Rebrickable and Brickset are one local HTTPS stub (helpers/https-stub.js);
 * the Brickset client parses the real response shape, itemNumber included.
 *
 * Counter-checks (05.12.2026, each alone):
 *   A  rebrickableNumber() without the item-number loop → red “the EAN of a promotional set …”,
 *      “… Brickset's image through the proxy”, “the old number finds …”, “the repair moves …” and
 *      “typing the old number …” (5010881-1 stays, no alias)
 *   B  the own number treated as unknown (item numbers first) → red “a regular set keeps its
 *      number …” (75192-1 became 6175771-1)
 *   C  aliasMatches() not in setList() → red “the old number finds …” (sets list empty)
 *   D  proxyImageUrl() for cdn.rebrickable.com only → red “… Brickset's image through the proxy”
 *   E  plausible() true for every hit → red “a single plausible hit …” (three hits, number kept);
 *      `hits.length >= 1` instead of `=== 1` → red “an ambiguous search …” (40999-1 became 40999-2)
 *   F  renumberHoldings() without merging same-day acquisitions → red “the repair moves …”, “a second
 *      run …” and “typing the old number …” (the unique index idx_set_acq_acquisition_day refuses
 *      the update, the transaction rolls back, nothing moved)
 *   G  acquireSet() without aliasTarget() → red “typing the old number …” (5010881-1 created anew)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.IMAGE_FETCHES_PER_MINUTE = '1000';
// The number resolution needs up to six throttled Rebrickable calls; the scan budget is barcode-lookup-db's.
process.env.BARCODE_BUDGET_MS = '60000';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
const { buildAndRequire, testServices, asAccount } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { httpsStub, reply } = require('../helpers/https-stub');

const PROMO = '6671145-1';
const LEGO = '5010881-1';
const IMAGE_URL = 'https://images.brickset.com/sets/images/SWORKSHOP-1.jpg';
const PROMO_BS = {
  number: '5010881',
  numberVariant: 1,
  name: "Inside Santa's Workshop",
  year: 2026,
  theme: 'Promotional',
  pieces: 135,
  minifigs: /** @type {null} */ (null),
  image: { imageURL: IMAGE_URL, thumbnailURL: /** @type {null} */ (null) },
  barcode: { EAN: '5702018387405', UPC: '673419454520' },
  itemNumber: { NA: '6671146', EU: '6671145' },
};
/** Rebrickable's catalog in the stub; set_img_url null: Rebrickable has no image of the promo set. */
/** @type {Record<string, object>} */
const RB = {
  [PROMO]: { set_num: PROMO, name: "Inside Santa's Workshop", year: 2026, theme_id: 1, num_parts: 135 },
  '75192-1': { set_num: '75192-1', name: 'Millennium Falcon', year: 2017, theme_id: 1, num_parts: 7541 },
  '6175771-1': { set_num: '6175771-1', name: 'Other', year: 2017, theme_id: 1, num_parts: 1 },
};
/** @type {Record<string, object>} */
const BS_BY_QUERY = {
  5702018387405: PROMO_BS,
  5702015869935: {
    ...PROMO_BS,
    number: '75192',
    name: 'Millennium Falcon',
    year: 2017,
    pieces: 7541,
    itemNumber: { EU: '6175771', NA: '6175770' },
  },
  5702010000001: {
    ...PROMO_BS,
    number: '40999',
    name: 'Ambiguous',
    year: 2025,
    pieces: 200,
    itemNumber: /** @type {null} */ (null),
  },
  5702010000002: { ...PROMO_BS, number: '40998', name: 'Single', year: 2025, pieces: 200, itemNumber: {} },
};
/** @type {Record<string, object[]>} */
const SEARCH = {
  40999: [
    { set_num: '40999-2', name: 'A', year: 2025, num_parts: 200 },
    { set_num: '40999-3', name: 'B', year: 2024, num_parts: 200 },
  ],
  40998: [
    { set_num: '40998-2', name: 'Single', year: 2025, num_parts: 200 },
    { set_num: '40998-3', name: 'Single', year: 2019, num_parts: 200 },
    { set_num: '40998-4', name: 'Other', year: 2025, num_parts: 12 },
  ],
};

test('Brickset numbers become the number Rebrickable lists', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  const { setGlobalSetting, deleteGlobalValues } = _req('src/settings/settings.js');
  const { proxyImageUrl, proxyCachePathFor } = _req('src/images/images.js');
  const sharp = require('sharp');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bi-setnr-'));
  await sharp({ create: { width: 40, height: 30, channels: 4, background: '#2244aa' } }).toFile(
    path.join(tmp, 'set.png'),
  );
  const PNG = fs.readFileSync(path.join(tmp, 'set.png'));

  const numbers = [PROMO, LEGO, '75192-1', '6175771-1', '40999-1', '40999-2', '40998-1', '40998-2', 'csvprobe-1'];
  const clean = async () => {
    await db.run('DELETE FROM set_aliases WHERE alias = ANY($1) OR set_number = ANY($1)', [numbers]);
    await db.run('DELETE FROM set_catalog WHERE set_number = ANY($1)', [numbers]);
    await db.run('DELETE FROM rb_sets WHERE set_num = ANY($1)', [numbers]);
    await db.run('DELETE FROM catalog_cache WHERE set_number = ANY($1)', [numbers]);
    await db.run(`DELETE FROM run_state WHERE key = 'set_number_repair'`);
  };
  await clean();
  /** @param {string} name */
  const user = async name => {
    await db.run('DELETE FROM users WHERE username = $1', [name]);
    return (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1,'x',true,true) RETURNING id`,
        [name],
      )
    ).id;
  };
  const uid = await user(`setnr-a-${process.pid}`);
  const owner = await user(`setnr-b-${process.pid}`);
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, owner]]).catch(() => {});
    await clean().catch(() => {});
    await deleteGlobalValues('rebrickable_api_key', 'brickset_api_key').catch(() => {});
    const cached = proxyCachePathFor(IMAGE_URL);
    for (const f of [tmp, cached, `${cached}.ct`, `${cached}_thumb.jpg`])
      fs.rmSync(f, { recursive: true, force: true });
    await db.pool.end().catch(() => {});
  });
  await setGlobalSetting('rebrickable_api_key', 'rb-key');
  await setGlobalSetting('brickset_api_key', 'bs-key');

  const stub = await httpsStub(t, (c, res) => {
    const u = new URL(`https://${c.host}${c.path}`);
    if (c.host === 'images.brickset.com') {
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(PNG.length) });
      return void res.end(PNG);
    }
    if (c.host === 'brickset.com') {
      const p = JSON.parse(new URLSearchParams(c.body).get('params') || '{}');
      const s = p.setNumber === LEGO ? PROMO_BS : BS_BY_QUERY[p.query];
      return reply(res, 200, { status: 'success', matches: s ? 1 : 0, sets: s ? [s] : [] });
    }
    const term = u.searchParams.get('search');
    if (term !== null) {
      const results = SEARCH[term] ?? [];
      return reply(res, 200, { count: results.length, next: null, previous: null, results });
    }
    if (u.pathname.includes('/minifigs/'))
      return reply(res, 200, { count: 0, next: null, previous: null, results: [] });
    const m = /\/lego\/sets\/([^/]+)\/$/.exec(u.pathname);
    const set = m ? RB[m[1]] : null;
    return set
      ? reply(res, 200, { ...set, set_img_url: null, external_ids: {} })
      : reply(res, 404, { detail: 'Not found.' });
  });
  /** @param {string} host */
  const asked = host => stub.calls.filter(c => c.host === host).map(c => decodeURIComponent(c.path));
  /** @param {string} code */
  const barcode = code => asAccount(uid, () => testServices().sets.findSetByBarcode(code));

  await t.test('the EAN of a promotional set yields the EU item number Rebrickable lists', async () => {
    const hit = await barcode('5702018387405');
    assert.equal(hit?.set_number, PROMO, JSON.stringify({ hit, rb: asked('rebrickable.com') }));
    assert.equal(hit?.source, 'brickset-ean');
    const alias = await db.get('SELECT set_number, source FROM set_aliases WHERE alias = $1', [LEGO]);
    assert.deepEqual(alias, { set_number: PROMO, source: 'brickset_item' });
  });

  await t.test('Rebrickable has no image: the result shows Brickset’s image through the proxy', async () => {
    const hit = await barcode('5702018387405');
    assert.equal(hit?.image_url, IMAGE_URL);
    const row = await db.get('SELECT image_url FROM set_catalog WHERE set_number = $1', [PROMO]);
    assert.equal(row?.image_url, IMAGE_URL);
    const proxied = proxyImageUrl(IMAGE_URL);
    assert.equal(proxied, `/api/v2/img-proxy?url=${encodeURIComponent(IMAGE_URL)}`);
    const { base } = testServer(_req, { session: { userId: uid, username: `setnr-a-${process.pid}` }, t });
    const r = await fetch(`${base}${proxied}`);
    assert.equal(r.status, 200);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(PNG), 'not the Brickset image');
  });

  await t.test('the old number finds the set: barcode, set list and catalog', async () => {
    const before = asked('brickset.com').length;
    const hit = await barcode('5010881');
    assert.equal(hit?.set_number, PROMO);
    assert.equal(asked('brickset.com').length, before, 'the alias needs no Brickset call');
    await db.run('INSERT INTO sets (user_id, set_number) VALUES ($1, $2)', [uid, PROMO]);
    await db.run(`INSERT INTO set_acquisitions (user_id, set_number, quantity, currency) VALUES ($1, $2, 1, 'CHF')`, [
      uid,
      PROMO,
    ]);
    const { base } = testServer(_req, { session: { userId: uid, username: `setnr-a-${process.pid}` }, t });
    const list = await (await fetch(`${base}/api/v2/sets?search=5010881`)).json();
    assert.deepEqual(
      list.sets.map((/** @type {{ set_number: unknown }} */ s) => s.set_number),
      [PROMO],
    );
    const catalog = await (await fetch(`${base}/api/v2/catalog/sets?q=5010881`)).json();
    assert.ok(
      catalog.sets.some((/** @type {{ set_number: unknown }} */ s) => s.set_number === PROMO),
      JSON.stringify(catalog.sets.map((/** @type {{ set_number: unknown }} */ s) => s.set_number)),
    );
  });

  await t.test('a regular set keeps its number although Brickset lists item numbers', async () => {
    const hit = await barcode('5702015869935');
    assert.equal(hit?.set_number, '75192-1');
    assert.equal(
      asked('rebrickable.com').some(p => p.includes('6175771')),
      false,
      'the EU item number was asked',
    );
    assert.equal(await db.get('SELECT 1 FROM set_aliases WHERE set_number = $1', ['75192-1']), undefined);
  });

  await t.test('a single plausible search hit is taken', async () => {
    const hit = await barcode('5702010000002');
    assert.equal(hit?.set_number, '40998-2');
    const alias = await db.get('SELECT source FROM set_aliases WHERE alias = $1', ['40998-1']);
    assert.equal(alias?.source, 'rebrickable_search');
  });

  await t.test('an ambiguous search keeps the original number', async () => {
    const hit = await barcode('5702010000001');
    assert.equal(hit?.set_number, '40999-1');
    assert.equal(await db.get('SELECT 1 FROM set_aliases WHERE alias = $1', ['40999-1']), undefined);
  });

  await t.test('the repair moves existing entries, keeps purchase data and merges quantities', async () => {
    await db.run(`DELETE FROM set_aliases WHERE alias = $1`, [LEGO]);
    await db.run(`INSERT INTO rb_sets (set_num, name, source) VALUES ('csvprobe-1', 'probe', 'csv')`);
    await db.run(
      `INSERT INTO sets (user_id, set_number, added_at) VALUES ($1, $2, '2026-11-20'), ($1, $3, '2026-12-01')`,
      [owner, LEGO, PROMO],
    );
    /**
     * @param {string} sn
     * @param {string} day
     * @param {number} qty
     * @param {number | null} price
     * @param {string} condition
     */
    const acquisition = (sn, day, qty, price, condition) =>
      db.run(
        `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, currency, created_at)
         VALUES ($1, $2, $3, $4, $5, 'CHF', $6)`,
        [owner, sn, qty, price, condition, `${day}T10:00:00Z`],
      );
    await acquisition(LEGO, '2026-12-01', 1, 39.9, 'N');
    await acquisition(LEGO, '2026-12-02', 2, null, 'U');
    await acquisition(PROMO, '2026-12-01', 1, 39.9, 'N');
    await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, $2, 'U')`, [owner, LEGO]);

    const r = await testServices().sets.repairSetNumbers();
    assert.deepEqual(r, { renumbered: 1, complete: true });
    const sets = await db.all('SELECT set_number, added_at FROM sets WHERE user_id = $1', [owner]);
    assert.deepEqual(
      sets.map(s => [s.set_number, new Date(s.added_at).toISOString().slice(0, 10)]),
      [[PROMO, '2026-11-20']],
    );
    const rows = await db.all(
      `SELECT set_number, quantity, purchase_price::float AS price, condition, currency, day::text AS day
         FROM set_acquisitions WHERE user_id = $1 ORDER BY day`,
      [owner],
    );
    assert.deepEqual(rows, [
      { set_number: PROMO, quantity: 2, price: 39.9, condition: 'N', currency: 'CHF', day: '2026-12-01' },
      { set_number: PROMO, quantity: 2, price: null, condition: 'U', currency: 'CHF', day: '2026-12-02' },
    ]);
    assert.deepEqual(await db.all('SELECT set_number FROM wanted WHERE user_id = $1', [owner]), [
      { set_number: PROMO },
    ]);
    assert.deepEqual(await db.get('SELECT set_number FROM set_aliases WHERE alias = $1', [LEGO]), {
      set_number: PROMO,
    });
    const job = await db.get(`SELECT payload FROM jobs WHERE type = 'rework' AND user_id = $1`, [owner]);
    assert.equal(job?.payload?.set_number, PROMO);
  });

  await t.test('a second run changes nothing and asks no source', async () => {
    const calls = stub.calls.length;
    assert.deepEqual(await testServices().sets.repairSetNumbers(), { renumbered: 0, complete: true });
    assert.equal(stub.calls.length, calls);
  });

  await t.test('typing the old number captures the renumbered set', async () => {
    const r = await asAccount(owner, () =>
      testServices().sets.acquireSet({ requester: owner, setNumber: '5010881', quantity: 1, strict: true }),
    );
    assert.equal(r.action, 'exists');
    assert.equal(r.set_number, PROMO);
  });
});
