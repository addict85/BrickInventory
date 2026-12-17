'use strict';
/**
 * README pictures in docs/screenshots from a demo account: invented sets with a year of price
 * history in a fresh database, the real server from dist/ and Chrome at deviceScaleFactor 2.
 * Sets show the app's own placeholder image, so no foreign photo ends up in the repo; pictures
 * that live from set images (01–04) therefore stay hand-made and are not scenes here.
 *
 *   TEST_DATABASE_URL=postgres://… npm run screenshots [-- --out=dir]
 *
 * The user of TEST_DATABASE_URL must be allowed to create databases; the database
 * `screenshots_<pid>` is dropped again at the end. Chrome via CHROME_BIN or the usual paths.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
/** CSS pixels of every picture; at factor 2 the files are 2480 × 2552 like the earlier ones. */
const WIDTH = 1240;
const HEIGHT = 1276;
const DAY = 86_400_000;

/** [number, name, theme, year, pieces, minifigs, purchase price (0 = gift), condition, market price, days since purchase]
 * @type {[string, string, string, number, number, number, number, string, number, number][]} */
const SETS = [
  ['91126-1', 'Bauernhaus', 'Gebäude', 2019, 1480, 3, 89, 'U', 118, 266],
  ['91117-1', 'Kleiner Lieferwagen', 'Fahrzeuge', 2024, 312, 1, 0, 'N', 34.9, 226],
  ['91104-1', 'Segelschiff', 'Fahrzeuge', 2023, 1104, 2, 99.9, 'N', 92.4, 196],
  ['91092-1', 'Baumhaus im Wald', 'Gebäude', 2020, 3036, 4, 209, 'U', 246.9, 166],
  ['91085-1', 'Blumenstrauss', 'Pflanzen', 2021, 756, 0, 49.9, 'N', 58, 136],
  ['91079-1', 'Ritterburg am See', 'Burgen', 2022, 2316, 6, 179, 'N', 214.5, 116],
  ['91063-1', 'Raumstation Orbit', 'Raumfahrt', 2021, 1210, 3, 119, 'U', 131.2, 96],
  ['91058-1', 'Bonsai-Baum', 'Pflanzen', 2023, 878, 0, 54.9, 'N', 61.3, 76],
  ['91042-1', 'Feuerwehr-Leiterwagen', 'Fahrzeuge', 2024, 540, 2, 44.9, 'N', 41.5, 61],
  ['91037-1', 'Strandhaus', 'Gebäude', 2022, 1620, 3, 139, 'N', 152.8, 46],
  ['91021-1', 'Dampflok', 'Fahrzeuge', 2020, 1090, 1, 129, 'U', 166.4, 31],
  ['91008-1', 'Altstadthaus', 'Gebäude', 2023, 2980, 5, 229, 'N', 241, 16],
];
/** The set of 05-set-detail. */
const DETAIL = '91092-1';
/** Market price on a day `back` days ago: a calm rise with a wave, the same on every run. */
const priceAt = (/** @type {number} */ market, /** @type {number} */ back) =>
  Math.round(market * (0.86 + (0.14 * (365 - back)) / 365 + 0.025 * Math.sin(back / 23)) * 100) / 100;

