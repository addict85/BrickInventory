/**
 * Adding a set: check and create in one step, without network in the
 * request; catalog, image and market price are fetched by the job „nacharbeit/ergaenzen“.
 *
 * Counter-checks (measured 09.11.2026, each on its own):
 *   A  the call repo.lockSetForAdd() removed in acquireSet() → red:
 *      “added concurrently, created exactly once” (8 instead of 1 'added')
 *   B  in acquireSet() `await setAngaben(sn)` inserted before creating → red:
 *      “the request asks no network …” (network calls 1 instead of 0)
 *   C  enqueue() left out in acquireSet() → red: “… and enqueues the job”
 *   D  in enrichSet() the loop over the acquisitions without a price removed →
 *      red: “the job completes catalog and purchase price” (price null)
 *   E  (10.11.) in rememberCatalogPlaceholder() (src/catalog/repository/setMaster.ts) the
 *      INSERT INTO rb_sets removed → red:
 *      all three parts (set_catalog_rb_sets_fkey; the route answers 409 instead of 200)
 *   F  (10.11.) in rememberSetCatalog() `WHERE rb_sets.herkunft = 'api'` to 'csv' →
 *      red: “the job completes …” (name „Set …“ instead of „Testset“)
 *
 * Rebrickable, BrickLink, Brickset and the image fetch are set up at the wiring
 * (testSources, testImageWorker) and count every network call. The code asks in the account
 * (asAccount, route via testServer) as the runtime role; test data via the owner role.
 *   B' (13.11.) B repeated via the set-up sources → red: “the request asks
 *      no network …” (name „Testset“ already in the request) and “the job …”
 *   G  (13.11.) in setAngaben() (rebrickableCatalog.ts) again the imported fetchSet
 *      instead of quellen(k) → red: “the job completes …” (no network call counted)
 *   H  (29.11.) in rememberCatalogPlaceholder() the set_catalog row again without
 *      image_url → red: “the new set has its image address before the job runs”
 *   I  (29.11.) the CDN address used even where rb_sets has set_img_url → red: same
 *      test (CDN address instead of the CSV one)
 *   J  (02.12.) in enrichSet() the price fill moved back behind the catalog step
 *      (after `if (catalogFailure) throw`) → red: “the purchase price does not wait
 *      for the catalog” (price null)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testSources, testImageWorker, asAccount } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');

test('add a set without network and without a race', { concurrency: 1 }, async t => {
  const db = await dataOrSkip(t, _req);
  if (!db) return;
  // Every source in the network set up and counted.
  /** @type {string[]} */
  const net = [];
  testSources(t, {
    fetchSet: async (/** @type {string} */ sn) => {
      net.push(`rebrickable ${sn}`);
      if (sn === OFFLINE) throw Object.assign(new Error('offline'), { code: 'ECONNREFUSED' });
      return {
        set_num: sn,
        name: 'Testset',
        year: 2020,
        theme_id: 990001,
        num_parts: 10,
        set_img_url: /** @type {null} */ (null),
      };
    },
    getThemeName: async () => 'Test',
    setDetails: async () => /** @type {null} */ (null),
    bricklinkRequest: async (/** @type {string} */ _m, /** @type {string} */ path) => {
      net.push(`preis ${path.split('/')[3]}`);
      return { avg_price: '42', qty_avg_price: '42', currency_code: 'EUR' };
    },
  });
  testImageWorker(t, {
    loadSetImage: async (/** @type {unknown} */ _u, /** @type {string} */ sn) => {
      net.push(`bild ${sn}`);
      return /** @type {null} */ (null);
    },
  });
  const sets = require('../helpers/sources').areaPage('sets');
  const P = process.pid % 100000;
  const MAIN = `erf-haupt-${P}`,
    KIND = `erf-kind-${P}`;
  const SN = `${70000 + (P % 9000)}-1`,
    SN2 = `${80000 + (P % 9000)}-1`,
    OFFLINE = `${50000 + (P % 9000)}-1`;
  const route = async () => {
    for (const sn of [SN, SN2, OFFLINE]) {
      await db.run('DELETE FROM set_acquisitions WHERE set_number = $1', [sn]);
      await db.run('DELETE FROM sets WHERE set_number = $1', [sn]);
      await db.run('DELETE FROM rb_sets WHERE set_num = $1', [sn]);
      await db.run("DELETE FROM jobs WHERE type = 'rework' AND payload->>'set_number' = $1", [sn]);
    }
    await db.run('DELETE FROM users WHERE username = ANY($1)', [[MAIN, KIND]]);
  };
  await route();
  // Without BrickLink access the price run did not ask at all; the fetch itself is set up.
  await _req('src/settings/settings.js').setGlobalSetting('bricklink_consumer_key', 'test');
  await db.run("INSERT INTO rb_themes (id, name) VALUES (990001, 'Test') ON CONFLICT (id) DO NOTHING");
  /** @param {string} n */
  const fresh = async n =>
    (await db.get("INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id", [n])).id;
  const main = await fresh(MAIN),
    kind = await fresh(KIND);
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [main, kind]);
  t.after(async () => {
    await route().catch(() => {});
    await db.run("DELETE FROM global_settings WHERE key = 'bricklink_consumer_key'").catch(() => {});
    await db.pool.end().catch(() => {});
  });

  await t.test('added concurrently, created exactly once', async () => {
    // The main account sees both accounts; it creates partly for itself, partly for the child.
    const forWhom = [main, kind, main, kind, main, kind, main, kind];
    const r = await Promise.all(
      forWhom.map(b =>
        asAccount(main, () =>
          sets.acquireSet({ requester: main, requestedOwner: b, setNumber: SN, purchasePrice: null }),
        ),
      ),
    );
    assert.equal(r.filter(x => x.action === 'added').length, 1, JSON.stringify(r.map(x => x.action)));
    const lines = await db.all('SELECT user_id FROM sets WHERE set_number = $1', [SN]);
    assert.equal(lines.length, 1, 'The set is in the household several times');
    const erf = await db.all('SELECT quantity, purchase_price FROM set_acquisitions WHERE set_number = $1', [SN]);
    assert.deepEqual(
      erf.map(row => [row.quantity, row.purchase_price]),
      [[1, null]],
      'exactly one acquisition, still without a price',
    );
  });

  await t.test('the request asks no network and enqueues the job', async () => {
    net.length = 0;
    const { base } = testServer(_req, { session: { userId: main }, t });
    const r = await fetch(`${base}/api/v2/sets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ set_number: SN2, condition: 'U' }),
    });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.deepEqual(
      {
        action: j.action,
        set_number: j.set_number,
        name: j.name,
        catalog_pending: j.catalog_pending,
        supplement: j.supplement,
      },
      { action: 'added', set_number: SN2, name: `Set ${SN2}`, catalog_pending: true, supplement: 'pending' },
    );
    assert.deepEqual(net, [], 'network calls in the request');
    // rb_sets does not know the set: the capture creates it as 'api', including the set_catalog row.
    assert.deepEqual(
      await db.get(
        `SELECT r.name, r.source, (c.set_number IS NOT NULL) AS katalog
                      FROM rb_sets r LEFT JOIN set_catalog c ON c.set_number = r.set_num WHERE r.set_num = $1`,
        [SN2],
      ),
      { name: `Set ${SN2}`, source: 'api', katalog: true },
    );
    const a = await db.get(
      "SELECT payload, dedupe_key FROM jobs WHERE type = 'rework' AND payload->>'set_number' = $1",
      [SN2],
    );
    assert.ok(a, 'no job queued');
    assert.equal(a.payload.kind, 'ergaenzen');
    assert.equal(a.dedupe_key, `rework:${main}:${SN2}`);
  });

  await t.test('the new set has its image address before the job runs', async () => {
    const { base } = testServer(_req, { session: { userId: main }, t });
    const list = await (await fetch(`${base}/api/v2/sets`)).json();
    const row = list.sets.find((/** @type {{ set_number: unknown }} */ s) => s.set_number === SN2);
    assert.ok(row, JSON.stringify(list.sets.map((/** @type {{ set_number: unknown }} */ s) => s.set_number)));
    assert.equal(row.image_url, `https://cdn.rebrickable.com/media/sets/${SN2}.jpg`);
    // A set the CSV catalog knows keeps its own image address.
    const SN3 = `${60000 + (P % 9000)}-1`;
    const own = `https://cdn.rebrickable.com/media/sets/csv-${SN3}.jpg`;
    await db.run("INSERT INTO rb_sets (set_num, name, set_img_url, source) VALUES ($1, 'CSV-Set', $2, 'csv')", [
      SN3,
      own,
    ]);
    t.after(async () => {
      await db.run('DELETE FROM set_acquisitions WHERE set_number = $1', [SN3]).catch(() => {});
      await db.run('DELETE FROM sets WHERE set_number = $1', [SN3]).catch(() => {});
      await db.run('DELETE FROM set_catalog WHERE set_number = $1', [SN3]).catch(() => {});
      await db.run('DELETE FROM rb_sets WHERE set_num = $1', [SN3]).catch(() => {});
    });
    const r = await fetch(`${base}/api/v2/sets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ set_number: SN3, condition: 'U' }),
    });
    assert.equal(r.status, 200);
    const after = await (await fetch(`${base}/api/v2/sets`)).json();
    assert.equal(after.sets.find((/** @type {{ set_number: unknown }} */ s) => s.set_number === SN3)?.image_url, own);
  });

  await t.test('the job completes catalog and purchase price', async () => {
    net.length = 0;
    await asAccount(main, () => sets.enrichSet(SN2, main));
    const kat = await db.get(
      `SELECT r.name, r.year, t.name AS theme, r.source FROM rb_sets r
                                LEFT JOIN rb_themes t ON t.id = r.theme_id WHERE r.set_num = $1`,
      [SN2],
    );
    assert.deepEqual(kat, { name: 'Testset', year: 2020, theme: 'Test', source: 'api' });
    // The collection reads name, year and theme via rb_sets.
    const list = await _req('src/sets/repository/sets.js').setList(db, [main], { page: null, themes: false });
    const row = list.sets.find((/** @type {{ set_number: string; }} */ x) => x.set_number === SN2);
    assert.deepEqual(
      { name: row.name, year: row.year, theme: row.theme },
      { name: 'Testset', year: 2020, theme: 'Test' },
    );
    const erf = await db.get(
      'SELECT purchase_price, price_estimated, condition FROM set_acquisitions WHERE user_id = $1 AND set_number = $2',
      [main, SN2],
    );
    assert.deepEqual(
      { price: Number(erf.purchase_price), estimated: erf.price_estimated, condition: erf.condition },
      { price: 42, estimated: true, condition: 'U' },
    );
    assert.ok(net.includes(`rebrickable ${SN2}`) && net.includes(`preis ${SN2}`), JSON.stringify(net));
    // A second run does not ask the catalog again: stream and job do not interfere.
    net.length = 0;
    await asAccount(main, () => sets.enrichSet(SN2, main));
    assert.equal(net.filter(x => x.startsWith('preis')).length, 0, 'the price was fetched twice');
  });

  await t.test('the purchase price does not wait for the catalog', async () => {
    await asAccount(main, () => sets.acquireSet({ requester: main, setNumber: OFFLINE, purchasePrice: null }));
    await assert.rejects(asAccount(main, () => sets.enrichSet(OFFLINE, main)));
    const erf = await db.get(
      'SELECT purchase_price, price_estimated FROM set_acquisitions WHERE user_id = $1 AND set_number = $2',
      [main, OFFLINE],
    );
    assert.deepEqual(
      { price: Number(erf.purchase_price), estimated: erf.price_estimated },
      { price: 42, estimated: true },
    );
  });
});
