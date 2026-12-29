'use strict';

// The seeded household of the load test and of `npm run seed`: three linked accounts and one apart, prices in
// the accounts' currency and years of history. Every value follows from the row's number, so two runs hold
// the same collection; only the dates move with the day it is seeded.
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

/** What a run may change; `npm run seed -- --help` and docs/ops/LOADTEST.md describe the same names. */
const DEFAULTS = {
  sets: 800,
  partsPerSet: 75,
  manualParts: 400,
  manualFigs: 300,
  historyDays: 900,
  /** true: one price a day over the whole time instead of the thinned history the application keeps. */
  dailyHistory: false,
};
/** @typedef {typeof DEFAULTS} Size */
/** @typedef {{ id: number, username: string, sid: string }} Account */

/** Username, share of the main collection it holds as well, offset of that share, and whether it is linked.
 * @type {{ username: string, share: number, offset: number, linked: boolean }[]} */
const OTHERS = [
  { username: 'loadtest-partner', share: 0.2, offset: 0, linked: true },
  { username: 'loadtest-child', share: 0.1, offset: 0.5, linked: true },
  { username: 'loadtest-stranger', share: 0.25, offset: 0.1, linked: false },
];

/** Manual parts with a price history; a history row per part and week for all 18,000 of the latency run would
 * be larger than all set prices together. */
const PARTS_WITH_HISTORY = 2000;
/** Days a price keeps one row a day (`thinOldHistory`, src/finances/priceHistory.ts). */
const DAILY_DAYS = 90;

/** The days with a recorded price: daily, or daily for the first weeks and weekly before.
 * @param {Size} size */
const daysSql = size =>
  `generate_series(0, ${Math.trunc(size.historyDays)}) AS d(d)
     WHERE ${size.dailyHistory ? 'TRUE' : `(d.d <= ${DAILY_DAYS} OR d.d % 7 = 0)`}`;
/** A slow rise with a yearly wave, different per item. @param {string} base @param {string} item */
const priceOnDay = (base, item) =>
  `round((${base} * (1 - 0.06 * d.d / 365.0 + 0.05 * sin((d.d + ${item} * 37) / 58.0)))::numeric, 2)`;

