'use strict';
/**
 * A local demo for reviewers: a fresh database with three accounts, the real server from dist/.
 *
 *   DEMO_DATABASE_URL=postgres://user:pass@localhost:5432/postgres npm run demo [-- --port=3000 --keep]
 *
 * The user of DEMO_DATABASE_URL (or TEST_DATABASE_URL) must be allowed to create databases;
 * `brickinventory_demo` is created afresh and dropped on Ctrl+C unless `--keep` is given.
 * The sets are invented (numbers 91xxx/92xxx), like the screenshot account in scripts/generate/screenshots.js.
 */
const crypto = require('node:crypto');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const DB_NAME = 'brickinventory_demo';
const PASSWORD = 'Demo-Passwort-2026';
const DAY = 86_400_000;
const SET_COUNT = 300;
/** Parts per set: 300 × 70 = 21,000 set parts, so the parts list and its paging are measured at a real size. */
const PARTS_PER_SET = 70;

/** The twelve sets of the screenshot account: [number, name, theme, year, pieces, minifigs, price, condition, market]. */
/** @type {[string, string, string, number, number, number, number, string, number][]} */
const KNOWN_SETS = [
  ['91126-1', 'Bauernhaus', 'Gebäude', 2019, 1480, 3, 89, 'U', 118],
  ['91117-1', 'Kleiner Lieferwagen', 'Fahrzeuge', 2024, 312, 1, 0, 'N', 34.9],
  ['91104-1', 'Segelschiff', 'Fahrzeuge', 2023, 1104, 2, 99.9, 'N', 92.4],
  ['91092-1', 'Baumhaus im Wald', 'Gebäude', 2020, 3036, 4, 209, 'U', 246.9],
  ['91085-1', 'Blumenstrauss', 'Pflanzen', 2021, 756, 0, 49.9, 'N', 58],
  ['91079-1', 'Ritterburg am See', 'Burgen', 2022, 2316, 6, 179, 'N', 214.5],
  ['91063-1', 'Raumstation Orbit', 'Raumfahrt', 2021, 1210, 3, 119, 'U', 131.2],
  ['91058-1', 'Bonsai-Baum', 'Pflanzen', 2023, 878, 0, 54.9, 'N', 61.3],
  ['91042-1', 'Feuerwehr-Leiterwagen', 'Fahrzeuge', 2024, 540, 2, 44.9, 'N', 41.5],
  ['91037-1', 'Strandhaus', 'Gebäude', 2022, 1620, 3, 139, 'N', 152.8],
  ['91021-1', 'Dampflok', 'Fahrzeuge', 2020, 1090, 1, 129, 'U', 166.4],
  ['91008-1', 'Altstadthaus', 'Gebäude', 2023, 2980, 5, 229, 'N', 241],
];
const THEMES = ['Gebäude', 'Fahrzeuge', 'Pflanzen', 'Burgen', 'Raumfahrt'];
const ADJECTIVES = ['Kleines', 'Grosses', 'Altes', 'Neues', 'Rotes', 'Blaues', 'Gelbes', 'Grünes'];
const NOUNS = ['Haus', 'Boot', 'Flugzeug', 'Labor', 'Café', 'Depot', 'Zelt', 'Schiff', 'Atelier', 'Kraftwerk'];

/** Seeded, so that every run shows the same collection and a reviewer can compare two runs. */
function seededRandom(seed = 42) {
  let s = seed;
  return () => {
    s = (s * 1_103_515_245 + 12_345) % 2 ** 31;
    return s / 2 ** 31;
  };
}

/** The screenshot sets first, then invented ones up to SET_COUNT. */
function demoSets() {
  const rnd = seededRandom();
  const sets = KNOWN_SETS.map(([nr, name, theme, year, pieces, minifigs, price, condition, market]) => ({
    nr,
    name,
    theme,
    year,
    pieces,
    minifigs,
    price,
    condition,
    market,
  }));
  for (let i = 0; sets.length < SET_COUNT; i++) {
    const pieces = 100 + Math.floor(rnd() * 3900);
    const price = Math.round(pieces * (0.06 + rnd() * 0.06) * 10) / 10;
    sets.push({
      nr: `${92000 + i}-1`,
      name: `${ADJECTIVES[i % ADJECTIVES.length]} ${NOUNS[Math.floor(i / ADJECTIVES.length) % NOUNS.length]} ${i + 1}`,
      theme: THEMES[i % THEMES.length] ?? 'Gebäude',
      year: 2015 + Math.floor(rnd() * 11),
      pieces,
      minifigs: Math.floor(rnd() * 6),
      price,
      condition: rnd() < 0.7 ? 'N' : 'U',
      market: Math.round(price * (0.8 + rnd() * 0.6) * 100) / 100,
    });
  }
  return sets;
}

