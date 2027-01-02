/**
 * Every guest route of a share against the owner's data with marked values: storage location, account
 * and household names, a voucher, a price alert, purchase prices and purchase days. With and without the
 * owner's purchase prices, and for a share of one view only. What leaves is the projection
 * (src/shares/views/views.ts, viewsFinances.ts): no mark, no account or storage field, purchase figures null
 * without the owner's leave, 403 for a view the share leaves out, and no work queued for the owner.
 *
 * Counter-checks (measured 15.12.2026, each alone, then reverted):
 *   A  in src/shares/views/views.ts guestSetAcquisitions() without the check of showPurchasePrices → red:
 *      “without purchase prices …” (the purchase day 2026-03-04 leaves)
 *   B  in src/shares/views/viewsFinances.ts valued() sending the purchase rows regardless → red: the same test
 *      (acquisitions in /finances/sets)
 *   C  in guestPartRow() the row spread in (`...p`) → red: “without …” and “with purchase prices …”
 *      (the part list's storage field)
 *   D  in routes/api/shareGuest.ts /share/parts/stats behind guest() without its view → red: “a share of
 *      one view …” (200 instead of 403)
 *   F  in src/finances/calculation/valuation.ts rememberPricesForAccountBefore() without guestReading()
 *      → red: “no work queued for the owner” (a price_refresh job for the owner)
 *   G  guestSetDetail() without pnl_amount → red: “with purchase prices …” (undefined instead of -3898.63)
 *   H  (16.12.2026) guestSet() sending added_at through ifPrices() → red: “without purchase prices …” (the
 *      set list's and the detail's entry date null)
 *   I  guestValuationSets() sending added_at through ifPrices() → red: the same test (value table)
 *   J  isoTime() returning String(v) for a Date → red: the same test (“Mon Feb 03 2025 …” in the value
 *      table and the figures' set_added_at)
 *   K  (02.01.2027) heldSet() looking in the first 60 hits of a search → red: “a set whose number …” (404)
 *   Not red alone: guestWantedItem() without the sets check of `owned`, guestStats() counting unshared
 *   parts: the share proof's policies (migration 0156) already hide those rows; the projection keeps
 *   to the rule on its own as well.
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.APP_BASE_URL = 'http://localhost';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const { catalogSet, holdsSet, holdsPart, holdsMinifig } = require('../helpers/inventory');
const db = S.testData();

const { OWNER_PASSWORD, ownerHash, freshInviteLimit } = require('../helpers/share-owner');

const sent = mailFake();
const P = process.pid;
const SET = `9${P % 10000}1-1`;
const WANTED = `9${P % 10000}2-1`;
/** Values that are the owner's alone: none may reach a guest. */
const MARKS = {
  account: `gvowner${P}`,
  member: `gvmember${P}`,
  storage: `Kellerfach${P}`,
  voucher: `77${P}`,
  alert: '9876.54',
};
/** The day the owner entered the set (sets.added_at): no purchase date, so the guest sees it as the owner does. */
const ADDED = '2025-02-03';
/** Purchase prices and their day: only with the owner's leave. */
const PURCHASE = { set: '4711.13', part: '3333.71', fig: '2222.19', day: '2026-03-04' };
/** Fields that name an account, a storage location or a version: never in a guest's answer. */
const FORBIDDEN = new Set(['user_id', 'owner_user_id', 'owner_ids', 'owners', 'storage', 'storage_id', 'alarm']);
/** Fields that only purchase prices fill. */
const PRICE_FIELDS = new Set([
  'purchase_price',
  'purchase_total',
  'avg_purchase_price',
  'max_purchase_price',
  'unit_price',
  'last_purchase',
  'pnl_percent',
  'pnl_amount',
  'cost_basis',
  'total_paid',
  'tile_pnl_pct',
  'reference_line',
]);

