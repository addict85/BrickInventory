/**
 * Tables without user_id are shared by all accounts; SHARED lists them with kind and whether inputs
 * of an account may go in. Every account makes its inputs in its own name (asAccount) as the runtime
 * role, as in production; test data and the search for it run via the owner role.
 *
 * Counter-checks (measured on 04.11.2026, one change each, reverted afterwards):
 *   A  routes/api/wanted.ts: rememberNumber always writes rememberBlNumber →
 *      red: “input of an account lands in no shared table” (bl_mapping carries the marker)
 *   B  rememberMinifig() in src/catalog/catalogMaintenance.ts without the branch for `von` →
 *      red: the same check (minifigs_catalog)
 *   D  a table `probe_gemeinsam (x int)` via migration → red: “every table without user_id is in the list”
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData, asAccount, testSources } = require('./helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('./helpers/db');
const { importWorker } = require('./helpers/jobs');
const db = testData();
const { testServer } = require('./helpers/server');

// Without network: Rebrickable knows nothing (testSources), then only the input itself remains.
testSources(null, {
  lookupPart: async () => null,
  getMinifigInfo: async () => null,
  setDetails: async () => null,
});

const CATALOG = 'katalog'; // verified sources (Rebrickable, BrickLink, Brickset, ECB)
const OPERATIONS = 'betrieb'; // state of the server, no details about parts
const ACCOUNT = 'account_id'; // belongs to an account via another key

/** type, eingabe (false or why inputs may go in), schreiber (catalog only). */
const SHARED = {
  bl_mapping: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/blMapping.ts'] },
  catalog_cache: {
    type: CATALOG,
    eingabe: false,
    writer: ['src/catalog/repository/catalogCache.ts', 'src/catalog/repository/rebrickableCache.ts'],
  },
  set_catalog: {
    type: CATALOG,
    eingabe: false,
    writer: [
      'src/catalog/repository/imageState.ts',
      'src/catalog/repository/csvSwap.ts',
      'src/catalog/repository/setMaster.ts',
      'src/catalog/repository/partsEnrichment.ts',
    ],
  },
  part_catalog: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/catalogMaster.ts'] },
  part_color_catalog: {
    type: CATALOG,
    eingabe: false,
    writer: [
      'src/catalog/repository/csvCatalog.ts',
      'src/catalog/repository/catalogMaster.ts',
      'src/catalog/repository/partsEnrichment.ts',
    ],
  },
  minifigs_catalog: {
    type: CATALOG,
    eingabe: false,
    writer: ['src/catalog/repository/catalogMaster.ts', 'src/catalog/repository/partsEnrichment.ts'],
  },
  set_parts: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/catalogMaster.ts'] },
  set_minifigs: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/catalogMaster.ts'] },
  subsets_cache: {
    type: CATALOG,
    eingabe: false,
    writer: ['src/catalog/repository/catalogCache.ts', 'src/catalog/repository/rebrickableCache.ts'],
  },
  minifig_parts_cache: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/rebrickableCache.ts'] },
  shared_instructions: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/instructions.ts'] },
  rb_colors: {
    type: CATALOG,
    eingabe: false,
    writer: ['src/catalog/repository/blMapping.ts', 'src/catalog/repository/csvSwap.ts'],
  },
  rb_inventories: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/csvSwap.ts'] },
  rb_inventory_minifigs: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/csvSwap.ts'] },
  rb_inventory_parts: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/csvSwap.ts'] },
  rb_part_categories: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/csvSwap.ts'] },
  rb_parts: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/csvSwap.ts'] },
  rb_sets: {
    type: CATALOG,
    eingabe: false,
    writer: [
      'src/catalog/repository/imageState.ts',
      'src/catalog/repository/csvSwap.ts',
      'src/catalog/repository/setMaster.ts',
    ],
  },
  rb_themes: { type: CATALOG, eingabe: false, writer: ['src/catalog/repository/csvSwap.ts'] },
  price_cache: { type: CATALOG, eingabe: false, writer: ['src/finances/repository/priceCache.ts'] },
  price_history: {
    type: CATALOG,
    eingabe: false,
    writer: [
      'src/finances/repository/priceCache.ts',
      'src/finances/repository/priceRun.ts',
      'src/finances/repository/priceHistory.ts',
    ],
  },
  part_price_cache: { type: CATALOG, eingabe: false, writer: ['src/finances/repository/priceCache.ts'] },
  part_price_history: { type: CATALOG, eingabe: false, writer: ['src/finances/repository/priceCache.ts'] },
  minifig_price_cache: {
    type: CATALOG,
    eingabe: false,
    writer: ['src/finances/repository/marketPrices.ts', 'src/finances/repository/priceCache.ts'],
  },
  minifig_price_history: {
    type: CATALOG,
    eingabe: false,
    writer: ['src/finances/repository/marketPrices.ts', 'src/finances/repository/priceCache.ts'],
  },
  exchange_rates: { type: CATALOG, eingabe: false, writer: ['src/finances/repository/exchangeRates.ts'] },
  image_misses: { type: OPERATIONS, eingabe: false },
  image_wanted: { type: OPERATIONS, eingabe: false },
  parts_catalog_pending: {
    type: OPERATIONS,
    eingabe: 'Nummern, deren Teile-Zusammenfassung nachzuziehen ist; sie ändern keine Angabe',
  },
  api_cadence: { type: OPERATIONS, eingabe: false },
  job_pauses: { type: OPERATIONS, eingabe: false },
  job_exclusive_locks: { type: OPERATIONS, eingabe: false },
  job_types: { type: OPERATIONS, eingabe: false },
  run_state: { type: OPERATIONS, eingabe: false },
  schema_migrations: { type: OPERATIONS, eingabe: false },
  global_settings: { type: OPERATIONS, eingabe: 'nur Verwalter (requireAdmin)' },
  app_logs: { type: OPERATIONS, eingabe: 'Protokollzeilen nennen Eingaben, steuern aber nichts' },
  rate_limit_attempts: { type: OPERATIONS, eingabe: 'Schlüssel aus Benutzername und Adresse der Anmeldebremse' },
  users: { type: ACCOUNT, eingabe: 'Zeile des Kontos (id)' },
  user_sessions: { type: ACCOUNT, eingabe: 'Sitzung eines Kontos (sess.userId)' },
  account_links: { type: ACCOUNT, eingabe: 'Haushalt (main_user_id, sub_user_id)' },
  account_link_invites: { type: ACCOUNT, eingabe: 'Einladung des Hauptkontos (main_user_id)' },
  household_former_links: { type: ACCOUNT, eingabe: 'frühere Haushalte (main_user_id, sub_user_id)' },
  api_calls: { type: ACCOUNT, eingabe: 'Zähler je Konto (account_id)' },
  voucher_balance_throttle: { type: ACCOUNT, eingabe: 'je Gutschein (id = vouchers.id)' },
  admin_log: { type: ACCOUNT, eingabe: 'Handlungen der Verwalter (admin_id)' },
  admin_takeovers: { type: ACCOUNT, eingabe: 'angekündigte Änderung an einem Verwalterkonto (target_id)' },
};