/** @param {any} db @param {string} username @returns {Promise<number>} */
async function createAccount(db, username, isAdmin = false) {
  const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
  const row = await db.get(
    `INSERT INTO users (username, email, password_hash, is_active, email_verified, is_admin)
     VALUES ($1, $2, $3, true, true, $4) RETURNING id`,
    [username, `${username}@example.org`, await bcrypt.hash(PASSWORD, 10), isAdmin],
  );
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'language', 'de')`, [row.id]);
  return row.id;
}

/** @param {any} db @param {number} uid */
async function fillCollection(db, uid) {
  const { catalogSet, holdsSet } = require(path.join(ROOT, 'test', 'helpers', 'inventory.js'));
  const shelf = (
    await db.get(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Regal Wohnzimmer') RETURNING id`, [uid])
  ).id;
  await db.run(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Kiste Keller')`, [uid]);
  const now = Date.now();
  const sets = demoSets();
  for (const [i, s] of sets.entries()) {
    const addedAt = new Date(now - (i + 1) * DAY).toISOString();
    await catalogSet(db, s.nr, { name: s.name, theme: s.theme, year: s.year, pieces: s.pieces, minifigs: s.minifigs });
    await holdsSet(db, uid, s.nr, 1, { price: s.price, condition: s.condition, addedAt });
    await db.run('UPDATE sets SET storage_id = $3, added_at = $4 WHERE user_id = $1 AND set_number = $2', [
      uid,
      s.nr,
      shelf,
      addedAt,
    ]);
    await db.run(
      `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity, fetched_at)
       VALUES ($1, $2, 'CHF', $3, $4, $5, $4, 14, NOW())`,
      [s.nr, s.condition, s.market * 0.85, s.market, s.market * 1.2],
    );
    // One point a week over a year in one statement: 300 × 53 single inserts would take minutes.
    await db.run(
      `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
       SELECT $1, $2, 'CHF', p, p, NOW() - (d || ' days')::interval
         FROM generate_series(0, 364, 7) AS d,
              LATERAL (SELECT round(($3 * (0.86 + 0.14 * (365 - d) / 365.0 + 0.025 * sin(d / 23.0)))::numeric, 2) AS p) AS v`,
      [s.nr, s.condition, s.market],
    );
  }
  return sets.length;
}

/** Parts and minifigures of the demo collection in a few statements: 21,000 set parts in 150 colours, 400
 * loose parts with purchases, minifigures from the sets and 24 loose ones, and a short wishlist. BrickLink numbers count as
 * looked up, otherwise the first parts list would start a reload over the network.
 * @param {any} db @param {number} uid */
