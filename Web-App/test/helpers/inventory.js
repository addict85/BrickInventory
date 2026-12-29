/**
 * Create and read stock — for test setups.
 */
const path = require('node:path');

/**
 * Options of a part or minifigure stock (holdsPart, holdsMinifig).
 * @typedef {{ setNumber?: string | null, quantity?: number, colorId?: number, price?: number | null, condition?: string,
 *   addedAt?: string | null, storageId?: number | null, anywayIfPresent?: boolean }} StockOptions
 */
/**
 * Options of a purchase entry (holdsSet, record).
 * @typedef {{ price?: number | null, condition?: string, addedAt?: string | null, anywayIfPresent?: boolean }} EntryOptions
 */

/**
 * “This account holds this set, this many copies."
 *
 * @param {import('./db').TestDb} db   the access for test data (sources testData())
 * @param {number} userId  account
 * @param {string} setNumber  set number
 * @param {number} [quantity]  copies. 0 is allowed and means “stock row without
 *               entry" — a valid state (say after deleting the
 *               last entry via the quantity control), and exactly the case
 *               to which the lists must answer with 0.
 * @param {EntryOptions} [opt] options:
 *   price: purchase price of the entry (default: none); condition: 'N' or 'U' (default 'N');
 *   addedAt: date the entry was added (default: now).
 *                     idx_set_acq_tag_zustand allows only one entry per account, set, DAY and
 *                     CONDITION — several purchases of the same
 *                     set in the same condition therefore need different days.
 *                     (The condition has been in the key since migration 0040;
 *                     before that the rule applied without it, and two purchases of one
 *                     day became one row with a mixed price.)
 *   anywayIfPresent: true: an already existing sets row is fine
 */
async function holdsSet(db, userId, setNumber, quantity = 1, opt = {}) {
  await db.run(
    `INSERT INTO sets (user_id, set_number) VALUES ($1,$2)` +
      (opt.anywayIfPresent ? ' ON CONFLICT (user_id, set_number) DO NOTHING' : ''),
    [userId, setNumber],
  );
  if (quantity > 0) await record(db, userId, setNumber, quantity, opt);
}

/**
 * Another entry for an existing stock.
 *
 * COALESCE on the date and not two queries: NOW() as a default value cannot
 * go as a parameter, and two text versions of the same statement are exactly
 * the duplication this file avoids.
 * @param {import('./db').TestDb} db
 * @param {number} userId
 * @param {string} setNumber
 * @param {number} quantity
 * @param {EntryOptions} [opt]
 */