const MARK = 'zzmarke7q';

test('shared tables', { concurrency: 1, timeout: 120_000 }, async t => {
  try {
    await db.get('SELECT 1');
  } catch (e) {
    noDb(t, e);
    return;
  }
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  {
    const c = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(c);
    } finally {
      c.release();
    }
  }
  // Only after the migrations: a worker polling meanwhile locked the tables 0127 renames (deadlock).
  importWorker(t, _req);
  t.after(() => db.pool.end().catch(() => {}));

  await t.test('every table without user_id is in the list', async () => {
    const without = (
      await db.all(`
      SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
       WHERE c.relkind IN ('r', 'p') AND NOT EXISTS (
         SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'user_id' AND NOT a.attisdropped)`)
    ).map(z => z.t);
    assert.ok(without.length > 30, `only ${without.length} tables found — does the query still work?`);
    assert.deepEqual(without.sort(), Object.keys(SHARED).sort());
  });

  await t.test('input of an account lands in no shared table', async () => {
    const fresh = async name =>
      (await db.get(`INSERT INTO users (username,password_hash) VALUES ($1,'x') RETURNING id`, [name])).id;
    const A = await fresh('anna'),
      B = await fresh('bruno');
    await db.run(`INSERT INTO part_catalog (part_number, part_name) VALUES ('3003','Brick 2 x 2')`);
    await db.run(
      `INSERT INTO minifigs_catalog (fig_number, fig_name, image_url) VALUES ('fig-000001','Han','https://cdn.rebrickable.com/f.jpg')`,
    );
    await db.run(`INSERT INTO rb_colors (id, name, bl_color_id) VALUES (4,'Red',5)`);

    const { addManualPart } = _req('src/parts/manualParts.js');
    const { addManualMinifig, updateManualMinifig, importMinifigsCsv } = _req('src/minifigs/manualMinifigs.js');
    const image = `https://cdn.rebrickable.com/${MARK}.png`;
    await asAccount(A, async () => {
      await addManualPart(A, {
        part_number: '3005',
        color_id: 4,
        part_name: `${MARK} Teil`,
        color_name: MARK,
        category_name: MARK,
        image_url: image,
        quantity: 1,
        unit_price: 1,
      });
      await addManualMinifig(A, {
        fig_number: 'fig-000002',
        fig_name: `${MARK} Figur`,
        image_url: image,
        bl_fig_number: `${MARK}1`,
        quantity: 1,
        unit_price: 1,
      });
    });
    await asAccount(B, async () => {
      await addManualMinifig(B, { fig_number: 'fig-000001', quantity: 1, unit_price: 1 });
      await updateManualMinifig(B, 'fig-000001', { bl_fig_number: `${MARK}2` });
      await importMinifigsCsv(B, `fig_number,fig_name,bl_fig_number,quantity\nfig-000003,${MARK} csv,${MARK}3,1\n`);
    });

    const srv = testServer(_req, { session: { userId: A }, t });
    const fd = new FormData();
    fd.append(
      'file',
      new Blob(
        [
          `<?xml version="1.0"?><INVENTORY>
      <ITEM><ITEMTYPE>M</ITEMTYPE><ITEMID>${MARK}4</ITEMID><MINQTY>1</MINQTY></ITEM>
      <ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>${MARK}5</ITEMID><COLOR>5</COLOR><MINQTY>1</MINQTY></ITEM></INVENTORY>`,
        ],
        { type: 'text/xml' },
      ),
      'w.xml',
    );
    fd.append(
      'corrections',
      JSON.stringify([
        { index: 0, blId: `${MARK}4`, kind: 'fig', rbId: 'fig-000001' },
        { index: 1, blId: `${MARK}5`, kind: 'part', rbId: '3003', rbColor: 4 },
      ]),
    );
    const r = await fetch(`${srv.base}/api/v2/wanted-list/import/xml?write=1`, { method: 'POST', body: fd });
    const report = await r.json();
    assert.equal(report.corrections?.applied, 2, JSON.stringify(report));

    const befallen = [];
    for (const [name, e] of Object.entries(SHARED)) {
      if (e.eingabe !== false) continue;
      const n = (await db.get(`SELECT count(*)::int AS n FROM ${name} x WHERE x::text LIKE $1`, [`%${MARK}%`])).n;
      if (n) befallen.push(`${name} (${n})`);
    }
    assert.deepEqual(befallen, []);
    // Counterpart: the inputs stand with the accounts, otherwise the search above would check nothing.
    const own = await db.get(`SELECT
      (SELECT count(*) FROM bl_mapping_custom e WHERE e::text LIKE '%${MARK}%')::int AS bl,
      (SELECT count(*) FROM minifig_custom e WHERE e::text LIKE '%${MARK}%')::int AS fig,
      (SELECT count(*) FROM part_custom e WHERE e::text LIKE '%${MARK}%')::int AS teil`);
    assert.deepEqual(own, { bl: 5, fig: 2, teil: 1 });
  });
});