/** Catalog of the sets, parts and figures, nothing of an account yet. @param {any} db @param {Size} size */
async function seedCatalog(db, size) {
  const { sets, partsPerSet, manualFigs } = size;
  await db.run(`INSERT INTO rb_themes (id, name) SELECT g, 'Theme '||g FROM generate_series(1, 12) g
                ON CONFLICT (id) DO NOTHING`);
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts)
     SELECT (10000+g)||'-1', 'Set '||g, 1990 + (g % 35), 1 + g%12, 100 + (g*7)%8000
       FROM generate_series(1, $1) g
     ON CONFLICT (set_num) DO NOTHING`,
    [sets],
  );
  await db.run(
    `INSERT INTO set_catalog (set_number, minifigs) SELECT (10000+g)||'-1', g%9 FROM generate_series(1, $1) g
     ON CONFLICT (set_number) DO NOTHING`,
    [sets],
  );
  await db.run(
    `INSERT INTO part_catalog (part_number, part_name)
     SELECT DISTINCT (3000 + (g*13 + p) % 900)::text, 'Part '||((g*13+p)%900)
       FROM generate_series(1, $1) g, generate_series(1, $2) p
     ON CONFLICT (part_number) DO NOTHING`,
    [sets, partsPerSet],
  );
  await db.run(
    `INSERT INTO part_color_catalog (part_number, color_id, color_name)
     SELECT DISTINCT (3000 + (g*13 + p) % 900)::text, (p % 60), 'Color '||(p % 60)
       FROM generate_series(1, $1) g, generate_series(1, $2) p
     ON CONFLICT (part_number, color_id) DO NOTHING`,
    [sets, partsPerSet],
  );
  // The piece count of a part from a set is in the set's contents (set_parts), not in parts.
  await db.run(
    `INSERT INTO set_parts (set_number, part_number, color_id, quantity)
     SELECT (10000+g)||'-1', (3000 + (g*13 + p) % 900)::text, (p % 60), 1 + (p % 4)
       FROM generate_series(1, $1) g, generate_series(1, $2) p
     ON CONFLICT DO NOTHING`,
    [sets, partsPerSet],
  );
  await db.run(
    `INSERT INTO minifigs_catalog (fig_number, fig_name)
     SELECT DISTINCT 'fig'||((g*3+m)%2500), 'Minifig '||((g*3+m)%2500)
       FROM generate_series(1, $1) g, generate_series(1, 4) m
     UNION SELECT 'fig'||(5000+f), 'Loose minifig '||f FROM generate_series(1, $2) f
     ON CONFLICT (fig_number) DO NOTHING`,
    [sets, manualFigs],
  );
  await db.run(
    `INSERT INTO set_minifigs (set_number, fig_number, quantity)
     SELECT (10000+g)||'-1', 'fig'||((g*3+m)%2500), 1
       FROM generate_series(1, $1) g, generate_series(1, 4) m
     ON CONFLICT DO NOTHING`,
    [sets],
  );
  // BrickLink numbers already looked up: otherwise every list starts a reload over the network.
  await db.run(
    `INSERT INTO bl_mapping (type, rb_id, bl_id)
     SELECT 'part', part_number, part_number FROM part_catalog
     UNION ALL SELECT 'fig', fig_number, fig_number FROM minifigs_catalog
     ON CONFLICT DO NOTHING`,
  );
}

/** An account with a real session row: the database proves the account of every request from its id.
 * @param {any} db @param {string} username @param {string} sid @param {string} passwordHash */
async function account(db, username, sid, passwordHash) {
  const { id } = await db.get(
    `INSERT INTO users (username, password_hash, is_active, email_verified) VALUES ($1, $2, true, true) RETURNING id`,
    [username, passwordHash],
  );
  await db.run(
    `INSERT INTO user_sessions (sid, sess, expire)
     VALUES (encode(sha256(convert_to($1, 'UTF8')), 'hex'), $2, now() + interval '1 day')`,
    [sid, JSON.stringify({ cookie: {}, userId: id, username })],
  );
  return id;
}

/** The sets `offset + 1` to `offset + count` with purchases over two years, and what is in them. The purchases
 * are the only source of a set's quantity: one to three copies.
 * @param {any} db @param {number} uid @param {number} offset @param {number} count */
async function seedSets(db, uid, offset, count) {
  await db.run(
    `INSERT INTO sets (user_id, set_number) SELECT $1, (10000+g)||'-1' FROM generate_series($2::int + 1, $2::int + $3::int) g`,
    [uid, offset, count],
  );
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, purchase_price, condition, quantity, created_at)
     SELECT $1, (10000+g)||'-1', 20 + (g%400), CASE WHEN g%3=0 THEN 'U' ELSE 'N' END, 1 + (g%3),
            NOW() - ((g % 700) || ' days')::interval
       FROM generate_series($2::int + 1, $2::int + $3::int) g`,
    [uid, offset, count],
  );
  await db.run(
    `INSERT INTO parts (user_id, set_number, part_number, color_id, source)
     SELECT $1, sp.set_number, sp.part_number, sp.color_id, 'set'
       FROM set_parts sp JOIN sets s ON s.user_id = $1 AND s.set_number = sp.set_number`,
    [uid],
  );
  await db.run(
    `INSERT INTO minifigs (user_id, set_number, fig_number, source)
     SELECT $1, sm.set_number, sm.fig_number, 'set'
       FROM set_minifigs sm JOIN sets s ON s.user_id = $1 AND s.set_number = sm.set_number`,
    [uid],
  );
}

/** Loose parts and figures with a purchase each: the export writes one line per purchase, and the finances
 * value every one of them, so a statement per item shows in the cost budget.
 * @param {any} db @param {number} uid @param {number} parts @param {number} figs */
