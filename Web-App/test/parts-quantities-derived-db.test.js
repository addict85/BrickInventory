/**
 * Since db/base.sql the state BEFORE this migration no longer exists: the
 * cases on bolt, addendum and intermediate state are dropped. What is checked is
 * the final state and the read paths.
 *
 *      Counter-check: missing catalog row (filled in), drift (stopped),
 *      duplicates (merged) — and each time the run WITHOUT the step that
 *      prevents it, so that it is proven that it prevents it.
 *   3. Nobody WRITES the two columns any more.
 *   4. The read paths still deliver the piece count — from the catalog for a
 *      set part, from the acquisitions for a manual position. With
 *      counter-checks: if the source changes, the response follows.
 *   5. Every read place is EXECUTED. That is no accessory: subsetFrom()
 *      reads the alias `tm_e` that only teilmengeJoin() attaches. If the
 *      JOIN is missing, that is not a silent error but „missing FROM-clause entry
 *      for table tm_e" — MEASURED in computeMinifigStats(), where exactly that had
 *      happened. A pattern over the source text did NOT find this case
 *      (two of its three hits were false reports: a fragment is inserted into
 *      a query that carries the JOIN). Executing finds it.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL. Without DB: skip, unless
 * REQUIRE_DB=1.
 */
require('./helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('./helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('./helpers/db');
const { catalogSet } = require('./helpers/inventory');
const db = testData();

// The same reasoning as in test/set-quantity-from-entries-db.test.js: this
// file builds the database from zero several times. Whoever runs afterwards must
// find it COMPLETE — schema AND migrations. Without that the next
// file inherits half a database, and its failure looks like its own.
test.after(async () => {
  try {
    await db.run('DROP SCHEMA public CASCADE');
    await db.run('CREATE SCHEMA public');
    await db.initSchema();
    const c = await db.pool.connect();
    try {
      await _req('db/migrate.js').runMigrations(c);
    } finally {
      c.release();
    }
  } catch (e) {
    console.error('[teilemengen-abgeleitet] Aufraeumen fehlgeschlagen:', e.message);
  }
  await db.pool.end().catch(() => {});
});

const columnsOf = async table =>
  (await db.all(`SELECT column_name FROM information_schema.columns WHERE table_name=$1`, [table]))
    .map(r => r.column_name)
    .sort();

const indexes = async () =>
  (await db.all(`SELECT indexname AS "indexName" FROM pg_indexes WHERE schemaname='public'`)).map(r => r.indexName);

const dbFound = async t => {
  try {
    await db.run('SELECT 1');
    return true;
  } catch (e) {
    noDb(t, e);
    return false;
  }
};

/** Fresh database, schema, all migrations. */
async function fullChain() {
  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();
  const c = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(c);
  } finally {
    c.release();
  }
}

test('after the whole chain parts and minifigs carry no quantity any more', { concurrency: 1 }, async t => {
  if (!(await dbFound(t))) return;

  await db.run('DROP SCHEMA public CASCADE');
  await db.run('CREATE SCHEMA public');
  await db.initSchema();

  // The state before the migrations no longer exists: an empty
  // database gets db/base.sql. What is checked is the final state.
  const client = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(client);
  } finally {
    client.release();
  }

  for (const tab of ['parts', 'minifigs']) {
    assert.ok(
      !(await columnsOf(tab)).includes('quantity'),
      `${tab}.quantity is still there after all migrations — migration 0038 did ` +
        `not delete it, or something creates the column again afterwards.`,
    );
  }

  // What a stock row still is: THIS account has THIS part, from THAT
  // set, at THAT place, in THAT condition.
  const parts = await columnsOf('parts');
  for (const sp of ['id', 'user_id', 'part_number', 'color_id', 'set_number', 'source', 'storage_id']) {
    assert.ok(parts.includes(sp), `parts.${sp} is missing — the column belongs to the stock`);
  }

  // Not disappeared but moved — and to TWO places, depending
  // on what the number means.
  for (const [tab, sp] of [
    ['set_parts_catalog', 'quantity'],
    ['set_minifigs_catalog', 'quantity'],
    ['part_acquisitions', 'quantity'],
    ['minifig_acquisitions', 'quantity'],
  ]) {
    assert.ok(
      (await columnsOf(tab)).includes(sp),
      `${tab}.${sp} is missing — then the piece count exists nowhere any more`,
    );
  }

  // The four indexes from steps 5 and 6. The two unique ones are not
  // cosmetics: without them the `ON CONFLICT DO NOTHING` of the imports was
  // INEFFECTIVE (there was no conflict it could hit), and
  // every repeated import of the same set created new rows. From 0038 on …
  const ix = await indexes();
  for (const name of [
    'idx_parts_unique',
    'idx_minifigs_unique',
    'idx_part_acq_acquisition_day',
    'idx_minifig_acq_acquisition_day',
  ]) {
    assert.ok(ix.includes(name), `${name} is missing (migration 0038, step 5/6)`);
  }

  // And they really are UNIQUE — an index with the same name but
  // without UNIQUE could not be told apart here otherwise.
  for (const name of ['idx_parts_unique', 'idx_minifigs_unique']) {
    const r = await db.get(
      `SELECT indisunique FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE c.relname = $1`,
      [name],
    );
    assert.equal(r?.indisunique, true, `${name} is not unique`);
  }
});

