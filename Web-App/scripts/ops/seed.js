'use strict';
/**
 * The large household of the load test as a database to look at and to measure by hand:
 *
 *   TEST_DATABASE_URL=postgres://…/seed npm run seed -- --sets 3000 --out /tmp/seed
 *
 * The database is EMPTIED. Its user must be a superuser (schema and roles as in production). The accounts,
 * their password and the parameters are printed; `--out` receives web.env and jobs.env to start the server with.
 * Values are the same in every run (household-seed.js), only the dates follow the day.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { DEFAULTS, seedHousehold } = require('./household-seed');
const { rolesFor, freshDatabase, environmentOf } = require('./loadtest-db');

const ROOT = path.join(__dirname, '..', '..');
const PASSWORD = 'Seed-Passwort-2026';

/** Parameter, its default and what it means; the help text is built from it. */
const PARAMETERS = {
  sets: [DEFAULTS.sets, 'sets of the main account (partner a fifth, child a tenth, stranger a quarter of it)'],
  'parts-per-set': [DEFAULTS.partsPerSet, 'kinds of parts per set'],
  'manual-parts': [DEFAULTS.manualParts, 'loose parts with a purchase each'],
  'manual-figs': [DEFAULTS.manualFigs, 'loose minifigures with a purchase each'],
  'history-days': [DEFAULTS.historyDays, 'age of the price history in days'],
};

function readArguments() {
  const options = Object.fromEntries(
    Object.entries(PARAMETERS).map(([name, [standard]]) => [
      name,
      { type: /** @type {const} */ ('string'), default: String(standard) },
    ]),
  );
  const { values } = parseArgs({
    options: {
      ...options,
      'daily-history': { type: 'boolean', default: false },
      out: { type: 'string', default: path.join(os.tmpdir(), 'brickinventory-seed') },
      help: { type: 'boolean', default: false },
    },
  });
  return /** @type {Record<string, string> & { 'daily-history': boolean, help: boolean, out: string }} */ (values);
}

function help() {
  const lines = Object.entries(PARAMETERS).map(([n, [standard, text]]) => `  --${n.padEnd(15)} ${text} (${standard})`);
  console.log(`TEST_DATABASE_URL=postgres://… npm run seed -- [parameters]\n
${lines.join('\n')}
  --daily-history   a price for every day instead of weekly ones after 90 days, as before the first clean-up
  --out             directory for web.env and jobs.env`);
}

/** A number of at least zero, or the reason the run stops. @param {Record<string, any>} a @param {string} name */
function count(a, name) {
  const n = Number(a[name]);
  if (!Number.isInteger(n) || n < 0) throw new Error(`--${name} needs a whole number, not ${a[name]}`);
  return n;
}

/** The jobs that fetch the public catalogs at the first start count as done today.
 * @param {any} db */
async function markSetUp(db) {
  await db.run(`INSERT INTO global_settings (key, value) VALUES ('einrichtung_erledigt', '1')
                ON CONFLICT (key) DO UPDATE SET value = '1'`);
  await db.run(
    `INSERT INTO run_state (key, value)
     SELECT k, to_char(NOW(), 'YYYY-MM-DD')
       FROM unnest(ARRAY['rb_csv_last_sync', 'rb_part_categories_last_sync', 'rb_catalog_extras_last_sync']) k
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
  );
}

/** What a web and a jobs process need, readable by this user only: the passwords of the roles are in it.
 * @param {string} dir @param {string} url @param {ReturnType<typeof rolesFor>} roles @param {string} dataKey */
function writeEnvironments(dir, url, roles, dataKey) {
  fs.mkdirSync(dir, { recursive: true });
  const shared = {
    NODE_ENV: 'development',
    DATA_KEY: dataKey,
    SESSION_SECRET: crypto.randomBytes(32).toString('hex'),
    TRUST_PROXY: 'false',
    REQUIRE_SECOND_FACTOR: 'admins',
  };
  for (const role of /** @type {const} */ (['web', 'jobs'])) {
    const env = { ...shared, ROLE: role, ...environmentOf(url, roles, role) };
    const file = path.join(dir, `${role}.env`);
    fs.rmSync(file, { force: true });
    fs.writeFileSync(
      file,
      `${Object.entries(env)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n')}\n`,
      { mode: 0o600 },
    );
  }
}

async function main() {
  const a = readArguments();
  if (a.help) return help();
  if (process.env.NODE_ENV?.trim() === 'production') throw new Error('npm run seed refuses NODE_ENV=production');
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is missing (the database in it gets EMPTIED)');
  const size = {
    sets: count(a, 'sets'),
    partsPerSet: count(a, 'parts-per-set'),
    manualParts: count(a, 'manual-parts'),
    manualFigs: count(a, 'manual-figs'),
    historyDays: count(a, 'history-days'),
    dailyHistory: a['daily-history'],
  };
  const dataKey = process.env.DATA_KEY || crypto.randomBytes(32).toString('base64');
  process.env.DATA_KEY = dataKey;
  const dbModule = require(path.join(ROOT, 'dist/db/database.js'));
  const { config } = require(path.join(ROOT, 'dist/src/infra/config.js'));
  /** @param {Record<string, string>} access */
  const accessWith = access => {
    Object.assign(process.env, access);
    return dbModule.createDb(dbModule.dbConfigFromEnvironment(config()));
  };
  const roles = rolesFor(url);
  await freshDatabase(url, roles, accessWith);
  const db = accessWith({ DATABASE_URL: url });
  const services = require(path.join(ROOT, 'dist/startup/wiring.js')).buildServices(db);
  const passwordHash = await require('bcryptjs').hash(PASSWORD, 10);
  const accounts = await seedHousehold({ db, services, size, passwordHash });
  await markSetUp(db);
  await db.pool.end();
  writeEnvironments(a.out, url, roles, dataKey);
  console.log(`Accounts (password ${PASSWORD}): ${accounts.map(u => u.username).join(', ')}
Server: PORT=3000 node --env-file=${path.join(a.out, 'web.env')} dist/server.js
Jobs:   PORT=3001 node --env-file=${path.join(a.out, 'jobs.env')} dist/server.js`);
}

main().catch(e => {
  console.error(e.message || e);
  process.exit(1);
});