async function seedLoose(db, uid, parts, figs) {
  await db.run(
    `INSERT INTO parts (user_id, part_number, color_id, source)
     SELECT $1::int, part_number, color_id, 'manual' FROM part_color_catalog
      ORDER BY part_number, color_id LIMIT $2 ON CONFLICT DO NOTHING`,
    [uid, parts],
  );
  await db.run(
    `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price)
     SELECT $1, part_number, color_id, 1 + (color_id % 5), 0.05 + (color_id % 40) / 100.0
       FROM parts WHERE user_id = $1 AND source = 'manual'`,
    [uid],
  );
  await db.run(
    `INSERT INTO minifigs (user_id, fig_number, source) SELECT $1, 'fig'||(5000+f), 'manual' FROM generate_series(1, $2) f`,
    [uid, figs],
  );
  await db.run(
    `INSERT INTO minifig_acquisitions (user_id, fig_number, quantity, unit_price, condition)
     SELECT $1, 'fig'||(5000+f), 1 + f % 2, 2 + f % 17, CASE WHEN f % 4 = 0 THEN 'U' ELSE 'N' END
       FROM generate_series(1, $2) f`,
    [uid, figs],
  );
}

const SETS_PER_STATEMENT = 500;

/** Market prices now and their history, in the accounts' currency; one set in fifty has none, as in life.
 * New for every set, used for the third held used: the application fetches the conditions it needs.
 * @param {any} db @param {Size} size @param {string} currency */
async function seedPrices(db, size, currency) {
  const setsPriced = `generate_series(1, $1) g, (VALUES ('N', 1.0), ('U', 0.7)) AS c(c, f)`;
  const wanted = `g % 50 <> 0 AND (c.c = 'N' OR g % 3 = 0)`;
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity)
     SELECT (10000+g)||'-1', c.c, $2, (18+(g%450))*f, (30+(g%500))*f, (60+(g%800))*f, (31+(g%500))*f, 5
       FROM ${setsPriced} WHERE ${wanted}`,
    [size.sets, currency],
  );
  // In portions: a trigger rebuilds the value curves of every price in a statement, and all of them in one come
  // too close to the pool's time limit on a busy runner.
  for (let from = 1; from <= size.sets; from += SETS_PER_STATEMENT)
    await db.run(
      `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, min_price, max_price, recorded_at)
       SELECT nr, c, $2, p, p + 1, p * 0.6, p * 1.8, NOW() - make_interval(days => day)
         FROM (SELECT (10000+g)||'-1' AS nr, c.c, d.d AS day, ${priceOnDay('(30+(g%500))*f', 'g')} AS p
                 FROM ${setsPriced}, ${daysSql(size)} AND ${wanted} AND g BETWEEN $3 AND $4) x`,
      [size.sets, currency, from, from + SETS_PER_STATEMENT - 1],
    );
  await db.run(
    `INSERT INTO part_price_cache (part_number, color_id, condition, currency_code, avg_price, qty_avg_price)
     SELECT part_number, color_id, 'N', $1, 0.06 + (color_id % 45) / 100.0, 0.07 + (color_id % 45) / 100.0
       FROM parts WHERE source = 'manual' ON CONFLICT DO NOTHING`,
    [currency],
  );
  await db.run(
    `INSERT INTO part_price_history (part_number, color_id, condition, currency_code, avg_price, qty_avg_price, recorded_at)
     SELECT part_number, color_id, 'N', $1, p, p + 0.01, NOW() - make_interval(days => day)
       FROM (SELECT part_number, color_id, d.d AS day, ${priceOnDay('(0.5 + (color_id % 45) / 100.0)', 'color_id')} AS p
               FROM (SELECT part_number, color_id FROM part_price_cache ORDER BY 1, 2 LIMIT ${PARTS_WITH_HISTORY}) k, ${daysSql(size)}) x`,
    [currency],
  );
  await db.run(
    `INSERT INTO minifig_price_cache (fig_number, condition, currency_code, avg_price, qty_avg_price)
     SELECT 'fig'||(5000+f), c, $2, 3 + f % 19, 3.2 + f % 19
       FROM generate_series(1, $1) f, (VALUES ('N'), ('U')) AS t(c)`,
    [size.manualFigs, currency],
  );
  await db.run(
    `INSERT INTO minifig_price_history (fig_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
     SELECT 'fig'||(5000+f), c, $2, p, p, NOW() - make_interval(days => day)
       FROM (SELECT f, c, d.d AS day, ${priceOnDay('(3 + f % 19)', 'f')} AS p
               FROM generate_series(1, $1) f, (VALUES ('N'), ('U')) AS t(c), ${daysSql(size)}) x`,
    [size.manualFigs, currency],
  );
}

/** Shelves, a wish list with prices, and price alerts of the main account.
 * @param {any} db @param {number} uid @param {string} currency */
async function seedExtras(db, uid, currency) {
  await db.run(`INSERT INTO storage_locations (user_id, name) SELECT $1, 'Shelf '||g FROM generate_series(1, 40) g`, [
    uid,
  ]);
  await db.run(
    `UPDATE sets s SET storage_id = l.id FROM storage_locations l
      WHERE s.user_id = $1 AND l.user_id = $1 AND l.name = 'Shelf '||(1 + split_part(s.set_number, '-', 1)::int % 40)`,
    [uid],
  );
  await db.run(
    `INSERT INTO wanted (user_id, set_number, condition) SELECT $1, (90000+g)||'-1', 'N' FROM generate_series(1, 60) g`,
    [uid],
  );
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity)
     SELECT (90000+g)||'-1', 'N', $1, 20+g, 30+g, 45+g, 31+g, 5 FROM generate_series(1, 60) g`,
    [currency],
  );
  await db.run(
    `INSERT INTO price_alerts (user_id, set_number, condition, direction, threshold, currency_code)
     SELECT $1, (90000+g)||'-1', 'N', 'below', 25+g, $2 FROM generate_series(1, 20) g`,
    [uid, currency],
  );
}