test('nobody writes the piece count of a part or a figure any more', () => {
  // Only the SOURCE TEXT, and only the WRITE side. The read side is not checked by
  // this test but by the database: after migration 0038 the columns
  // do not exist, every remaining read place is a hard error — and
  // exactly for that reason the read paths in the next case run against a migrated
  // database instead of against a pattern here.
  const files = [];
  const run = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        run(p);
        continue;
      }
      if (/\.(ts|js)$/.test(e.name)) files.push(p);
    }
  };
  for (const part of ['routes', 'src', 'jobs', 'db', 'clients', 'scripts']) {
    const v = path.join(ROOT, part);
    if (fs.existsSync(v)) run(v);
  }
  files.push(path.join(ROOT, 'server.ts'));
  assert.ok(files.length > 100, `Only ${files.length} source files found — the path is wrong`);

  // Lines without comments: an explanatory text that QUOTES a statement is
  // not a write access. Exactly this trap has already made a rule in this tree
  // report its own reasoning text — and the comments in
  // src/sets/setMove.ts and db/migrations/0038 quote the removed
  // statements literally.
  const codeRows = txt =>
    txt.split('\n').filter(z => {
      const t = z.trim();
      return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('--'));
    });

  // Only parts and minifigs. The catalog and acquisition tables of course keep
  // writing their quantity — they are the truth, not the copy.
  /** @type {[string, RegExp][]} */
  const pattern = [
    ['setzt parts', /UPDATE\s+parts\s+SET\s+[^;`']*\bquantity\s*=/i],
    ['setzt minifigs', /UPDATE\s+minifigs\s+SET\s+[^;`']*\bquantity\s*=/i],
    ['parts bei Konflikt', /INSERT\s+INTO\s+parts\b[^;]*DO\s+UPDATE\s+SET\s+[^;]*\bquantity\s*=/i],
    ['figs bei Konflikt', /INSERT\s+INTO\s+minifigs\b[^;]*DO\s+UPDATE\s+SET\s+[^;]*\bquantity\s*=/i],
    // And the columns must not be created again — an
    // `ADD COLUMN quantity` would bring the copy back without violating a single
    // one of the rules above.
    ['legt parts an', /ALTER\s+TABLE\s+parts\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?quantity/i],
    ['legt minifigs an', /ALTER\s+TABLE\s+minifigs\s+ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?quantity/i],
  ];

  const placeList = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const txt = fs.readFileSync(file, 'utf8');
    for (const z of codeRows(txt)) {
      for (const [was, m] of pattern) {
        if (m.test(z)) placeList.push(`${rel} (${was}): ${z.trim().slice(0, 90)}`);
      }
    }
  }
  assert.deepEqual(
    placeList,
    [],
    'These places write the piece count of a part or a figure:\n  ' +
      placeList.join('\n  ') +
      '\nSince migration 0038 it lives in the set catalogue (for source=set) or in the ' +
      'acquisitions (for source=manual). A copy next to it drifts apart — ' +
      'exactly that had been measured for sets.quantity: 10 with three acquisitions summing to 7.',
  );

  // Selbstbeweis
  const probeList = [
    ['UPDATE parts SET quantity = $1 WHERE user_id=$2', 'setzt parts'],
    ['UPDATE minifigs SET quantity = $2 WHERE user_id=$1', 'setzt minifigs'],
    [
      `INSERT INTO parts (user_id,part_number,quantity) VALUES ($1,$2,$3)
        ON CONFLICT (user_id,part_number) DO UPDATE SET quantity = EXCLUDED.quantity`,
      'parts bei Konflikt',
    ],
    [
      `INSERT INTO minifigs (user_id,fig_number,quantity) VALUES ($1,$2,$3)
        ON CONFLICT (user_id,fig_number) DO UPDATE SET quantity = EXCLUDED.quantity`,
      'figs bei Konflikt',
    ],
    ['ALTER TABLE parts ADD COLUMN IF NOT EXISTS quantity INTEGER DEFAULT 1', 'legt parts an'],
    ['ALTER TABLE minifigs ADD COLUMN quantity INTEGER DEFAULT 1', 'legt minifigs an'],
  ];
  for (const [row, name] of probeList) {
    const m = pattern.find(([was]) => was === name)[1];
    assert.ok(m.test(row), `The pattern „${name}" no longer fires on its own probe: ${row.slice(0, 60)}`);
  }
  // And the opposite direction: what is allowed must NOT trigger. Without this
  // half a pattern that fits every line would be green too.
  for (const row of [
    'UPDATE part_acquisitions SET quantity = quantity - $1 WHERE id=$2',
    'UPDATE minifig_acquisitions SET quantity = $1 WHERE id=$2',
    `INSERT INTO set_parts (set_number,part_number,color_id,quantity) VALUES ($1,$2,$3,$4)
       ON CONFLICT (set_number,part_number,color_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
    'UPDATE sets SET storage_id = $1 WHERE id=$2',
  ]) {
    for (const [was, m] of pattern) {
      assert.ok(!m.test(row), `The pattern „${was}" reports an allowed line: ${row.trim().slice(0, 70)}`);
    }
  }
});

