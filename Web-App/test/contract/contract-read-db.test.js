/**
 * Every GET route of the app against its contract (src/contract/): real
 * responses on a stock in which no list is empty — a set with
 * parts and minifigure, a manual part, a manual minifigure, wishlist,
 * storage location, voucher, price alert, prices in the cache. Which routes the app calls
 * is in shared/app-interface.json; that its models match the contract
 * is checked by the Android run (tools/contract/contract-kotlin.test.js).
 *
 * Counter-checks (measured 31.10.2026):
 *   A  in src/sets/repository/sets.ts the ::int on used_count removed → red:
 *      “every route answers” (/api/v2/sets: 500 contract_violated, text instead of
 *      number) and “that many routes checked”
 *   B  MIN_CHECKED set to 59 → red: “that many routes checked”
 *   C  in src/sets/content.ts `...onePage(…)` removed from the parts list →
 *      red: “every route answers” (parts-list: 500 contract_violated)
 *   D  in src/infra/page.ts slice() replaced by the whole list → red:
 *      “long lists page” (05.11.2026)
 *   E  without the share in the test data → red: “no list is unnoticeably empty” with
 *      /api/v2/shares .shares (14.12.2026)
 *   F  (26.12.2026) missingRows() reading quantity as text → red: “every route answers”
 *      (missing-parts: 500 contract_violated)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const ROOT = path.join(__dirname, '..', '..');
const _req = require('../helpers/sources').buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testData } = require('../helpers/sources');
const { holdsSet, holdsPart, holdsMinifig, catalogSet } = require('../helpers/inventory');
const { contractTo, appRoutes } = require('../helpers/contract');
const db = testData();
const express = require(path.join(ROOT, 'node_modules', 'express'));

const NAME = `kvertrag_${process.pid}`;
const SET = '99074-1',
  PART = '3001kv',
  COLOR = 5,
  FIGURE = 'fig-999074'; // Rebrickable's form: rb_inventories gives every other number a version

/** Routes that cannot run here — with reason. */
const OMITTED = new Map([
  ['/api/v2/sets/info/{setNumber}', 'fragt Rebrickable/Brickset im Netz'],
  ['/api/v2/sets/barcode/{barcode}', 'fragt die Barcode-Dienste im Netz'],
  ['/api/v2/wanted/{setNumber}/prices', 'fragt BrickLink im Netz'],
  ['/api/v2/startup-status', 'steht direkt in server.ts, nicht in einem Router'],
  ['/api/v2/parts/changes', 'braucht den Cursor einer früheren Antwort; test/parts/parts-changes-db.test.js liest sie'],
  [
    '/api/v2/sets/changes',
    'braucht den Cursor einer früheren Antwort; test/collection/list-changes-db.test.js prüft sie',
  ],
  [
    '/api/v2/minifigs/changes',
    'braucht den Cursor einer früheren Antwort; test/collection/list-changes-db.test.js prüft sie',
  ],
  ['/api/v2/sets/partslist-pdf/status/{jobId}', 'braucht einen laufenden PDF-Auftrag'],
  ['/api/v2/admin/logs', 'liest app_logs; der Inhalt hängt an fremden Läufen'],
  // The guest's routes need a confirmed guest session, not the owner's: test/shares/shares-db.test.js reads them.
  ['/api/v2/share/info', 'braucht eine Gastsitzung'],
  ['/api/v2/share/sets', 'braucht eine Gastsitzung'],
  ['/api/v2/share/sets/{setNumber}', 'braucht eine Gastsitzung; test/shares/guest-instructions-db.test.js liest sie'],
  ['/api/v2/share/parts', 'braucht eine Gastsitzung'],
  ['/api/v2/share/minifigs', 'braucht eine Gastsitzung'],
  ['/api/v2/share/wanted', 'braucht eine Gastsitzung'],
  ['/api/v2/share/finances', 'braucht eine Gastsitzung'],
  ['/api/v2/share/parts/manual', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/minifigs/manual', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/finances/sets', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/finances/parts', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/finances/minifigs', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/stats', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  [
    '/api/v2/share/sets/{setNumber}/acquisitions',
    'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie',
  ],
  [
    '/api/v2/share/sets/{setNumber}/price-history',
    'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie',
  ],
  ['/api/v2/share/parts/stats', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/parts/colors', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/parts/categories', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  [
    '/api/v2/share/parts/{partNumber}/{colorId}',
    'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie',
  ],
  ['/api/v2/share/minifigs/stats', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/minifigs/{figNumber}', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/wanted/{setNumber}', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
  ['/api/v2/share/finances/overview', 'braucht eine Gastsitzung; test/shares/guest-views-db.test.js liest sie'],
]);
/** Lists that may stay empty here — with reason. */
const EMPTY_ALLOWED = new Map([
  ['/api/v2/admin/brickset-queue .entries', 'füllt nur ein gescheiterter Brickset-Abruf'],
]);
/** Additional query parameters without which a route only delivers empty results. */
const EXTRA = new Map([['/api/v2/alerts/pending', 'since=2000-01-01T00:00:00Z']]);
/** At least this many routes are really checked — so that the number does not silently sink. */
const MIN_CHECKED = 58;

test('the responses of the app routes keep their contract', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
                             VALUES ($1, $2, 'x', true, true, true) RETURNING id`,
      [NAME, `${NAME}@example.org`],
    )
  ).id;
  await db.run('DELETE FROM users WHERE username = $1', [`${NAME}_sub`]);
  const sub = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, email_verified)
                             VALUES ($1, 'x', true, true) RETURNING id`,
      [`${NAME}_sub`],
    )
  ).id;
  // A parent account and a separated account so that `parents` and
  // `former_links` of the household response do not arrive empty.
  /** @param {string} extra */
  const subAccount = async extra => {
    await db.run('DELETE FROM users WHERE username = $1', [`${NAME}_${extra}`]);
    return (
      await db.get(
        `INSERT INTO users (username, password_hash, is_active, email_verified)
                          VALUES ($1, 'x', true, true) RETURNING id`,
        [`${NAME}_${extra}`],
      )
    ).id;
  };
  const upper = await subAccount('oben'),
    separate = await subAccount('getrennt');
  // Global catalogs: only remove what this test created itself.
  /** Statements with their values that undo what the test created. @type {[string, unknown[]][]} */
  const cleanUp = [];
  /** @param {string} sql @param {string} route @param {undefined[] | string[] | number[]} routeValues
   * @param {unknown[]} values
   */
  const catalog = async (sql, values, route, routeValues) => {
    if ((await db.run(sql + ' ON CONFLICT DO NOTHING', values)).changes) cleanUp.push([route, routeValues]);
  };
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[uid, sub, upper, separate]]).catch(() => {});
    for (const tab of ['set_parts', 'set_minifigs', 'price_cache', 'price_history', 'set_catalog'])
      await db.run(`DELETE FROM ${tab} WHERE set_number = $1`, [SET]).catch(() => {});
    for (const tab of ['part_price_cache', 'part_price_history', 'part_catalog', 'part_color_catalog'])
      await db.run(`DELETE FROM ${tab} WHERE part_number = $1`, [PART]).catch(() => {});
    for (const tab of ['minifig_price_cache', 'minifig_price_history', 'minifigs_catalog'])
      await db.run(`DELETE FROM ${tab} WHERE fig_number = $1`, [FIGURE]).catch(() => {});
    for (const [sql, values] of cleanUp) await db.run(sql, values).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  // A share so that the owner's list of shares does not arrive empty; leaves with the user.
  await db.run(
    `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
     VALUES ($1, 'gast@example.org', 'Gast', $2, ARRAY['sets'], $3)`,
    [uid, NAME, require('node:crypto').randomBytes(32).toString('hex')],
  );

  // ── Stock ──────────────────────────────────────────────────────────────
  await db
    .run(
      `INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'EUR')
                ON CONFLICT (user_id, key) DO UPDATE SET value = 'EUR'`,
      [uid],
    )
    .catch(() => {});
  await catalogSet(db, SET, { name: 'Vertragsprobe', year: 2024, theme: 'Test', pieces: 100, minifigs: 1 });
  await db.run(
    `INSERT INTO set_parts (set_number, part_number, color_id, quantity)
                VALUES ($1, $2, $3, 4) ON CONFLICT DO NOTHING`,
    [SET, PART, COLOR],
  );
  await db.run(`INSERT INTO part_catalog (part_number, part_name) VALUES ($1, 'Stein 2x2') ON CONFLICT DO NOTHING`, [
    PART,
  ]);
  await db.run(
    `INSERT INTO part_color_catalog (part_number, color_id, color_name)
                VALUES ($1, $2, 'Rot') ON CONFLICT DO NOTHING`,
    [PART, COLOR],
  );
  await db.run(
    `INSERT INTO set_minifigs (set_number, fig_number, quantity)
                VALUES ($1, $2, 1) ON CONFLICT DO NOTHING`,
    [SET, FIGURE],
  );
  await db.run(`INSERT INTO minifigs_catalog (fig_number, fig_name) VALUES ($1, 'Probefigur') ON CONFLICT DO NOTHING`, [
    FIGURE,
  ]);
  for (const condition of ['N', 'U']) {
    await db.run(
      `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity)
                  VALUES ($1, $2, 'EUR', 40, 50, 60, 52, 7)`,
      [SET, condition],
    );
    await db.run(
      `INSERT INTO price_history (set_number, condition, currency_code, avg_price, recorded_at)
                  VALUES ($1, $2, 'EUR', 48, NOW() - INTERVAL '2 days')`,
      [SET, condition],
    );
  }
  await catalog(
    `INSERT INTO rb_themes (id, name) VALUES (999074, 'Vertragsthema')`,
    [],
    'DELETE FROM rb_themes WHERE id = 999074',
    [],
  );
  await catalog(
    `INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts) VALUES ($1, 'Vertragsprobe', 2024, 999074, 100)`,
    [SET],
    'DELETE FROM rb_sets WHERE set_num = $1',
    [SET],
  );
  await catalog(
    `INSERT INTO rb_colors (id, name, rgb, is_trans) VALUES ($1, 'Rot', 'C91A09', 'f')`,
    [COLOR],
    'DELETE FROM rb_colors WHERE id = $1',
    [COLOR],
  );
  await catalog(
    `INSERT INTO rb_inventories (id, set_num, version) VALUES (999074, $1, 1)`,
    [SET],
    'DELETE FROM rb_inventories WHERE id = 999074',
    [],
  );
  await catalog(
    `INSERT INTO rb_inventory_parts (id, inventory_id, part_num, color_id, quantity, is_spare)
                 VALUES (999074, 999074, $1, $2, 4, false)`,
    [PART, COLOR],
    'DELETE FROM rb_inventory_parts WHERE id = 999074',
    [],
  );
  await db.run(
    `INSERT INTO part_catalog (part_number, part_name, category_name) VALUES ($1, 'Stein 2x2', 'Steine')
                ON CONFLICT DO NOTHING`,
    [PART],
  );
  await db.run(
    `INSERT INTO part_color_catalog (part_number, color_id, color_name, color_hex) VALUES ($1, $2, 'Rot', 'C91A09')
                ON CONFLICT DO NOTHING`,
    [PART, COLOR],
  );
  for (const condition of ['N', 'U']) {
    await db.run(
      `INSERT INTO part_price_cache (part_number, color_id, condition, currency_code, avg_price, qty_avg_price)
                  VALUES ($1, $2, $3, 'EUR', 0.2, 0.18)`,
      [PART, COLOR, condition],
    );
    await db.run(
      `INSERT INTO part_price_history (part_number, color_id, condition, currency_code, avg_price, recorded_at)
                  VALUES ($1, $2, $3, 'EUR', 0.19, NOW() - INTERVAL '2 days')`,
      [PART, COLOR, condition],
    );
    await db.run(
      `INSERT INTO minifig_price_cache (fig_number, condition, currency_code, avg_price, qty_avg_price)
                  VALUES ($1, $2, 'EUR', 4.5, 4.2)`,
      [FIGURE, condition],
    );
    await db.run(
      `INSERT INTO minifig_price_history (fig_number, condition, currency_code, avg_price, recorded_at)
                  VALUES ($1, $2, 'EUR', 4.4, NOW() - INTERVAL '2 days')`,
      [FIGURE, condition],
    );
  }
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [uid, sub]);
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [upper, uid]);
  await db.run('INSERT INTO household_former_links (main_user_id, sub_user_id, via_user_id) VALUES ($1, $2, $3)', [
    uid,
    separate,
    sub,
  ]);
  await _req('src/account/deviceAuth/deviceToken.js').createToken(uid, 'Vertragsprobe');
  // The app lists passkeys (Konto): one row with every field filled, so the list is not empty.
  await db.run(
    `INSERT INTO passkeys (user_id, credential_id, public_key, transports, name, last_used)
     VALUES ($1, $2, '\\x00', 'internal', 'Vertragsprobe', NOW())`,
    [uid, `vertrag-${process.pid}`],
  );
  // Background jobs: a job with progress and a pause so that
  // /admin/jobs delivers no empty lists.
  const job = await {
    ..._req('src/jobQueue/service.js'),
    ...require('../helpers/sources').testArea('jobQueue').jobs,
  }.enqueue('instructions', { set_number: SET }, { key: `vertrag-get:${process.pid}` });
  await db.run(`UPDATE jobs SET progress = '{"done":1,"total":3,"text":"Seiten"}'::jsonb WHERE id = $1`, [job]);
  await db.run(`INSERT INTO job_pauses (type, until_at, reason) VALUES ('exchange_rates', NOW() + INTERVAL '1 hour', 'Vertrag')
                ON CONFLICT (type) DO UPDATE SET until_at = EXCLUDED.until_at, reason = EXCLUDED.reason`);
  cleanUp.push([`DELETE FROM jobs WHERE id = $1`, [job]], [`DELETE FROM job_pauses WHERE reason = 'Vertrag'`, []]);
  await holdsSet(db, uid, SET, 2, { price: 49.9 });
  await holdsPart(db, uid, PART, { setNumber: SET, colorId: COLOR, quantity: 4 });
  await holdsPart(db, uid, PART, { colorId: COLOR, quantity: 3 });
  await holdsMinifig(db, uid, FIGURE, { setNumber: SET, quantity: 1 });
  // The app's build list: what the set lacks, and what its minifigure is made of.
  await db.run(
    `INSERT INTO set_missing_parts (user_id, set_number, kind, number, color_id, quantity)
     VALUES ($1, $2, 'part', $3, $4, 1), ($1, $2, 'minifig', $5, 0, 1)`,
    [uid, SET, PART, COLOR, FIGURE],
  );
  await catalog(
    `INSERT INTO rb_inventories (id, set_num, version) VALUES (999075, $1, 1)`,
    [FIGURE],
    'DELETE FROM rb_inventories WHERE id = 999075',
    [],
  );
  await catalog(
    `INSERT INTO rb_inventory_parts (id, inventory_id, part_num, color_id, quantity, is_spare)
                 VALUES (999075, 999075, $1, $2, 1, false)`,
    [PART, COLOR],
    'DELETE FROM rb_inventory_parts WHERE id = 999075',
    [],
  );
  await holdsMinifig(db, uid, FIGURE, { quantity: 1 });
  await db.run(`INSERT INTO wanted (user_id, set_number) VALUES ($1, $2)`, [uid, SET]);
  await db.run(`INSERT INTO trash (user_id, type, number, rows) VALUES ($1, 'set', '10001-1', '[]')`, [uid]);
  const location = (
    await db.get(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Regal A') RETURNING id`, [uid])
  ).id;
  await db.run('UPDATE sets SET storage_id = $2 WHERE user_id = $1 AND set_number = $3', [uid, location, SET]);
  await require('../helpers/sources')
    .testArea('vouchers')
    .vouchers.createVoucher(uid, { number: '50451230', pin: null, amount: 25, currency: 'CHF' });
  await db.run(
    `INSERT INTO price_alerts (user_id, set_number, condition, direction, threshold, currency_code, triggered, last_triggered_at, last_price)
                VALUES ($1, $2, 'N', 'below', 55, 'EUR', true, NOW(), 50)`,
    [uid, SET],
  );

  // ── Server as in server.ts ─────────────────────────────────────────────
  const app = express();
  app.use(express.json());
  app.use(
    (
      /** @type {import('../helpers/server').TestRequest} */ req,
      /** @type {import('express').Response} */ _res,
      /** @type {import('express').NextFunction} */ next,
    ) => {
      req.session = { userId: uid, username: NAME, isAdmin: true };
      req.apiUser = { user_id: uid, username: NAME, is_admin: 1 };
      next();
    },
  );
  require('../helpers/sources').mountRouters(app);
  const srv = app.listen(0);
  t.after(() => new Promise(r => srv.close(r)));
  const basis = `http://127.0.0.1:${srv.address().port}`;

  const routes = appRoutes(_req).filter(r => r.method === 'GET');
  /** @type {Record<string, string>} */
  const values = { setNumber: SET, partNumber: PART, colorId: String(COLOR), figNumber: FIGURE };

  /** @type {string[]} */
  const deviations = [];
  /** @type {string[]} */
  const empty = [];
  /** @type {string[]} */
  const status = [];
  let checked = 0;
  for (const r of routes) {
    const contract = contractTo(_req, 'GET', r.path);
    if (!contract?.response || OMITTED.has(r.path)) continue;
    const path = r.path.replace(/\{(\w+)\}/g, (_, n) => encodeURIComponent(values[n] ?? `<${n}>`));
    if (path.includes('%3C')) {
      status.push(`${r.path}: kein Wert für einen Platzhalter`);
      continue;
    }
    const request = [
      ...r.query.filter(q => q.required).map(q => `${q.name}=${q.name === 'period' ? 'max' : 60}`),
      EXTRA.get(r.path),
    ]
      .filter(Boolean)
      .join('&');
    const response = await fetch(basis + path + (request ? '?' + request : ''));
    const text = await response.text();
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      status.push(`${r.path}: ${response.status} kein JSON`);
      continue;
    }
    if (response.status !== 200) {
      status.push(`${r.path}: ${response.status} ${text.slice(0, 120)}`);
      continue;
    }
    checked++;
    const checked_ = contract.response.safeParse(json);
    if (!checked_.success)
      deviations.push(...checked_.error.issues.map(i => `${r.path} $.${i.path.join('.')}: ${i.message}`));
    for (const [k, v] of Object.entries(json)) if (Array.isArray(v) && v.length === 0) empty.push(`${r.path} .${k}`);
  }

  await t.test('every route answers', () => assert.deepEqual(status, []));
  await t.test('this many routes checked', () =>
    assert.ok(checked >= MIN_CHECKED, `only ${checked} routes checked, expected at least ${MIN_CHECKED}`),
  );
  await t.test('matches the contract', () => assert.deepEqual(deviations, []));
  await t.test('no list is unnoticeably empty', () =>
    assert.deepEqual(
      empty.filter(l => !EMPTY_ALLOWED.has(l)),
      [],
      'An empty list checks not a single field',
    ),
  );
  t.diagnostic(`checked: ${checked}`);

  // Every route with page_size: page 2 of size 1 is empty, total still counts
  // the whole list, and without page_size everything comes.
  const { openapi } = _req('src/contract/openapi.js');
  const paged = Object.entries(openapi().paths)
    .filter(
      ([p, ops]) =>
        !p.includes('{') &&
        !OMITTED.has(p) &&
        ops.get?.parameters?.some((/** @type {{ name: string; }} */ x) => x.name === 'page_size'),
    )
    .map(([p]) => p);
  /** @type {string[]} */
  const pagesError = [];
  for (const p of paged) {
    /** @param {string} q */
    const fetchIt = async q => (await fetch(`${basis}${p}${q}`)).json();
    const whole = await fetchIt(''),
      second = await fetchIt('?page_size=1&page=2');
    const field = Object.keys(whole).find(k => Array.isArray(whole[k]) && whole[k].length > 0);
    if (!field) {
      if (![...EMPTY_ALLOWED.keys()].some(k => k.startsWith(p + ' '))) pagesError.push(`${p}: keine gefüllte Liste`);
      continue;
    }
    // The catalog has tens of thousands of sets: it always pages, without page_size by 60.
    if (p !== '/api/v2/catalog/sets' && whole.total !== whole[field].length)
      pagesError.push(`${p}: ohne page_size nicht alles (${whole[field].length}/${whole.total})`);
    if (second[field]?.length !== Math.max(0, Math.min(1, whole.total - 1)))
      pagesError.push(`${p}: Seite 2 hat ${second[field]?.length} Einträge`);
    if (second.total !== whole.total) pagesError.push(`${p}: total ${second.total} statt ${whole.total}`);
  }
  await t.test('long lists page', () => {
    assert.ok(paged.length >= 10, `only ${paged.length} paged routes found`);
    assert.deepEqual(pagesError, []);
  });
});