async function fillPieces(db, uid) {
  await db.run(
    `INSERT INTO rb_colors (id, name, rgb, is_trans)
     SELECT c, 'Farbe ' || c, lpad(to_hex((c * 2654435) % 16777216), 6, '0'), c % 11 = 0 FROM generate_series(0, 149) c
     ON CONFLICT (id) DO NOTHING`,
  );
  await db.run(
    `INSERT INTO part_catalog (part_number, part_name)
     SELECT (3000 + p)::text, 'Stein ' || (3000 + p) FROM generate_series(0, 1199) p ON CONFLICT DO NOTHING`,
  );
  await db.run(
    `INSERT INTO set_parts (set_number, part_number, color_id, quantity)
     SELECT s.set_number, (3000 + (h.n * 7 + p * 13) % 1200)::text, (h.n + p * 3) % 150, 1 + (p % 4)
       FROM sets s, LATERAL (SELECT ('x' || substr(md5(s.set_number), 1, 6))::bit(24)::int AS n) h,
            generate_series(1, $2) p
      WHERE s.user_id = $1
     ON CONFLICT DO NOTHING`,
    [uid, PARTS_PER_SET],
  );
  await db.run(
    `INSERT INTO part_color_catalog (part_number, color_id, color_name)
     SELECT DISTINCT sp.part_number, sp.color_id, 'Farbe ' || sp.color_id FROM set_parts sp
       JOIN sets s ON s.set_number = sp.set_number AND s.user_id = $1
     ON CONFLICT DO NOTHING`,
    [uid],
  );
  await db.run(
    `INSERT INTO parts (user_id, set_number, part_number, color_id, source)
     SELECT $1, sp.set_number, sp.part_number, sp.color_id, 'set' FROM set_parts sp
       JOIN sets s ON s.set_number = sp.set_number AND s.user_id = $1
     ON CONFLICT DO NOTHING`,
    [uid],
  );
  await db.run(
    `INSERT INTO parts (user_id, part_number, color_id, source)
     SELECT $1, (3000 + p)::text, p % 150, 'manual' FROM generate_series(0, 399) p ON CONFLICT DO NOTHING`,
    [uid],
  );
  await db.run(
    `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price, created_at)
     SELECT $1, part_number, color_id, 1 + (color_id % 6), 0.04 + (color_id % 30) / 100.0, NOW() - (color_id || ' days')::interval
       FROM parts WHERE user_id = $1 AND source = 'manual'`,
    [uid],
  );
  await db.run(`INSERT INTO bl_mapping (type, rb_id, bl_id) SELECT 'part', part_number, part_number FROM part_catalog
                ON CONFLICT DO NOTHING`);
  await db.run(
    `INSERT INTO minifigs_catalog (fig_number, fig_name)
     SELECT 'fig-' || lpad(f::text, 6, '0'), 'Figur ' || f FROM generate_series(1, 600) f ON CONFLICT DO NOTHING`,
  );
  await db.run(
    `INSERT INTO set_minifigs (set_number, fig_number, quantity)
     SELECT s.set_number, 'fig-' || lpad((1 + (s.id * 7 + m) % 600)::text, 6, '0'), 1
       FROM sets s, generate_series(1, 3) m WHERE s.user_id = $1 ON CONFLICT DO NOTHING`,
    [uid],
  );
  await db.run(
    `INSERT INTO minifigs (user_id, set_number, fig_number, source)
     SELECT $1, sm.set_number, sm.fig_number, 'set' FROM set_minifigs sm
       JOIN sets s ON s.set_number = sm.set_number AND s.user_id = $1 ON CONFLICT DO NOTHING`,
    [uid],
  );
  // Captured figures stand above the ones from sets: without any, a jump of the page as they arrive went unmeasured.
  await db.run(
    `INSERT INTO minifigs (user_id, fig_number, source)
     SELECT $1, 'fig-' || lpad(f::text, 6, '0'), 'manual' FROM generate_series(1, 24) f ON CONFLICT DO NOTHING`,
    [uid],
  );
  await db.run(
    `INSERT INTO minifig_acquisitions (user_id, fig_number, quantity, unit_price, condition, created_at)
     SELECT $1, 'fig-' || lpad(f::text, 6, '0'), 1 + f % 3, 2 + f / 4.0, 'N', NOW() - (f || ' days')::interval
       FROM generate_series(1, 24) f`,
    [uid],
  );
  await db.run(
    `INSERT INTO wanted (user_id, set_number, condition)
     SELECT $1, (93000 + w) || '-1', 'N' FROM generate_series(1, 30) w ON CONFLICT DO NOTHING`,
    [uid],
  );
  const parts = await db.get(`SELECT count(*)::int AS n FROM parts WHERE user_id = $1`, [uid]);
  return parts.n;
}

/** Sets up TOTP the way the account page does and returns the secret for an authenticator app. */
async function withSecondFactor(/** @type {any} */ _req, /** @type {number} */ uid) {
  const factor = _req('src/factors/secondFactor.js');
  return _req('src/infra/accountContext.js').asRequest({ apiUser: { user_id: uid } }, async () => {
    const secret = await factor.beginSetup(uid);
    const codes = await factor.confirmSetup(uid, factor.hotp(factor.fromBase32(secret), factor.timeStep(Date.now())));
    return { secret, codes };
  });
}

/** The settings of the jobs with a time of day (src/catalogSync, src/vouchers, src/externalSources). */
const DAILY_TIMES = ['job_time_csv_sync', 'job_time_voucher_balances', 'job_time_brickset_retry'];

/** The minute before `now` as a time of day, so that a daily job comes only tomorrow. With the preset of 03:00
 * a demo running over that hour replaced its invented catalogue by Rebrickable's whole one, and Lighthouse
 * measured the catalogue page in the middle of the import. @param {Date} now */
function justPassed(now) {
  const t = new Date(now.getTime() - 60_000);
  return [t.getHours(), t.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
}

/** Jobs that would fetch the full catalogue from Rebrickable at the first start count as done today. */
async function markCatalogSynced(/** @type {any} */ db) {
  await db.run(`INSERT INTO global_settings (key, value) VALUES ('einrichtung_erledigt', '1')
                ON CONFLICT (key) DO UPDATE SET value = '1'`);
  for (const k of ['rb_csv_last_sync', 'rb_part_categories_last_sync', 'rb_catalog_extras_last_sync'])
    await db.run(
      `INSERT INTO run_state (key, value) VALUES ($1, to_char(NOW(), 'YYYY-MM-DD'))
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [k],
    );
  for (const k of DAILY_TIMES)
    await db.run(
      `INSERT INTO global_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [k, justPassed(new Date())],
    );
}

/** @param {string} basis */
async function freshDatabase(basis) {
  const { Client } = require('pg');
  const admin = new Client({ connectionString: basis });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DB_NAME}`);
  const target = new URL(basis);
  target.pathname = `/${DB_NAME}`;
  return { admin, url: target.toString() };
}

/** @param {{ port: number, secret: string, codes: string[], count: number, parts: number, keep: boolean }} o */
function printAccess(o) {
  const lines = [
    '',
    `BrickInventory-Demo: http://localhost:${o.port}`,
    '',
    `  demo        ${PASSWORD}   ${o.count} erfundene Sets mit Preisverlauf, ${o.parts} Teile`,
    `  leer        ${PASSWORD}   leeres Konto`,
    `  admin       ${PASSWORD}   Verwalter mit zweitem Faktor (TOTP)`,
    `              TOTP-Geheimnis: ${o.secret}`,
    `              otpauth://totp/BrickInventory:admin?secret=${o.secret}&issuer=BrickInventory`,
    `              Wiederherstellungscode: ${o.codes[0]}`,
    '',
    o.keep ? `Datenbank ${DB_NAME} bleibt nach Ctrl+C erhalten.` : `Ctrl+C beendet und löscht ${DB_NAME}.`,
    '',
  ];
  console.log(lines.join('\n'));
}