async function record(db, userId, setNumber, quantity, opt = {}) {
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, condition, created_at)
     VALUES ($1,$2,$3,$4,$5, COALESCE($6::timestamptz, NOW()))`,
    [userId, setNumber, quantity, opt.price ?? null, opt.condition ?? 'N', opt.addedAt ?? null],
  );
}

/**
 * The item count of a set as the server sees it since migration 0036.
 *
 * Replaces the `SELECT quantity FROM sets` of the assertions. The JOIN on
 * `sets` is the same restriction as in src/inventory/readPort.ts: an
 * entry without a stock row does not count.
 *
 * @param {number | number[]} accounts an account ID or a list (then summed over all)
 * @param {import('./db').TestDb} db
 * @param {string} setNumber
 */
async function quantityOf(db, accounts, setNumber) {
  const ids = Array.isArray(accounts) ? accounts : [accounts];
  const row = await db.get(
    `SELECT COALESCE(SUM(a.quantity), 0)::int AS q
       FROM set_acquisitions a
       JOIN sets s ON s.user_id = a.user_id AND s.set_number = a.set_number
      WHERE a.user_id = ANY($1) AND a.set_number = $2`,
    [ids, setNumber],
  );
  return row ? Number(row.q) : 0;
}

/** Does the stock row exist at all? Separate from the quantity because “no
 *  stock" and “stock with 0 copies" are two different statements.
 * @param {import('./db').TestDb} db
 * @param {number} userId
 * @param {string} setNumber
 */
async function haltRow(db, userId, setNumber) {
  return await db.get('SELECT id FROM sets WHERE user_id=$1 AND set_number=$2', [userId, setNumber]);
}

// ═══════════════════════════════════════════════════════════════════════════
// Parts and minifigures
// ═══════════════════════════════════════════════════════════════════════════

/**
 * “This account holds this part."
 *
 * @param {import('./db').TestDb} db
 * @param {number} userId
 * @param {string} partNumber
 * @param {object} [opt] options:
 * @param {string | null} [opt.setNumber]  From which set. If missing, it is a MANUALLY
 *                       entered part (source='manual'), and the quantity goes
 *                       into an entry. If given, it is a set part
 *                       (source='set'), and the quantity is the CATALOG COUNT.
 * @param {number} [opt.quantity]      item count (default 1)
 * @param {number} [opt.colorId]    color (default 0)
 * @param {number | null} [opt.price]      purchase price of the entry — only for manual parts
 * @param {string} [opt.condition]    'N' or 'U' (default 'N'), only for manual parts
 * @param {string | null} [opt.addedAt]         date the entry was added; idx_part_acq_tag_zustand allows only one entry per
 *                       account, part, color, day and condition.
 * @param {number | null} [opt.storageId]  storage location
 * @param {boolean} [opt.anywayIfPresent]  without effect for parts; only for parity with holdsSet
 */
async function holdsPart(db, userId, partNumber, opt = {}) {
  const { setNumber = null, quantity = 1, colorId = 0 } = opt;
  const source = setNumber ? 'set' : 'manual';
  // A set part belongs to a set of the account (foreign key, migration 0058).
  if (setNumber)
    await db.run('INSERT INTO sets (user_id, set_number) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, setNumber]);
  await db.run(
    `INSERT INTO parts (user_id, set_number, part_number, color_id, source, storage_id)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,
    [userId, setNumber, partNumber, colorId, source, opt.storageId ?? null],
  );
  if (setNumber) {
    // The catalog count — without it subsetFrom() falls back to the fallback 1,
    // and a set with four equal bricks would count as one.
    await db.run(
      `INSERT INTO set_parts (set_number, part_number, color_id, quantity)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (set_number, part_number, color_id) DO UPDATE SET quantity = $4`,
      [setNumber, partNumber, colorId, quantity],
    );
  } else if (quantity > 0) {
    // ON CONFLICT on the daily rule: a second call for the same
    // item SETS the quantity instead of aborting or adding it.
    // That is the promise of this function — “this account holds N of them",
    // not “buy N more". Whoever needs two purchases passes two dates …
    await db.run(
      `DELETE FROM part_acquisitions
        WHERE user_id = $1 AND part_number = $2 AND color_id = $3 AND condition = $4
          AND (created_at AT TIME ZONE 'UTC')::date = (COALESCE($5::timestamptz, NOW()) AT TIME ZONE 'UTC')::date`,
      [userId, partNumber, colorId, opt.condition ?? 'N', opt.addedAt ?? null],
    );
    await db.run(
      `INSERT INTO part_acquisitions (user_id, part_number, color_id, quantity, unit_price, condition, created_at)
       VALUES ($1,$2,$3,$4,$5,$6, COALESCE($7::timestamptz, NOW()))`,
      [userId, partNumber, colorId, quantity, opt.price ?? null, opt.condition ?? 'N', opt.addedAt ?? null],
    );
  }
}

/**
 * “This account holds this minifigure." Word for word like [holdsPart], without color.
 * @param {import('./db').TestDb} db
 * @param {number} userId
 * @param {string} figNumber
 * @param {StockOptions} [opt]
 */