/**
 * As superuser into a database whose schema and roles stand (freshDatabase, loadtest-db.js).
 * @param {{ db: any, services: any, size: Size, passwordHash?: string }} env
 * @returns {Promise<Account[]>} the main account first
 */
async function seedHousehold({ db, services, size, passwordHash = 'x' }) {
  const { DEFAULT_CURRENCY } = require(path.join(ROOT, 'dist/src/contract/currencies.js'));
  const sid = () => require('node:crypto').randomBytes(24).toString('hex');
  await seedCatalog(db, size);
  /** @type {Account[]} */
  const accounts = [];
  for (const { username, share, offset, linked } of [
    { username: 'loadtest-user', share: 1, offset: 0, linked: false },
    ...OTHERS,
  ]) {
    const a = { username, sid: sid(), id: 0 };
    a.id = await account(db, username, a.sid, passwordHash);
    accounts.push(a);
    await seedSets(db, a.id, Math.floor(size.sets * offset), Math.ceil(size.sets * share));
    if (linked)
      await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [accounts[0]?.id, a.id]);
  }
  const main = /** @type {Account} */ (accounts[0]);
  await seedLoose(db, main.id, size.manualParts, size.manualFigs);
  await seedPrices(db, size, DEFAULT_CURRENCY);
  await seedExtras(db, main.id, DEFAULT_CURRENCY);

  // The parts summaries as the job builds them: statistics and lists then read as in a used installation.
  const rebuild = services.jobQueue.registeredKinds().find((/** @type {any} */ k) => k.kind === 'parts_summary');
  for (const a of accounts) await rebuild.run({ user_id: a.id }, {});
  // The state of a database in use: otherwise the plans of the first seconds depend on whether autovacuum
  // (naptime one minute) has looked at the fresh tables yet, and it reads through millions of new rows beside
  // whichever endpoint is being measured at that moment.
  await db.run('VACUUM (ANALYZE)');

  /** @param {string} t table name — hard-wired below, no input */
  const countRows = async t => (await db.get(`SELECT count(*)::int n FROM ${t}`)).n;
  console.log(
    `  → accounts ${accounts.length}, sets ${await countRows('sets')}, parts ${await countRows('parts')}, ` +
      `minifigs ${await countRows('minifigs')}, price_history ${await countRows('price_history')}\n`,
  );
  return accounts;
}

module.exports = { DEFAULTS, seedHousehold };