/** @param {any} db @param {number} uid */
async function demoCollection(db, uid) {
  const { catalogSet, holdsSet } = require(path.join(ROOT, 'test', 'helpers', 'inventory.js'));
  // An ordinary account: an administrator would first have to set up a second factor.
  await db.run('UPDATE users SET is_admin = false WHERE id = $1', [uid]);
  const shelf = (
    await db.get(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Regal Wohnzimmer') RETURNING id`, [uid])
  ).id;
  await db.run(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Kiste Keller')`, [uid]);
  const now = Date.now();
  for (const [nr, name, theme, year, pieces, minifigs, price, condition, market, back] of SETS) {
    await catalogSet(db, nr, { name, theme, year, pieces, minifigs });
    await holdsSet(db, uid, nr, 1, { price, condition, addedAt: new Date(now - back * DAY).toISOString() });
    await db.run('UPDATE sets SET storage_id = $3, added_at = $4 WHERE user_id = $1 AND set_number = $2', [
      uid,
      nr,
      shelf,
      new Date(now - back * DAY).toISOString(),
    ]);
    await db.run(
      `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity, fetched_at)
       VALUES ($1, $2, 'CHF', $3, $4, $5, $4, 14, NOW())`,
      [nr, condition, market * 0.85, market, market * 1.2],
    );
    // One point a week over a year; the detail picture shows this curve.
    for (let d = 364; d >= 0; d -= 7)
      await db.run(
        `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
         VALUES ($1, $2, 'CHF', $3, $3, NOW() - ($4 || ' days')::interval)`,
        [nr, condition, priceAt(market, d), String(d)],
      );
  }
}

/** Pictures by file name: open the view, wait until it is drawn. */
const SCENES = {
  '05-set-detail': {
    hash: '#/sammlung',
    ready: `!!document.querySelector('#gallery .sc')`,
    open: `document.querySelector('#gallery [data-click="openModal"][data-arg="${DETAIL}"]').click()`,
    opened: `document.querySelectorAll('#m-sparkline-content svg text').length > 3 && !document.querySelector('#m-market-rows .skeleton-row')`,
  },
};

/** No skeleton left anywhere the picture shows. */
const NO_SKELETON = `!document.querySelector('.tab.active .skeleton-row, .tab.active .skeleton-grid, .tab.active .skeleton')`;

async function main() {
  const wanted = process.argv.slice(2).filter(a => !a.startsWith('-'));
  const names = wanted.length ? wanted : Object.keys(SCENES);
  const out = process.argv.find(a => a.startsWith('--out='))?.slice(6) || path.join(ROOT, '..', 'docs', 'screenshots');
  for (const n of names)
    if (!(n in SCENES)) throw new Error(`unknown picture ${n}; known: ${Object.keys(SCENES).join(', ')}`);
  const basis = process.env.TEST_DATABASE_URL;
  if (!basis) throw new Error('TEST_DATABASE_URL is missing (a database whose user may create databases)');

  const { Client } = require('pg');
  const name = `screenshots_${process.pid}`;
  const admin = new Client({ connectionString: basis });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const target = new URL(basis);
  target.pathname = `/${name}`;
  // The helpers read these before their first use; the server inherits them.
  process.env.TEST_DATABASE_URL = target.toString();
  process.env.NODE_ENV = 'test';
  process.env.REQUIRE_DB = '1';
  process.env.REQUIRE_BROWSER = '1';
  // A start password from the environment: otherwise the first start writes it into data/.
  process.env.ADMIN_PASSWORD ||= `Screenshots-${process.pid}-${Date.now()}`;

  /** startApp registers its clean-up like a test; it runs here in the same order. */
  const hooks = /** @type {(() => unknown)[]} */ ([]);
  const t = { after: (/** @type {() => unknown} */ f) => hooks.push(f) };
  try {
    const { startApp } = require(path.join(ROOT, 'test', 'helpers', 'app-browser.js'));
    // currency null: the installation default CHF.
    const a = await startApp(t, { name: 'demo', currency: null, holding: demoCollection });
    if (a.reason) throw new Error(a.reason);
    const { b, until, settle } = a;
    await b.tab('Emulation.setDeviceMetricsOverride', {
      width: WIDTH,
      height: HEIGHT,
      deviceScaleFactor: 2,
      mobile: false,
    });
    fs.mkdirSync(out, { recursive: true });
    for (const n of names) {
      const s = /** @type {{ hash: string, ready: string, open?: string, opened?: string }} */ (
        SCENES[/** @type {keyof typeof SCENES} */ (n)]
      );
      await b.evaluate(`document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open'));
        location.hash = ${JSON.stringify(s.hash)}; scrollTo(0, 0); true`);
      await until(s.ready, n, 200);
      await until(NO_SKELETON, `${n} without skeletons`, 200);
      if (s.open && s.opened) {
        await b.evaluate(`${s.open}; true`);
        await until(s.opened, `${n} opened`, 200);
      }
      await settle();
      // Late images (placeholders) and fonts decide the picture, not the first frame.
      await b.evaluate(`document.fonts.ready.then(() => true)`);
      await a.sleep(500);
      const { data } = await b.tab('Page.captureScreenshot', { format: 'png' });
      const file = path.join(out, `${n}.png`);
      fs.writeFileSync(file, Buffer.from(data, 'base64'));
      console.log(`written: ${path.relative(process.cwd(), file)}`);
    }
  } finally {
    for (const f of hooks) await Promise.resolve(f()).catch(() => {});
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => {});
    await admin.end();
  }
}

if (require.main === module)
  main().then(
    () => process.exit(0),
    e => {
      console.error(e.stack || e.message);
      process.exit(1);
    },
  );