async function holdsMinifig(db, userId, figNumber, opt = {}) {
  const { setNumber = null, quantity = 1 } = opt;
  const source = setNumber ? 'set' : 'manual';
  if (setNumber)
    await db.run('INSERT INTO sets (user_id, set_number) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, setNumber]);
  await db.run(
    `INSERT INTO minifigs (user_id, set_number, fig_number, source, storage_id)
     VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
    [userId, setNumber, figNumber, source, opt.storageId ?? null],
  );
  if (setNumber) {
    await db.run(
      `INSERT INTO set_minifigs (set_number, fig_number, quantity)
       VALUES ($1,$2,$3)
       ON CONFLICT (set_number, fig_number) DO UPDATE SET quantity = $3`,
      [setNumber, figNumber, quantity],
    );
  } else if (quantity > 0) {
    // ON CONFLICT on the daily rule — see holdsPart().
    await db.run(
      `DELETE FROM minifig_acquisitions
        WHERE user_id = $1 AND fig_number = $2 AND condition = $3
          AND (created_at AT TIME ZONE 'UTC')::date = (COALESCE($4::timestamptz, NOW()) AT TIME ZONE 'UTC')::date`,
      [userId, figNumber, opt.condition ?? 'N', opt.addedAt ?? null],
    );
    await db.run(
      `INSERT INTO minifig_acquisitions (user_id, fig_number, quantity, unit_price, condition, created_at)
       VALUES ($1,$2,$3,$4,$5, COALESCE($6::timestamptz, NOW()))`,
      [userId, figNumber, quantity, opt.price ?? null, opt.condition ?? 'N', opt.addedAt ?? null],
    );
  }
}

/**
 * The item count of a stock row as the server sees it since migration 0038
 * — the case distinction, asked in JavaScript.
 *
 * Replaces the `SELECT quantity FROM parts` of the assertions.
 * @param {import('./db').TestDb} db
 * @param {number} userId
 * @param {string} partNumber
 */
async function subsetOf(db, userId, partNumber, colorId = 0) {
  const row = await db.get(
    `SELECT CASE WHEN COALESCE(p.source,'set') = 'manual'
                 THEN COALESCE((SELECT SUM(a.quantity) FROM part_acquisitions a
                                 WHERE a.user_id = p.user_id
                                   AND a.part_number = p.part_number
                                   AND COALESCE(a.color_id,0) = COALESCE(p.color_id,0)), 0)
                 ELSE COALESCE(c.quantity, 1) END::int AS quantity
       FROM parts p
       LEFT JOIN set_parts_catalog c ON c.set_number = p.set_number
                                    AND c.part_number = p.part_number
                                    AND c.color_id = COALESCE(p.color_id,0)
      WHERE p.user_id=$1 AND p.part_number=$2 AND COALESCE(p.color_id,0)=$3`,
    [userId, partNumber, colorId],
  );
  return row ? Number(row.quantity) : null;
}

/**
 * A set in the catalog (migration 0105): name, year, theme and parts in rb_sets
 * (the theme via its name in rb_themes), minifigures and image in set_catalog.
 * Missing fields leave existing values alone. `herkunft` as in rb_sets
 * ('api' as default: that is how adding creates it).
 * @param {import('./db').TestDb} db
 * @param {string} setNumber
 * @param {{ name?: string, year?: number, theme?: string, pieces?: number, provenance?: string, minifigs?: number,
 *   image_url?: string | null, image_local?: string | null, brickset_id?: number | null }} [f]
 */
async function catalogSet(db, setNumber, f = {}) {
  /** @type {number | null} */
  let themeId = null;
  if (f.theme) {
    let h = 0;
    for (const ch of f.theme) h = (h * 31 + ch.charCodeAt(0)) % 90000;
    themeId = 900000 + h;
    await db.run('INSERT INTO rb_themes (id, name) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING', [themeId, f.theme]);
  }
  await db.run(
    `INSERT INTO rb_sets (set_num, name, year, theme_id, num_parts, source)
                VALUES (set_number_with_version($1), COALESCE($2, 'Set ' || set_number_with_version($1)), $3, $4, $5, $6)
                ON CONFLICT (set_num) DO UPDATE SET name = COALESCE($2, rb_sets.name),
                  year = COALESCE($3, rb_sets.year), theme_id = COALESCE($4, rb_sets.theme_id),
                  num_parts = COALESCE($5, rb_sets.num_parts), source = $6`,
    [setNumber, f.name ?? null, f.year ?? null, themeId, f.pieces ?? null, f.provenance ?? 'api'],
  );
  await db.run(
    `INSERT INTO set_catalog (set_number, minifigs, image_url, image_local, brickset_id)
                VALUES (set_number_with_version($1), $2, $3, $4, $5)
                ON CONFLICT (set_number) DO UPDATE SET minifigs = COALESCE($2, set_catalog.minifigs),
                  image_url = COALESCE($3, set_catalog.image_url), image_local = COALESCE($4, set_catalog.image_local),
                  brickset_id = COALESCE($5, set_catalog.brickset_id)`,
    [setNumber, f.minifigs ?? null, f.image_url ?? null, f.image_local ?? null, f.brickset_id ?? null],
  );
}

/**
 * A collection in which every view shows something: sets with theme, purchase price
 * (also 0 = gift), market price and history, parts in several colors
 * (black for the color dot in dark mode), minifigures and wishlist. For
 * layout, contrast and axe checks that would otherwise check empty lists.
 * @param {import('./db').TestDb} db
 * @param {number} uid
 */
async function patternCollection(db, uid) {
  const sets = [
    ['10294-1', 'Titanic', 'Icons / Modular Buildings Collection', 2021, 9090, 679.99, 'N', 712.4],
    ['75192-1', 'Millennium Falcon Ultimate Collector Series', 'Star Wars', 2017, 7541, 650, 'U', 801.5],
    ['10300-1', 'Back to the Future Time Machine', 'Icons', 2022, 1872, 0, 'N', 163.8],
    ['21318-1', 'Tree House', 'Ideas', 2019, 3036, 199.99, 'N', 186.2],
  ];
  for (const [
    nr,
    name,
    theme,
    year,
    parts,
    price,
    condition,
    market,
  ] of /** @type {[string, string, string, number, number, number, string, number][]} */ (sets)) {
    await catalogSet(db, nr, { name, year: year, theme: theme, pieces: parts, minifigs: 4 });
    await holdsSet(db, uid, nr, 1, { price, condition, addedAt: '2026-06-01T10:00:00Z' });
    await db.run(
      `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity, fetched_at)
                  VALUES ($1,$2,'EUR',$3,$4,$5,$4,12,NOW()) ON CONFLICT (set_number, condition, currency_code, source) DO UPDATE SET avg_price = $4, qty_avg_price = $4`,
      [nr, condition, market * 0.85, market, market * 1.2],
    );
    for (let tag = 60; tag >= 0; tag -= 3)
      await db.run(
        `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
                    VALUES ($1,$2,'EUR',$3,$3, NOW() - ($4 || ' days')::interval) ON CONFLICT DO NOTHING`,
        [
          nr,
          condition,
          Math.round(market * (0.9 + 0.1 * Math.sin(tag / 9) + (60 - tag) / 600) * 100) / 100,
          String(tag),
        ],
      );
  }
  await db.run(
    `INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, '10276-1', 'N') ON CONFLICT DO NOTHING`,
    [uid],
  );
  /** @type {[number, string, string][]} */
  const colors = [
    [0, 'Black', '05131D'],
    [4, 'Red', 'C91A09'],
    [1, 'Blue', '0055BF'],
    [15, 'White', 'FFFFFF'],
  ];
  for (const [id, name, rgb] of colors)
    await db.run(`INSERT INTO rb_colors (id, name, rgb, is_trans) VALUES ($1,$2,$3,'f') ON CONFLICT (id) DO NOTHING`, [
      id,
      name,
      rgb,
    ]);
  for (const [part, name] of [
    ['3001', 'Brick 2 x 4'],
    ['3020', 'Plate 2 x 4'],
    ['3023', 'Plate 1 x 2'],
  ]) {
    await db.run(
      `INSERT INTO part_catalog (part_number, part_name, category_name) VALUES ($1,$2,'Bricks') ON CONFLICT DO NOTHING`,
      [part, name],
    );
    for (const [id, fname, rgb] of colors) {
      await db.run(
        `INSERT INTO part_color_catalog (part_number, color_id, color_name, color_hex) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [part, id, fname, rgb],
      );
      await holdsPart(db, uid, part, { setNumber: '10294-1', colorId: id, quantity: 12 });
    }
  }
  await holdsPart(db, uid, '3001', { colorId: 0, quantity: 250, price: 0.12 });
  await db.run(
    `INSERT INTO minifigs_catalog (fig_number, fig_name) VALUES ('fig-000001', 'Marty McFly') ON CONFLICT DO NOTHING`,
  );
  await holdsMinifig(db, uid, 'fig-000001', { setNumber: '10300-1', quantity: 1 });
  await db.run(
    `INSERT INTO minifigs_catalog (fig_number, fig_name) VALUES ('fig-000002', 'Doc Brown') ON CONFLICT DO NOTHING`,
  );
  await holdsMinifig(db, uid, 'fig-000002', { quantity: 2, price: 4.5 });
  // Via the service: only it encrypts the number, as the database requires.
  await require(path.join(__dirname, '..', '..', 'dist', 'src', 'vouchers', 'repository', 'vouchers.js')).insertVoucher(
    db,
    uid,
    { number: '6123-4567-8901', pin: '4711', amount: 50, currency: 'EUR' },
  );
  await db.run(
    `INSERT INTO price_alerts (user_id, set_number, condition, direction, threshold, currency_code)
                VALUES ($1, '10276-1', 'N', 'below', 299, 'EUR') ON CONFLICT DO NOTHING`,
    [uid],
  );
  await db.run(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Regal Keller')`, [uid]);
}