/** Every guest read, with the view that guards it. */
const ROUTES = [
  ['sets', '/api/v2/share/sets?page=1&page_size=60'],
  ['sets', '/api/v2/share/stats'],
  ['sets', `/api/v2/share/sets/${SET}`],
  ['sets', `/api/v2/share/sets/${SET}/acquisitions`],
  ['sets', `/api/v2/share/sets/${SET}/price-history`],
  ['parts', '/api/v2/share/parts?with_sets=1'],
  ['parts', '/api/v2/share/parts?exclude_manual=1&page=1&page_size=100'],
  ['parts', '/api/v2/share/parts/stats'],
  ['parts', '/api/v2/share/parts/colors'],
  ['parts', '/api/v2/share/parts/categories'],
  ['parts', '/api/v2/share/parts/manual'],
  ['parts', '/api/v2/share/parts/3001gv/0'],
  ['minifigs', '/api/v2/share/minifigs'],
  ['minifigs', '/api/v2/share/minifigs?source=set&page=1&page_size=60'],
  ['minifigs', '/api/v2/share/minifigs/stats'],
  ['minifigs', '/api/v2/share/minifigs/manual'],
  ['minifigs', '/api/v2/share/minifigs/gv001'],
  ['wanted', '/api/v2/share/wanted?condition=N&sort=price_desc'],
  ['wanted', `/api/v2/share/wanted/${SET}`],
  ['finances', '/api/v2/share/finances'],
  ['finances', '/api/v2/share/finances/sets'],
  ['finances', '/api/v2/share/finances/parts'],
  ['finances', '/api/v2/share/finances/minifigs'],
  ['finances', '/api/v2/share/finances/overview?period=max'],
];

/** Every key with its value, through objects and arrays.
 * @param {unknown} v @returns {Generator<[string, unknown, string]>} */
function* entries(v, at = '') {
  if (Array.isArray(v)) for (const [i, x] of v.entries()) yield* entries(x, `${at}[${i}]`);
  else if (v && typeof v === 'object')
    for (const [k, x] of Object.entries(v)) {
      yield [k, x, `${at}.${k}`];
      yield* entries(x, `${at}.${k}`);
    }
}

