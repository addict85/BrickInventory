'use strict';

// The load test's data: a collection of realistic size, and the catalog CSV the import measures.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const { fork } = require('node:child_process');

// ── Seed: a collection of realistic size ────────────────────────────────────
/**
 * As superuser into a database whose schema and roles stand (loadtest-db.js).
 * @param {{ db: any, services: any, USER: { id: number | null, username: string, sid: string }, N_SETS: number,
 *   PARTS_PER_SET: number, LATENCY: unknown }} env
 */
async function seed({ db, services, USER, N_SETS, PARTS_PER_SET, LATENCY }) {
  console.log(`Seed: ${N_SETS} sets, parts and price history …`);
  await db.run(`INSERT INTO users (username, password_hash) VALUES ($1, 'x')`, [USER.username]);
  USER.id = (await db.get(`SELECT id FROM users WHERE username = $1`, [USER.username])).id;
  // A real session row: the database proves the account of every request from its id (migration 0150).
  await db.run(
    `INSERT INTO user_sessions (sid, sess, expire) VALUES (encode(sha256(convert_to($1, 'UTF8')), 'hex'), $2, now() + interval '1 day')`,
    [USER.sid, JSON.stringify({ cookie: {}, userId: USER.id, username: USER.username })],
  );

  await db.run(`INSERT INTO rb_themes (id, name) SELECT g, 'Theme '||g FROM generate_series(1, 12) g
                ON CONFLICT (id) DO NOTHING`);
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts)
     SELECT (10000+g)||'-1', 'Set '||g, 1990 + (g % 35), 1 + g%12, 100 + (g*7)%8000
       FROM generate_series(1, $1) g
     ON CONFLICT (set_num) DO NOTHING`,
    [N_SETS],
  );
  await db.run(
    `INSERT INTO set_catalog (set_number, minifigs)
     SELECT (10000+g)||'-1', g%9 FROM generate_series(1, $1) g
     ON CONFLICT (set_number) DO NOTHING`,
    [N_SETS],
  );
  await db.run(
    `INSERT INTO sets (user_id, set_number)
     SELECT $1, (10000+g)||'-1' FROM generate_series(1, $2) g`,
    [USER.id, N_SETS],
  );

  // Acquisitions: since migration 0036 they are the ONLY source of the
  // piece count. 1 to 3 copies per set, spread over two years.
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, purchase_price, condition, quantity, created_at)
     SELECT $1, (10000+g)||'-1', 20 + (g%400), CASE WHEN g%3=0 THEN 'U' ELSE 'N' END,
            1 + (g%3),
            NOW() - ((g % 700) || ' days')::interval
       FROM generate_series(1, $2) g`,
    [USER.id, N_SETS],
  );

  // Parts: ~75 per set — with 800 sets that yields the order of magnitude 60,000
  // from the measurements of pass 119.
  await db.run(
    `INSERT INTO part_catalog (part_number, part_name)
     SELECT DISTINCT (3000 + (g*13 + p) % 900)::text, 'Part '||((g*13+p)%900)
       FROM generate_series(1, $1) g, generate_series(1, $2) p
     ON CONFLICT (part_number) DO NOTHING`,
    [N_SETS, PARTS_PER_SET],
  );
  await db.run(
    `INSERT INTO part_color_catalog (part_number, color_id, color_name)
     SELECT DISTINCT (3000 + (g*13 + p) % 900)::text, (p % 60), 'Color '||(p % 60)
       FROM generate_series(1, $1) g, generate_series(1, $2) p
     ON CONFLICT (part_number, color_id) DO NOTHING`,
    [N_SETS, PARTS_PER_SET],
  );
  // BrickLink numbers already looked up: otherwise every parts list starts a reload over the network.
  await db.run(
    `INSERT INTO bl_mapping (type, rb_id, bl_id)
     SELECT 'part', part_number, part_number FROM part_catalog ON CONFLICT DO NOTHING`,
  );
  // The piece count of a part from a set is in the set's contents (set_parts), not in parts.
  await db.run(
    `INSERT INTO set_parts (set_number, part_number, color_id, quantity)
     SELECT (10000+g)||'-1', (3000 + (g*13 + p) % 900)::text, (p % 60), 1 + (p % 4)
       FROM generate_series(1, $1) g, generate_series(1, $2) p
     ON CONFLICT DO NOTHING`,
    [N_SETS, PARTS_PER_SET],
  );
  await db.run(
    `INSERT INTO parts (user_id, set_number, part_number, color_id, source)
     SELECT $1, set_number, part_number, color_id, 'set' FROM set_parts`,
    [USER.id],
  );

  await db.run(
    `INSERT INTO minifigs_catalog (fig_number, fig_name)
     SELECT DISTINCT 'fig'||((g*3+m)%2500), 'Minifig '||((g*3+m)%2500)
       FROM generate_series(1, $1) g, generate_series(1, 4) m
     ON CONFLICT (fig_number) DO NOTHING`,
    [N_SETS],
  );
  await db.run(
    `INSERT INTO set_minifigs (set_number, fig_number, quantity)
     SELECT (10000+g)||'-1', 'fig'||((g*3+m)%2500), 1
       FROM generate_series(1, $1) g, generate_series(1, 4) m
     ON CONFLICT DO NOTHING`,
    [N_SETS],
  );
  await db.run(
    `INSERT INTO minifigs (user_id, set_number, fig_number, source)
     SELECT $1, set_number, fig_number, 'set' FROM set_minifigs`,
    [USER.id],
  );

  // Manual parts with a purchase each: the data export writes one line per purchase, and GuV and overview
  // value every manual part. Without them a statement per part would never show in the cost budget; outside
  // the latency run 200 are enough for that and keep the concurrent run comparable with earlier ones.
  await db.run(
    `INSERT INTO parts (user_id, part_number, color_id, source)
     SELECT $1::int, part_number, color_id, 'manual' FROM part_color_catalog
      ORDER BY part_number, color_id LIMIT $2
     ON CONFLICT DO NOTHING`,
    [USER.id, LATENCY ? null : 200],
  );
  await db.run(
    `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price)
     SELECT $1, part_number, color_id, 1 + (color_id % 5), 0.05 + (color_id % 40) / 100.0
       FROM parts WHERE user_id = $1 AND source = 'manual'`,
    [USER.id],
  );

  // Market prices per condition — without them the finance endpoints compute on nothing.
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity)
     SELECT (10000+g)||'-1', c, 'EUR', 10+(g%300), 30+(g%500), 60+(g%800), 31+(g%500), 5
       FROM generate_series(1, $1) g, (VALUES ('N'),('U')) AS t(c)`,
    [N_SETS],
  );

  // Price history: 180 days, but with gaps (not every set writes daily).
  await db.run(
    `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
     SELECT (10000+g)||'-1', 'N', 'EUR', 30 + (g%500) + d*0.05, 31 + (g%500),
            (CURRENT_DATE - (180 - d))::timestamptz + interval '9 hours'
       FROM generate_series(1, $1) g, generate_series(1, 180) d
      WHERE (d + g) % 4 = 0`,
    [N_SETS],
  );

  // The parts summary as the job builds it: the statistics and list then read it, as in a real household.
  const rebuild = services.jobQueue.registeredKinds().find((/** @type {any} */ k) => k.kind === 'parts_summary');
  await rebuild.run({ user_id: USER.id }, {});
  // Statistics as a database in use has them: otherwise the plans of the first seconds depend on whether
  // autovacuum (naptime one minute) has looked at the fresh tables yet.
  await db.run('ANALYZE');

  /** @param {string} t table name — hard-wired below, no input */
  const countRows = async t => (await db.get(`SELECT count(*)::int n FROM ${t}`)).n;
  console.log(
    `  → sets ${await countRows('sets')}, parts ${await countRows('parts')}, ` +
      `minifigs ${await countRows('minifigs')}, price_history ${await countRows('price_history')}\n`,
  );
}

/**
 * The catalog import of inventory_parts in its own process, as the jobs service forks it.
 * @param {number} rows
 * @param {Record<string, string>} access  the jobs roles (environmentOf)
 * @returns {Promise<{ ok: boolean, seconds: number, error?: string }>}
 */
async function catalogImport(rows, access) {
  const { DATA_DIR } = require(path.join(ROOT, 'dist/src/infra/appPaths.js'));
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, 'inventory_parts.csv.tmp');
  const out = fs.createWriteStream(file);
  out.write('inventory_id,part_num,color_id,quantity,is_spare,img_url\n');
  for (let i = 0; i < rows; i++)
    if (!out.write(`${1 + Math.floor(i / 40)},${3000 + (i % 900)},${i % 60},${1 + (i % 4)},f,\n`))
      await new Promise(r => out.once('drain', r));
  await new Promise(r => out.end(r));
  const t0 = Date.now();
  return new Promise(resolve => {
    const worker = fork(path.join(ROOT, 'dist/jobs/csvImportWorker.js'), [], { env: { ...process.env, ...access } });
    /** @type {string | undefined} */
    let failure;
    worker.on('message', (/** @type {any} */ m) => {
      if (m?.type === 'error') failure = String(m.error);
    });
    worker.on('exit', code => {
      fs.rmSync(file, { force: true });
      const seconds = (Date.now() - t0) / 1000;
      resolve(
        code === 0 && !failure ? { ok: true, seconds } : { ok: false, seconds, error: failure ?? `exit ${code}` },
      );
    });
    worker.send({ task: 'inventory_parts' });
  });
}

module.exports = { seed, catalogImport };