/**
 * patternCollection plus a linked sub-account “<account>_kind” that holds a set
 * of the collection at a different price: household rows, owner and
 * “unlink” thus get into the measured views. startApp also deletes
 * accounts with the prefix “<account>_”.
 * @param {import('./db').TestDb} db
 * @param {number} uid
 */
async function patternHousehold(db, uid) {
  await patternCollection(db, uid);
  const { username } = await db.get('SELECT username FROM users WHERE id = $1', [uid]);
  const kind = `${username}_kind`;
  await db.run('DELETE FROM users WHERE username = $1', [kind]);
  const kid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
    VALUES ($1, $2, 'x', true, true) RETURNING id`,
      [kind, `${kind}@example.org`],
    )
  ).id;
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [uid, kid]);
  // A household has one currency: the child takes the main account's (account_currency()).
  await db.run(
    `INSERT INTO user_settings (user_id, key, value) SELECT $2, 'currency', account_currency($1)
     ON CONFLICT (user_id, key) DO UPDATE SET value = EXCLUDED.value`,
    [uid, kid],
  );
  await holdsSet(db, kid, '21318-1', 1, { price: 210, addedAt: '2026-06-02T10:00:00Z' });
  return kid;
}

/** A file of the inventory export whole, read in one transaction as the data export reads it (the
 * export streams through a cursor, which lives only inside a transaction).
 * @param {'partsCsvChunks' | 'minifigsCsvChunks'} which @param {number} uid @returns {Promise<string>} */
function inventoryCsv(which, uid) {
  const dist = (/** @type {string} */ rel) => require(path.join(__dirname, '..', '..', 'dist', rel));
  const { readTogether } = dist('src/infra/area.js');
  const { csvText } = dist('src/contract/csvFormat.js');
  const k = require('./sources').testContext('inventory');
  return readTogether(k, (/** @type {unknown} */ t) =>
    csvText(dist('src/inventory/inventoryExport.js')[which](t, uid)),
  );
}

/** A BrickLink key in the global settings: without one the set detail explains that no price alert can fire
 * instead of showing the alert's fields (routes/api/sets.ts, bricklink_access). */
async function bricklinkAccess() {
  await require('./sources')
    .buildAndRequire()('src/settings/settings.js')
    .setGlobalSetting('bricklink_consumer_key', 'ck');
}

/**
 * `n` sets with an image file of their own, newest first in the gallery: a phone's collection as large as a
 * collector's, so a benchmark decodes and scrolls real thumbnails instead of the same four rows. Needs a built dist/.
 * @param {import('./db').TestDb} db
 * @param {number} uid
 * @param {number} n
 */
async function largeCollection(db, uid, n) {
  const fs = require('node:fs/promises');
  const sharp = require('sharp');
  // Joined, so that the type check of the tests does not follow into the build output.
  const built = path.join(__dirname, '..', '..', 'dist', 'src');
  const { SET_IMAGES_DIR } = require(path.join(built, 'infra', 'appPaths.js'));
  const { previewFrom } = require(path.join(built, 'images', 'thumbs.js'));
  await fs.mkdir(SET_IMAGES_DIR, { recursive: true });
  const themes = ['City', 'Star Wars', 'Technic', 'Ideas', 'Icons'];
  /** @param {number} i */
  const one = async i => {
    const nr = `${900000 + i}-1`;
    // Noise over a tint: every file is different and compresses about as badly as a photo.
    const tint = { r: (i * 37) % 256, g: (i * 71) % 256, b: (i * 113) % 256 };
    const noise = { type: /** @type {const} */ ('gaussian'), mean: 128, sigma: 40 };
    await sharp({ create: { width: 600, height: 450, channels: 3, background: tint, noise } })
      .tint(tint)
      .jpeg({ quality: 80 })
      .toFile(path.join(SET_IMAGES_DIR, `${nr}.jpg`));
    const image = `/images/sets/${nr}.jpg`;
    if (!(await previewFrom(image))) throw new Error(`no preview for ${nr}`);
    await catalogSet(db, nr, {
      name: `Bench set ${String(i).padStart(4, '0')}`,
      year: 2000 + (i % 26),
      theme: themes[i % themes.length],
      pieces: 100 + i,
      image_local: image,
    });
    await holdsSet(db, uid, nr, 1, { price: 20 + (i % 200) });
  };
  // A few at a time: sharp works in threads, and one after the other the images would take minutes.
  for (let i = 1; i <= n; i += 8)
    await Promise.all(Array.from({ length: Math.min(8, n - i + 1) }, (_, k) => one(i + k)));
}

module.exports = {
  largeCollection,
  inventoryCsv,
  bricklinkAccess,
  catalogSet,
  patternCollection,
  patternHousehold,
  holdsSet,
  record,
  quantityOf,
  haltRow,
  holdsPart,
  holdsMinifig,
  subsetOf,
};