test("a guest reads the owner's views and nothing else", { concurrency: 1, timeout: 180_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[MARKS.account, MARKS.member]]);
  const owner = (
    await db.get(`INSERT INTO users (username, email, password_hash) VALUES ($1, $2, $3) RETURNING id`, [
      MARKS.account,
      `${MARKS.account}@example.org`,
      await ownerHash(),
    ])
  ).id;
  const member = (
    await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [MARKS.member])
  ).id;
  await db.run('INSERT INTO account_links (main_user_id, sub_user_id) VALUES ($1, $2)', [owner, member]);
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'EUR')`, [owner]);
  const { id: storage } = await db.get(`INSERT INTO storage_locations (user_id, name) VALUES ($1, $2) RETURNING id`, [
    owner,
    MARKS.storage,
  ]);
  await catalogSet(db, SET, { name: 'Gastset', year: 2024, theme: 'Probe', pieces: 99, minifigs: 1 });
  await holdsSet(db, owner, SET, 1, { price: Number(PURCHASE.set), addedAt: `${PURCHASE.day}T10:00:00Z` });
  await holdsSet(db, member, SET, 1, { price: 1 });
  await db.run('UPDATE sets SET added_at = $3 WHERE user_id = $1 AND set_number = $2', [
    owner,
    SET,
    `${ADDED}T09:00:00Z`,
  ]);
  await db.run('UPDATE sets SET storage_id = $2 WHERE user_id = $1', [owner, storage]);
  await db.run(
    `INSERT INTO price_cache (set_number, condition, currency_code, min_price, avg_price, max_price, qty_avg_price, total_quantity, fetched_at)
     VALUES ($1, 'N', 'EUR', 700, 812.5, 900, 812.5, 3, NOW()) ON CONFLICT (set_number, condition, currency_code, source) DO UPDATE SET avg_price = 812.5`,
    [SET],
  );
  await db.run(
    `INSERT INTO price_history (set_number, condition, currency_code, avg_price, qty_avg_price, recorded_at)
     VALUES ($1, 'N', 'EUR', 800, 800, NOW() - interval '9 days'), ($1, 'N', 'EUR', 812.5, 812.5, NOW()) ON CONFLICT DO NOTHING`,
    [SET],
  );
  await holdsPart(db, owner, '3001gv', { setNumber: SET, quantity: 3, storageId: storage });
  await holdsPart(db, owner, '3001gv', {
    quantity: 5,
    price: Number(PURCHASE.part),
    addedAt: `${PURCHASE.day}T10:00:00Z`,
  });
  await holdsMinifig(db, owner, 'gv001', { setNumber: SET, storageId: storage });
  await holdsMinifig(db, owner, 'gv001', {
    quantity: 1,
    price: Number(PURCHASE.fig),
    addedAt: `${PURCHASE.day}T10:00:00Z`,
  });
  await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, $2, 'N'), ($1, $3, 'N')`, [
    owner,
    SET,
    WANTED,
  ]);
  await db.run(
    `INSERT INTO price_alerts (user_id, set_number, condition, direction, threshold, currency_code)
     VALUES ($1, $2, 'N', 'below', $3, 'EUR')`,
    [owner, WANTED, MARKS.alert],
  );
  // The number is stored encrypted; its search column carries it in plain text.
  await db.run(
    `INSERT INTO vouchers (user_id, number, number_search, amount, currency) VALUES ($1, $2, $3, 25, 'EUR')`,
    [owner, `v2:${MARKS.voucher}`, MARKS.voucher],
  );
  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    await leaveMail();
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[owner, member]]).catch(() => {});
    for (const tab of ['price_cache', 'price_history', 'set_parts', 'set_minifigs'])
      await db.run(`DELETE FROM ${tab} WHERE set_number = $1`, [SET]).catch(() => {});
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);

  const ownerSrv = testServer(_req, { session: { userId: owner }, t });
  const guestSrv = testServer(_req, { t });
  /** @param {string} base @param {string} method @param {string} url @param {unknown} [body] */
  const call = async (base, method, url, body, headers = {}) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: r.status, text: await r.text() };
  };
  let n = 0;
  /** A share of `views`, opened and confirmed as the app does; every read of it, answer by answer.
   * @param {string[]} views
   * @param {boolean} prices
   */
  const readAll = async (views, prices) => {
    const email = `gv${P}_${++n}@example.org`;
    await freshInviteLimit(db);
    const created = await call(ownerSrv.base, 'POST', '/api/v2/shares', {
      password: OWNER_PASSWORD,
      email,
      invitee_name: 'Oma',
      owner_name: 'Lukas',
      views,
      show_purchase_prices: prices,
    });
    assert.equal(created.status, 200, created.text);
    const token = /\/share#t=([A-Za-z0-9_-]{43})/.exec(sent.find(m => m.to === email).text)[1];
    assert.equal((await call(guestSrv.base, 'POST', '/api/v2/share/open', { token })).status, 200);
    const code = /\b(\d{8})\b/.exec([...sent].reverse().find(m => m.to === email && !/share#t=/.test(m.text)).text)[1];
    const confirmed = await call(guestSrv.base, 'POST', '/api/v2/share/confirm', { token, code, client: 'app' });
    assert.equal(confirmed.status, 200, confirmed.text);
    const auth = { authorization: `Share ${JSON.parse(confirmed.text).guest_token}` };
    const out = [];
    for (const [view, url] of [['', '/api/v2/share/info'], ...ROUTES]) {
      await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);
      out.push({ view, url, ...(await call(guestSrv.base, 'GET', url, undefined, auth)) });
    }
    return out;
  };
  /** Marks, forbidden fields and (without prices) filled purchase fields of the answers.
   * @param {{ status: number; text: string; view: string; url: string; }[]} answers
   * @param {boolean} prices
   */
  const leaks = (answers, prices) => {
    const found = [];
    for (const a of answers) {
      for (const [name, mark] of Object.entries(MARKS)) if (a.text.includes(mark)) found.push(`${a.url}: ${name}`);
      if (!prices)
        for (const [name, mark] of Object.entries(PURCHASE))
          if (a.text.includes(mark)) found.push(`${a.url}: purchase ${name}`);
      for (const [k, v, at] of entries(JSON.parse(a.text))) {
        if (FORBIDDEN.has(k)) found.push(`${a.url}: ${at}`);
        if (prices) continue;
        if (PRICE_FIELDS.has(k) && v !== null) found.push(`${a.url}: ${at} = ${JSON.stringify(v)}`);
        if (k === 'acquisitions' && Array.isArray(v) && v.length) found.push(`${a.url}: ${at} has rows`);
        if (k === 'purchase' && v !== null) found.push(`${a.url}: ${at} = ${v}`);
      }
    }
    return found;
  };
  const jobs = () =>
    db.get(`SELECT count(*)::int AS n FROM jobs WHERE user_id = $1 AND type = 'price_refresh'`, [owner]);

  await t.test('without purchase prices: every view answers, nothing of the owner leaves', async () => {
    const answers = await readAll(['sets', 'parts', 'minifigs', 'wanted', 'finances'], false);
    assert.deepEqual(
      answers.filter(a => a.status !== 200).map(a => `${a.url} ${a.status} ${a.text.slice(0, 200)}`),
      [],
    );
    assert.deepEqual(leaks(answers, false), []);
    // The lists are filled, so the checks above saw the fields.
    /** @param {string} url */
    const body = url => JSON.parse(answers.find(a => a.url === url)?.text ?? '{}');
    assert.equal(body('/api/v2/share/sets?page=1&page_size=60').sets.length, 1);
    assert.equal(body('/api/v2/share/parts/manual').parts.length, 1);
    assert.equal(body('/api/v2/share/minifigs/manual').figs.length, 1);
    assert.equal(body('/api/v2/share/finances/sets').sets[0].value_total, 812.5);
    const wanted = body('/api/v2/share/wanted?condition=N&sort=price_desc').items;
    assert.deepEqual(
      wanted.map((/** @type {{ owned: unknown, set_number: unknown }} */ i) => [i.set_number, i.owned]).sort(),
      [
        [SET, true],
        [WANTED, false],
      ],
    );
    assert.equal(body(`/api/v2/share/sets/${SET}/acquisitions`).acquisitions.length, 0);
    // The entry date stands where the owner sees it, purchase prices or not.
    const added = [
      body('/api/v2/share/sets?page=1&page_size=60').sets[0].added_at,
      body(`/api/v2/share/sets/${SET}`).set.added_at,
      body('/api/v2/share/finances/sets').sets[0].added_at,
      body('/api/v2/share/minifigs?source=set&page=1&page_size=60').figs.find(
        (/** @type {{ set_number: string; }} */ f) => f.set_number === SET,
      )?.set_added_at,
    ];
    // As the owner's answers send it (JSON of a Date): the app parses ISO 8601 only.
    assert.deepEqual(
      added.map(a => (typeof a === 'string' && /^\d{4}-\d\d-\d\dT/.test(a) ? a.slice(0, 10) : a)),
      [ADDED, ADDED, ADDED, ADDED],
    );
  });

  await t.test('with purchase prices: the purchases show, still nothing else of the owner', async () => {
    const answers = await readAll(['sets', 'parts', 'minifigs', 'wanted', 'finances'], true);
    assert.deepEqual(
      answers.filter(a => a.status !== 200).map(a => a.url),
      [],
    );
    assert.deepEqual(leaks(answers, true), []);
    const all = answers.map(a => a.text).join('\n');
    for (const [name, mark] of Object.entries(PURCHASE)) assert.ok(all.includes(mark), `purchase ${name} missing`);
    // The owner's gain tile reads market minus purchase price; the guest's app draws the same tile.
    const detail = JSON.parse(answers.find(a => a.url === `/api/v2/share/sets/${SET}`)?.text ?? '{}');
    assert.equal(detail.pnl_amount, 812.5 - Number(PURCHASE.set));
  });

  await t.test('a share of one view: the others answer 403, the counters and the wanted list keep to it', async () => {
    const answers = await readAll(['wanted'], false);
    for (const a of answers) {
      const expected = a.view === '' || a.view === 'wanted' ? 200 : 403;
      assert.equal(a.status, expected, `${a.url}: ${a.text.slice(0, 200)}`);
      if (expected === 403) assert.equal(JSON.parse(a.text).code, 'share_view_not_allowed', a.url);
    }
    const wanted = JSON.parse(answers.find(a => a.url.startsWith('/api/v2/share/wanted?'))?.text ?? '{}');
    assert.deepEqual(
      wanted.items.map((/** @type {{ owned: unknown, set_number: unknown }} */ i) => [i.set_number, i.owned]).sort(),
      [
        [SET, false],
        [WANTED, false],
      ].sort(),
      'whether the owner holds a set only where the share shows his sets',
    );
    const sets = await readAll(['sets'], false);
    const stats = JSON.parse(sets.find(a => a.url === '/api/v2/share/stats')?.text ?? '{}').stats;
    assert.deepEqual([stats.total_sets, stats.total_parts, stats.manual_parts, stats.total_minifigs], [1, 0, 0, 0]);
  });

  await t.test('no work queued for the owner', async () => {
    await db.run(`DELETE FROM jobs WHERE user_id = $1`, [owner]);
    const before = (await jobs()).n;
    await readAll(['finances'], false);
    assert.equal((await jobs()).n, before, 'a guest read queued a price job');
  });

  await t.test('a set whose number stands in more than a page of others still opens', async () => {
    for (let i = 10; i < 71; i++) {
      await catalogSet(db, `${SET}${i}`, { name: 'Nachbar', year: 2024, theme: 'Probe', pieces: 1, minifigs: 0 });
      await holdsSet(db, owner, `${SET}${i}`, 1);
    }
    for (const a of (await readAll(['sets'], false)).filter(x => x.view === 'sets')) assert.equal(a.status, 200, a.url);
  });
});