test('the read paths deliver the piece count from catalog and acquisitions', { concurrency: 1 }, async t => {
  if (!(await dbFound(t))) return;

  await fullChain();

  const main = (await db.get(`INSERT INTO users (username,password_hash) VALUES ('tmleser','x') RETURNING id`)).id;
  const kind = (await db.get(`INSERT INTO users (username,password_hash) VALUES ('tmleser_kind','x') RETURNING id`)).id;
  await db.run(`INSERT INTO account_links (main_user_id,sub_user_id) VALUES ($1,$2)`, [main, kind]);
  const SN = '75192-1';

  // The situation
  await catalogSet(db, SN, { name: 'Millennium Falcon', year: 2017, pieces: 7541 });
  await db.run(`INSERT INTO sets (user_id,set_number) VALUES ($1,$2),($3,$2)`, [main, SN, kind]);
  // Different days: idx_set_acq_tag_zustand (migration 0008) allows per account, set
  // and DAY only one acquisition.
  await db.run(
    `INSERT INTO set_acquisitions (user_id,set_number,quantity,purchase_price,condition,created_at)
                VALUES ($1,$2,2,100,'N', NOW() - INTERVAL '3 days'),
                       ($3,$2,1, 90,'N', NOW() - INTERVAL '2 days')`,
    [main, SN, kind],
  );

  await db.run(`INSERT INTO part_catalog (part_number,part_name) VALUES
                  ('3001','Brick 2x4'), ('3070b','Tile 1x1')
                ON CONFLICT (part_number) DO NOTHING`);
  await db.run(`INSERT INTO part_color_catalog (part_number,color_id,color_name) VALUES
                  ('3001',4,'Rot'), ('3070b',0,'Schwarz')
                ON CONFLICT (part_number,color_id) DO NOTHING`);
  await db.run(`INSERT INTO minifigs_catalog (fig_number,fig_name) VALUES
                  ('sw0001','Han Solo'), ('fig-m','Eigenbau')
                ON CONFLICT (fig_number) DO NOTHING`);

  // Set part: the piece count stands ONCE in the catalog of the set — shared by
  // all accounts that hold the set.
  await db.run(
    `INSERT INTO set_parts (set_number,part_number,color_id,quantity)
                VALUES ($1,'3001',4,6)`,
    [SN],
  );
  await db.run(
    `INSERT INTO parts (user_id,set_number,part_number,color_id,source)
                VALUES ($1,$2,'3001',4,'set'), ($3,$2,'3001',4,'set')`,
    [main, SN, kind],
  );
  await db.run(
    `INSERT INTO set_minifigs (set_number,fig_number,quantity)
                VALUES ($1,'sw0001',1)`,
    [SN],
  );
  await db.run(
    `INSERT INTO minifigs (user_id,set_number,fig_number,source)
                VALUES ($1,$2,'sw0001','set'), ($3,$2,'sw0001','set')`,
    [main, SN, kind],
  );

  // Manual position: the piece count is the sum of its acquisitions.
  await db.run(
    `INSERT INTO parts (user_id,part_number,color_id,source)
                VALUES ($1,'3070b',0,'manual')`,
    [main],
  );
  await db.run(
    `INSERT INTO part_acquisitions (user_id,part_number,color_id,quantity,unit_price,condition,created_at)
                VALUES ($1,'3070b',0,2,0.50,'N', NOW() - INTERVAL '2 days'),
                       ($1,'3070b',0,3,0.60,'N', NOW() - INTERVAL '1 day')`,
    [main],
  );
  await db.run(
    `INSERT INTO minifigs (user_id,fig_number,source)
                VALUES ($1,'fig-m','manual')`,
    [main],
  );
  await db.run(
    `INSERT INTO minifig_acquisitions (user_id,fig_number,quantity,unit_price,condition)
                VALUES ($1,'fig-m',2,9.00,'N')`,
    [main],
  );

  const P = _req('src/parts/queries.js');
  const M = _req('src/minifigs/queries.js');
  const S = _req('src/inventory/metrics.js');
  const SH = _req('src/inventory/shared.js');

  // ── Metrics, one account ────────────────────────────────────────────────
  //
  // 6 in the set × 2 copies = 12, plus 5 manual = 17. The manual position
  // must NOT be multiplied by the set quantity — it belongs to no
  // set. If 22 stood here, exactly that would have happened.
  const st1 = await S.getStats([main]);
  assert.equal(
    Number(st1.total_parts),
    17,
    `One account: 6 in the set × 2 copies + 5 manual = 17, got ${st1.total_parts}`,
  );
  assert.equal(
    Number(st1.total_minifigs),
    4,
    `One account: 1 in the set × 2 copies + 2 manual = 4, got ${st1.total_minifigs}`,
  );

  // ── Metrics, household ─────────────────────────────────────────────────
  //
  // Plus the one copy of the child: 6 × 1 = 6, so 23. The catalog number is
  // THE SAME for both accounts — that is the point of the move: before, every
  // account carried its own copy, and two copies of the same number
  // can drift apart.
  const st2 = await S.getStats([main, kind]);
  assert.equal(Number(st2.total_parts), 23, `household: 12 + 5 + 6 = 23, got ${st2.total_parts}`);
  assert.equal(Number(st2.total_minifigs), 5, `household: 2 + 2 + 1 = 5, got ${st2.total_minifigs}`);

  // ── The lists ───────────────────────────────────────────────────────────
  const list = await P.partsQuery([main], { page_size: 60 });
  const rowOf = (l, nr) => (l.parts || []).find(x => x.part_number === nr);
  assert.equal(
    Number(rowOf(list, '3001').total_quantity),
    12,
    'The parts list does not multiply the catalogue number by the set quantity',
  );
  assert.equal(
    Number(rowOf(list, '3070b').total_quantity),
    5,
    'The parts list does not read the manual item from the acquisitions',
  );
  // The driver delivers BIGINT as a STRING. Without the ::int cast the
  // JSON type depends on which branch answered — exactly this error
  // already surfaced once in src/parts/queries.ts.
  assert.equal(typeof rowOf(list, '3001').total_quantity, 'number', 'total_quantity must be a number, not a string');

  const figList = await M.readMinifigs([main], { page_size: 60 });
  const figOf = (l, nr) => (l.figs || []).find(x => x.fig_number === nr);
  assert.equal(
    Number(figOf(figList, 'sw0001').total_quantity),
    2,
    'The figure list does not multiply by the set quantity',
  );
  assert.equal(
    Number(figOf(figList, 'fig-m').total_quantity),
    2,
    'The figure list does not read the manual figure from the acquisitions',
  );

  assert.equal(Number((await M.computeMinifigStats([main])).total_quantity), 4, 'The figure metric does not count it');
  // partStatsQuery DELIBERATELY counts only set parts — manually captured ones have
  // their own area in the UI (the filter stands in
  // src/parts/summary.ts and in the fallback below it). So 12, not 17. This
  // number is no side finding here: if 17 stood here, the metric would count the …
  assert.equal(
    Number((await P.partStatsQuery([main])).total_parts),
    12,
    'The parts metric counts only set parts: 6 × 2 copies = 12',
  );

  // ── The lists of the MANUAL positions ─────────────────────────────────
  const man = await P.manualPartsList([main], main, { page_size: 60 });
  const manRow = man.find(x => x.part_number === '3070b');
  assert.ok(manRow, 'The manual item is missing in the list');
  assert.equal(Number(manRow.quantity), 5, `Manual parts list: 2 + 3 = 5, got ${manRow.quantity}`);
  const manFig = (await M.readManualMinifigs([main], main, { page_size: 60 })).find(x => x.fig_number === 'fig-m');
  assert.ok(manFig, 'The manual figure is missing in the list');
  assert.equal(Number(manFig.quantity), 2, `Manual figure list: 2, got ${manFig.quantity}`);

  // ── „Can I build this?" ───────────────────────────────────────────────
  //
  // ownedQuantitiesQuery separates TOTAL from LOOSE: a part that sits in a set
  // is present but not at hand. Exactly this separation needs
  // the case distinction at two places in ONE query.
  const ownership = await P.ownedQuantitiesQuery(
    [main],
    [
      { part_number: '3001', color_id: 4 },
      { part_number: '3070b', color_id: 0 },
    ],
  );
  assert.equal(ownership['3001|4']?.total, 12, 'Set-Teil: 6 × 2 Exemplare');
  assert.equal(ownership['3001|4']?.loose, 0, 'A part in a set is not loose');
  assert.equal(ownership['3070b|0']?.total, 5, 'manual item: 2 + 3');
  assert.equal(ownership['3070b|0']?.loose, 5, 'A manual item is loose');

  // ── The dialog „which sets is it in?" ────────────────────────────
  //
  // Here the shared catalog number shows most clearly: two accounts,
  // one set, ONE number — namely the one PER COPY, without multiplication, because
  // the dialog shows the set, not the stock.
  const mgr = await SH.usingSets([main, kind], 'parts', { part_number: '3001', color_id: 4 });
  assert.equal(mgr.sets.length, 2, `Both accounts hold the set, expected two rows, got ${mgr.sets.length}`);
  for (const s of mgr.sets) {
    assert.equal(Number(s.quantity), 6, `Each row must carry the catalogue number 6, got ${s.quantity}`);
  }

  // ── Colors and summary ──────────────────────────────────────────
  const colors = await P.partColorsQuery([main]);
  assert.ok(
    Array.isArray(colors) && colors.length > 0,
    'The colour list is empty — it counts with subsetFrom() and should have two colours',
  );

  // rebuildNow() and not rebuild(): the list calls above have already triggered
  // a BACKGROUND build via summaryFresh(), and that one holds
  // the lock pg_try_advisory_xact_lock. rebuild() called directly sees the
  // lock, returns silently („somebody else is building right now") and builds …
  const { rebuildNow } = _req('src/parts/summary.js');
  await rebuildNow(main);
  const summary = await db.get(`SELECT total_quantity FROM parts_summary WHERE user_id=$1 AND part_number='3001'`, [
    main,
  ]);
  assert.ok(summary, 'The summary did not pick up the set part');
  assert.equal(
    Number(summary.total_quantity),
    12,
    `The precomputed number is 6 × 2 = 12, got ${summary.total_quantity}`,
  );

  // valuation and CSV
  const B = _req('src/finances/calculation/pieceValuation.js');
  const valP = await B.valueParts(main, [main]);
  const valRow = (valP.parts || []).find(x => x.part_number === '3070b');
  assert.ok(valRow, `The parts valuation does not know the manual item: ${JSON.stringify(valP).slice(0, 200)}`);
  assert.equal(Number(valRow.quantity), 5, `The valuation reads 2 + 3 = 5, got ${valRow.quantity}`);
  assert.ok(
    !(valP.parts || []).some(x => x.part_number === '3001'),
    'The set part is in the parts valuation — then it is valued twice, ' + 'once here and once via its set',
  );
  const valM = await B.valueMinifigs(main, [main]);
  const valFig = (valM.figs || []).find(x => x.fig_number === 'fig-m');
  assert.ok(valFig, `The figure valuation does not know the manual figure: ${JSON.stringify(valM).slice(0, 200)}`);
  assert.equal(Number(valFig.quantity), 2, `The figure valuation reads 2, got ${valFig.quantity}`);

  const csvP = await _req('src/inventory/inventoryExport.js').partsCsv(main);
  assert.match(csvP, /3070b/, 'The parts export leaves out the manual item');
  const csvM = await _req('src/inventory/inventoryExport.js').minifigsCsv(main);
  assert.match(csvM, /fig-m/, 'The figure export leaves out the manual figure');

  // ── COUNTER-CHECK 1: change the CATALOG NUMBER ────────────────────────────────
  //
  // The core of this case. Without it all numbers above could be right by chance
  // — say from another source that happens to say the same. Only when the
  // response FOLLOWS a change is it proven where it comes from. And it must
  // follow for BOTH accounts: the catalog is shared.
  await db.run(
    `UPDATE set_parts SET quantity = 9
                 WHERE set_number=$1 AND part_number='3001'`,
    [SN],
  );
  assert.equal(
    Number((await S.getStats([main])).total_parts),
    23,
    'After 6 → 9 one account must count 9 × 2 + 5 = 23 — otherwise the metric does not read ' +
      'the number from set_parts_catalog',
  );
  assert.equal(
    Number((await S.getStats([kind])).total_parts),
    9,
    'The child must follow the SHARED catalogue number as well: 9 × 1 = 9',
  );
  assert.equal(
    Number(rowOf(await P.partsQuery([main], { page_size: 60 }), '3001').total_quantity),
    18,
    'The list does not follow the catalogue number: 9 × 2 = 18',
  );

  // ── COUNTER-CHECK 2: change an ACQUISITION ─────────────────────────────────
  //
  // The same probe for the other branch. That both counter-checks are
  // needed is the whole reason why subsetFrom() is a CASE distinction
  // and not a single query.
  const single = await db.get(
    `SELECT id FROM part_acquisitions WHERE user_id=$1 AND part_number='3070b'
      ORDER BY id ASC LIMIT 1`,
    [main],
  );
  await db.run(`UPDATE part_acquisitions SET quantity = 7 WHERE id=$1`, [single.id]);
  assert.equal(
    Number(rowOf(await P.partsQuery([main], { page_size: 60 }), '3070b').total_quantity),
    10,
    'After 2 → 7 the manual item must be 10 (7 + 3) — otherwise the list does not read ' + 'it from part_acquisitions',
  );

  // ── And without an acquisition the quantity is 0, not 1 ─────────────────────────
  //
  // A manual stock row without an acquisition should not exist
  // (migration 0035 fills one in for each), but it must not EMPTY
  // the list — hence LEFT JOIN in db/stockQuantity.ts. It then means
  // zero pieces, not one.
  await db.run(`DELETE FROM part_acquisitions WHERE user_id=$1 AND part_number='3070b'`, [main]);
  const empty = rowOf(await P.partsQuery([main], { page_size: 60 }), '3070b');
  assert.ok(
    empty,
    'The row without an acquisition disappeared from the list — an ' +
      'INNER JOIN instead of LEFT JOIN empties the stock instead of showing 0',
  );
  assert.equal(
    Number(empty.total_quantity),
    0,
    `Without an acquisition it is 0 pieces, not ${empty.total_quantity} — the ` +
      'fallback value 1 applies only to the SET branch (a set part is in it at least once)',
  );
});