/** @param {string} url @param {number} port @param {string} dataKey */
function startServer(url, port, dataKey) {
  const { CHECK_CONTRACT: _contract, ...env } = process.env;
  const server = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: {
      ...env,
      NODE_ENV: 'development',
      DATABASE_URL: url,
      DATA_KEY: dataKey,
      PORT: String(port),
      TRUST_PROXY: 'false',
      // One process for requests and jobs; stated explicitly so a changed default cannot split the demo.
      ROLE: 'both',
      ROLE_COMBINED_CONFIRMED: '1',
      // The demo accounts have no factor; with the default `all` they would only see the factor setup
      // (Lighthouse and usability tests measure the collection). The admin keeps its factor.
      REQUIRE_SECOND_FACTOR: env.REQUIRE_SECOND_FACTOR || 'admins',
    },
  });
  server.stdout.pipe(process.stdout);
  return server;
}

/** Resolves once the server says it listens, so the access data are the last lines on screen. */
function listening(/** @type {import('node:child_process').ChildProcess} */ server) {
  return new Promise(resolve => {
    let log = '';
    server.stdout?.on('data', d => {
      log += d;
      if (/Startup complete|localhost:\d+/.test(log)) resolve(undefined);
    });
  });
}

async function main() {
  // The demo prints passwords and a TOTP secret and drops a database: never next to real data.
  if (process.env.NODE_ENV?.trim() === 'production') throw new Error('npm run demo refuses NODE_ENV=production');
  const basis = process.env.DEMO_DATABASE_URL || process.env.TEST_DATABASE_URL;
  if (!basis) throw new Error('DEMO_DATABASE_URL is missing (a database whose user may create databases)');
  const keep = process.argv.includes('--keep');
  const port = Number(process.argv.find(a => a.startsWith('--port='))?.slice(7) || process.env.PORT || 3000);

  const { admin, url } = await freshDatabase(basis);
  // Seeding and server share one key, otherwise the server could not read the TOTP secret.
  const dataKey = crypto.randomBytes(32).toString('base64');
  Object.assign(process.env, {
    NODE_ENV: 'development',
    TEST_DATABASE_URL: url,
    DATABASE_URL: url,
    DATA_KEY: dataKey,
    ADMIN_PASSWORD: PASSWORD,
  });
  const sources = require(path.join(ROOT, 'test', 'helpers', 'sources.js'));
  const _req = sources.buildAndRequire();
  const db = sources.testData();
  await db.initSchema();
  const client = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(client);
  } finally {
    client.release();
  }
  const demo = await createAccount(db, 'demo');
  const count = await fillCollection(db, demo);
  const parts = await fillPieces(db, demo);
  await createAccount(db, 'leer');
  await markCatalogSynced(db);
  // The first access may already have created `admin` from ADMIN_PASSWORD; administrators must have a second factor.
  const existing = await db.get(`SELECT id FROM users WHERE username = 'admin'`);
  const adminId = existing ? existing.id : await createAccount(db, 'admin', true);
  const { secret, codes } = await withSecondFactor(_req, adminId);
  await db.pool.end();

  const server = startServer(url, port, dataKey);
  const ended = new Promise(resolve => server.on('exit', resolve));
  let stopping = false;
  // Drop the database only once the server has let go of it, else its shutdown logs connection errors.
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    server.kill('SIGTERM');
    await Promise.race([ended, new Promise(r => setTimeout(r, 10_000))]);
    if (!keep) await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`).catch(() => {});
    await admin.end();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  ended.then(code => {
    if (code && !stopping) console.error(`Server ended with code ${code}`);
    stop();
  });
  await listening(server);
  printAccess({ port, secret, codes, count, parts, keep });
}

if (require.main === module)
  main().catch(e => {
    console.error(e.stack || e.message);
    process.exit(1);
  });

module.exports = { justPassed };
