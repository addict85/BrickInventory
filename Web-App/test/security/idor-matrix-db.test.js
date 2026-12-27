/**
 * IDOR matrix, generated from the contract (src/contract): every route with a path parameter is called by
 * another household with the victim's object in the path (`:id`, `:setNumber`, `:figNumber`,
 * `:partNumber/:colorId`, `:tokenId`, `:sessionId`, `:jobId` …) and must answer 403 or 404, never with the
 * victim's data, and none of the victim's rows may change. The files under /data, outside the contract,
 * come from the app's routers. A route that cannot answer 403/404 by design stands in EXCEPTIONS with its
 * reason; a test keeps that list from going stale in both directions.
 *
 * Counter-checks (measured 22.11.2026 on the router-walking version, each on its own):
 *   A  in deleteVoucher() `user_id = $2` replaced by `$2::int > 0` and row security on `vouchers` off in the
 *      test copy → red: “403 or 404 …” (DELETE /vouchers/:id 200) and “none of the victim's rows changes”
 *   B  in routes/dataFiles.ts the seesAccount() check removed → red: “403 or 404 …”
 *      (GET /data/uploads/<victim>/… 200) and “no response carries the victim's data”
 * Counter-checks (planned, verify in test phase):
 *   C  readSet() in src/sets reading by set number without the account's scope → red: “403 or 404 …”
 *      (GET /api/v2/sets/:setNumber 200 with the victim's set)
 *   D  setAcquisitionsForSet() without the scope → red: “own-view routes answer as for an object nobody
 *      holds” (the victim's purchase in the list)
 *   E  a new route with a path parameter whose value the matrix does not know → red: “every parameter of
 *      the contract has a value”
 *   F  an exception for a route that now answers 404 (or a key that left the contract) → red: “the
 *      exceptions are not stale”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_CERT = fs.mkdtempSync(path.join(os.tmpdir(), 'idor-'));
fs.writeFileSync(path.join(ROOT_CERT, 'package.json'), '{}');
process.env.APP_ROOT = ROOT_CERT;
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.APP_BASE_URL = 'http://localhost';

const S = require('../helpers/sources');
const { catalogSet } = require('../helpers/inventory');
const { example } = require('../helpers/contract-example');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const { mailFake } = require('../helpers/mail-fake');
mailFake();
const db = S.testData();
const bcrypt = require('bcryptjs');
const auth = _req('src/account/deviceAuth/deviceToken.js');
const { CONTRACT } = _req('src/contract/index.js');

const MARK = `IDOR${process.pid}`;
const VICTIM = `idor_opfer_${process.pid}`,
  FOREIGN = `idor_fremd_${process.pid}`,
  PASS = 'Idor-Passwort-1!';
/** The victim's objects, and catalog rows of the same kind nobody holds (`…_NOBODY`). */
const SET = '99281-1',
  SET_TRASHED = '99282-1',
  SET_NOBODY = '99283-1',
  PART = '3001ik',
  PART_NOBODY = '3002ik',
  COLOR = 5,
  FIGURE = 'ik0001',
  FIGURE_NOBODY = 'ik0002';
const VOUCHER = '5045076374450029876';
const NOBODY_ID = '2000000000';

/** The guest area knows no account: a guest reaches the owner's rows only through its share's proof. */
const GUEST_AREA = 'guest area, no account session; other shares in test/shares/guest-instructions-db and shares-db';

/**
 * Routes that cannot answer 403/404 to another household, each with its reason.
 * - own-view: answers the caller's own (empty) view or public catalog data; checked to answer exactly as for
 *   an object of the same kind nobody holds, so the victim's object stays invisible.
 * - caller-owned: creates or changes only the caller's own rows; checked by “none of the victim's rows changes”.
 * - no-object: no account's object fits the parameter, or the area has its own matrix; not called here.
 * @type {Record<string, { kind: 'own-view' | 'caller-owned' | 'no-object', why: string }>}
 */
const EXCEPTIONS = {
  'GET /api/v2/catalog/sets/:setNumber': { kind: 'own-view', why: 'catalog data, the same for every account' },
  'GET /api/v2/sets/info/:setNumber': { kind: 'own-view', why: 'catalog facts plus the caller’s own holding' },
  'GET /api/v2/sets/exists/:setNumber': { kind: 'own-view', why: 'whether the caller’s own scope holds the set' },
  'GET /api/v2/sets/:setNumber/parts-list': { kind: 'own-view', why: 'the catalog inventory of the set' },
  'GET /api/v2/sets/:setNumber/minifigs-list': { kind: 'own-view', why: 'the catalog figures of the set' },
  'GET /api/v2/sets/:setNumber/missing-parts': {
    kind: 'own-view',
    why: 'the list of a set in the caller’s write scope, else an empty one',
  },
  'GET /api/v2/sets/:setNumber/alert': { kind: 'own-view', why: 'the caller’s own price alerts for the number' },
  // Caller-owned: the PUT above made the caller's own alert for the number, which this removes again.
  'DELETE /api/v2/sets/:setNumber/alert': { kind: 'caller-owned', why: 'removes only the caller’s own alerts' },
  'GET /api/v2/sets/:setNumber/acquisitions': { kind: 'own-view', why: 'purchases in the caller’s scope' },
  'GET /api/v2/sets/:setNumber/price-history': { kind: 'own-view', why: 'market prices and the caller’s purchases' },
  'GET /api/v2/sets/:setNumber/instructions/fetch': { kind: 'own-view', why: 'state of the catalog download' },
  'GET /api/v2/parts/:partNumber/:colorId/acquisitions': { kind: 'own-view', why: 'purchases in the caller’s scope' },
  'GET /api/v2/parts/:partNumber/:colorId/price-history': { kind: 'own-view', why: 'market prices, own purchases' },
  'GET /api/v2/parts/:partNumber/:colorId/sets': { kind: 'own-view', why: 'catalog sets with the part' },
  'GET /api/v2/minifigs/:figNumber/acquisitions': { kind: 'own-view', why: 'purchases in the caller’s scope' },
  'GET /api/v2/minifigs/:figNumber/price-history': { kind: 'own-view', why: 'market prices, own purchases' },
  'GET /api/v2/minifigs/:figNumber/parts': { kind: 'own-view', why: 'the catalog parts of the figure' },
  'GET /api/v2/minifigs/:figNumber/sets': { kind: 'own-view', why: 'catalog sets with the figure' },
  'GET /api/v2/wanted/:setNumber/prices': { kind: 'own-view', why: 'market prices of a catalog set' },
  'DELETE /api/v2/settings/sessions/:sessionId': { kind: 'own-view', why: 'ends only own sessions (deleted: 0)' },
  'DELETE /api/v2/auth/passkeys/:id': { kind: 'own-view', why: 'deletes only own passkeys (deleted: 0)' },
  'DELETE /api/v2/settings/tokens/:tokenId': { kind: 'own-view', why: 'revokes only own tokens (deleted: 0)' },
  'DELETE /api/v2/wanted/:setNumber/:condition': { kind: 'own-view', why: 'removes only own wishes (deleted: 0)' },
  'PUT /api/v2/sets/:setNumber/storage': { kind: 'own-view', why: 'moves only own sets (changed: 0)' },
  'PUT /api/v2/parts/:partNumber/:colorId/storage': { kind: 'own-view', why: 'moves only own parts (changed: 0)' },
  'PUT /api/v2/minifigs/:figNumber/storage': { kind: 'own-view', why: 'moves only own figures (changed: 0)' },
  'PUT /api/v2/sets/:setNumber/alert': { kind: 'caller-owned', why: 'an alert belongs to the caller, any set' },
  'GET /api/v2/sets/barcode/:barcode': { kind: 'no-object', why: 'a barcode names a catalog set, no account row' },
  'POST /api/v2/sets/:setNumber/instructions/upload': {
    kind: 'no-object',
    why: 'multipart upload of the caller’s own file; ownership in test/security/upload-*-db.test.js',
  },
  'GET /api/v2/share/sets/:setNumber': { kind: 'no-object', why: GUEST_AREA },
  'GET /api/v2/share/sets/:setNumber/acquisitions': { kind: 'no-object', why: GUEST_AREA },
  'GET /api/v2/share/sets/:setNumber/price-history': { kind: 'no-object', why: GUEST_AREA },
  'GET /api/v2/share/sets/:setNumber/instructions/:id': { kind: 'no-object', why: GUEST_AREA },
  'GET /api/v2/share/sets/:setNumber/uploads/:id': { kind: 'no-object', why: GUEST_AREA },
  'GET /api/v2/share/minifigs/:figNumber': { kind: 'no-object', why: GUEST_AREA },
  'GET /api/v2/share/parts/:partNumber/:colorId': { kind: 'no-object', why: GUEST_AREA },
  'GET /api/v2/share/wanted/:setNumber': { kind: 'no-object', why: GUEST_AREA },
};

/** An express router's stack, as far as the walk reads it.
 * @typedef {{ stack: { route?: { path: string, methods: object }, handle?: Layered & { prefix?: string } }[] }} Layered */

/** Method and full path of every route of the app, with the router's mount prefix.
 * @param {{ router: Layered }} app
 */
function routesOf(app) {
  /** @type {string[][]} */
  const out = [];
  /** @param {string} prefix
   * @param {Layered} r
   */
  const walk = (r, prefix) => {
    for (const l of r.stack) {
      if (l.route) for (const m of Object.keys(l.route.methods)) out.push([m.toUpperCase(), prefix + l.route.path]);
      else if (l.handle?.stack) walk(l.handle, l.handle.prefix ?? prefix);
    }
  };
  walk(app.router, '');
  return out;
}

/** @param {string} key */
const paramsOf = key => [...key.matchAll(/:(\w+)/g)].map(m => m[1]);

test('IDOR: objects of another household give 403/404 on every route of the contract', {
  concurrency: 1,
  timeout: 300_000,
}, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[VICTIM, FOREIGN]]);
  const hash = await bcrypt.hash(PASS, 4);
  /** @param {string} n */
  const create = async n =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
         VALUES ($1, $1 || '@example.org', $2, false, true, true) RETURNING id`,
        [n, hash],
      )
    ).id;
  const victim = await create(VICTIM),
    foreign = await create(FOREIGN);
  for (const k of [victim, foreign])
    await db.run(
      `INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', 'EUR')
       ON CONFLICT (user_id, key) DO UPDATE SET value = 'EUR'`,
      [k],
    );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[victim, foreign]]).catch(() => {});
    await db
      .run('DELETE FROM set_catalog WHERE set_number = ANY($1)', [[SET, SET_TRASHED, SET_NOBODY]])
      .catch(() => {});
    await db.run('DELETE FROM part_color_catalog WHERE part_number = ANY($1)', [[PART, PART_NOBODY]]).catch(() => {});
    await db.run('DELETE FROM part_catalog WHERE part_number = ANY($1)', [[PART, PART_NOBODY]]).catch(() => {});
    await db.run('DELETE FROM minifigs_catalog WHERE fig_number = ANY($1)', [[FIGURE, FIGURE_NOBODY]]).catch(() => {});
    await db.pool.end().catch(() => {});
    fs.rmSync(ROOT_CERT, { recursive: true, force: true });
  });
  for (const s of [SET, SET_TRASHED, SET_NOBODY])
    await catalogSet(db, s, { name: 'Idorprobe', year: 2024, theme: 'Test', pieces: 10 });
  for (const p of [PART, PART_NOBODY]) {
    await db.run(`INSERT INTO part_catalog (part_number, part_name) VALUES ($1, 'Stein') ON CONFLICT DO NOTHING`, [p]);
    await db.run(
      `INSERT INTO part_color_catalog (part_number, color_id, color_name, color_hex) VALUES ($1, $2, 'Rot', 'C91A09')
       ON CONFLICT DO NOTHING`,
      [p, COLOR],
    );
  }
  for (const f of [FIGURE, FIGURE_NOBODY])
    await db.run(`INSERT INTO minifigs_catalog (fig_number, fig_name) VALUES ($1, 'Figur') ON CONFLICT DO NOTHING`, [
      f,
    ]);

  /** @type {Record<string, unknown>} */
  const session = {};
  /** @param {number} uid */
  const as = uid => {
    for (const k of Object.keys(session)) delete session[k];
    Object.assign(session, { userId: uid, username: uid === victim ? VICTIM : FOREIGN, isAdmin: false });
  };
  const { app, base } = testServer(_req, { session, t });
  /** @param {string} method @param {string} route @param {unknown} [body] */
  const callFn = async (method, route, body) => {
    const r = await fetch(base + route, {
      method: method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    }).catch(e => ({ status: 0, text: async () => String(e?.name) }));
    return { status: r.status, text: await r.text() };
  };
  /** @param {string} method @param {string} route @param {unknown} [body] */
  const ok = async (method, route, body) => {
    const r = await callFn(method, route, body);
    assert.equal(r.status, 200, `${method} ${route}: ${r.text.slice(0, 300)}`);
    return JSON.parse(r.text);
  };

  // Switched off, the balance lookup refuses before it looks at the owner; the matrix needs the owner check.
  await db.run(`INSERT INTO global_settings (key, value) VALUES ('gift_card_balance_lookup', '1')
                ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);

  // ── What the victim owns, created through the API where it can be ──────────
  as(victim);
  const location = (await ok('POST', '/api/v2/storage/locations', { name: `Ort ${MARK}` })).location.id;
  await ok('POST', '/api/v2/sets', { set_number: SET, quantity: 1, purchase_price: 12.34, condition: 'N' });
  await ok('POST', '/api/v2/parts', {
    part_number: PART,
    color_id: COLOR,
    color_name: 'Rot',
    quantity: 3,
    condition: 'N',
  });
  await ok('POST', '/api/v2/minifigs', { fig_number: FIGURE, quantity: 1, unit_price: 4, condition: 'N' });
  const voucher = (await ok('POST', '/api/v2/vouchers', { number: VOUCHER, pin: '4711', amount: 50, currency: 'CHF' }))
    .voucher.id;
  /** @param {string} sql */
  const id1 = sql => db.get(sql, [victim]).then(row => row.id);
  const setAcq = await id1('SELECT id FROM set_acquisitions WHERE user_id = $1');
  const partAcq = await id1('SELECT id FROM part_acquisitions WHERE user_id = $1');
  const figAcq = await id1('SELECT id FROM minifig_acquisitions WHERE user_id = $1');
  const instruction = (
    await db.get(
      `INSERT INTO instructions (user_id, set_number, url, description, local_path)
       VALUES ($1, $2, 'https://example.org/a.pdf', $3, $4) RETURNING id`,
      [victim, SET, `Anleitung ${MARK}`, `/data/instructions/${SET}_1.pdf`],
    )
  ).id;
  await ok('POST', '/api/v2/sets', { set_number: SET_TRASHED, quantity: 1, condition: 'N' });
  await ok('DELETE', `/api/v2/sets/${SET_TRASHED}`);
  const trash = await id1('SELECT id FROM trash WHERE user_id = $1');
  await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, $2, 'N')`, [victim, SET]);
  const token = await auth.createToken(victim, `Gerät ${MARK}`, true);
  const nonce = `idor${process.pid}${Date.now()}`;
  const qr = (
    await db.get(
      `INSERT INTO qr_login_tokens (token, user_id, expires_at, pickup_code, code_hash, device)
       VALUES ($1, $2, NOW() + INTERVAL '5 minutes', $3, 'x', $4) RETURNING id`,
      [auth.tokenDigest(nonce), victim, `abh${process.pid}`, `Gerät ${MARK}`],
    )
  ).id;
  const passkey = (
    await db.get(
      `INSERT INTO passkeys (user_id, credential_id, public_key, name) VALUES ($1, $2, '\\x00', $3) RETURNING id`,
      [victim, `idor-cred-${process.pid}`, `Schlüssel ${MARK}`],
    )
  ).id;
  const share = (
    await db.get(
      `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
       VALUES ($1, 'gast@example.org', 'Oma', 'Opfer', ARRAY['sets'], $2) RETURNING id`,
      [victim, crypto.randomBytes(32).toString('hex')],
    )
  ).id;
  // A browser session of the victim apart from the test server's own row.
  const victimSid = crypto.createHash('sha256').update(`idor-session-${process.pid}`).digest('hex');
  await db.run(
    `INSERT INTO user_sessions (sid, sess, expire) VALUES ($1, $2, now() + interval '1 day')
     ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess`,
    [victimSid, JSON.stringify({ cookie: {}, userId: victim })],
  );
  const victimSession = crypto.createHash('sha256').update(`session-list:${victimSid}`).digest('hex').slice(0, 32);
  const file = path.join(ROOT_CERT, 'data', 'uploads', String(victim));
  fs.mkdirSync(file, { recursive: true });
  fs.writeFileSync(path.join(file, 'rechnung.pdf'), `Rechnung ${MARK}`);
  fs.mkdirSync(path.join(ROOT_CERT, 'data', 'instructions'), { recursive: true });
  fs.writeFileSync(path.join(ROOT_CERT, 'data', 'instructions', `${SET}_1.pdf`), `Anleitung ${MARK}`);

  // The victim reaches its own objects with the same values: the matrix hits real rows.
  for (const own of [
    `/api/v2/sets/${SET}`,
    `/api/v2/minifigs/${FIGURE}/acquisitions`,
    `/api/v2/auth/qr-pairing/${qr}`,
    `/data/uploads/${victim}/rechnung.pdf`,
    `/data/instructions/${SET}_1.pdf`,
  ])
    assert.equal((await callFn('GET', own)).status, 200, own);

  const columns = await db.all(`SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND column_name IN ('user_id', 'owner_user_id', 'main_user_id', 'sub_user_id')`);
  const holding = async () => {
    /** @type {Record<string, string[]>} */
    const out = {
      users: (await db.all('SELECT * FROM users WHERE id = $1', [victim])).map(row => JSON.stringify(row)),
      session: (await db.all('SELECT sid FROM user_sessions WHERE sid = $1', [victimSid])).map(r => r.sid),
    };
    // The test server's own session row moves its expiry with every request; the request budget is emptied
    // by the matrix itself before every route.
    for (const { table_name: tab, column_name: sp } of columns.filter(
      c => c.table_name !== 'user_sessions' && c.table_name !== 'api_budget',
    ))
      out[`${tab}.${sp}`] = (await db.all(`SELECT * FROM "${tab}" WHERE "${sp}" = $1`, [victim]))
        .map(row => JSON.stringify(row))
        .sort();
    return out;
  };
  const prior = await holding();

  // ── The victim's value and a value nobody holds, per parameter ───────────
  /** The victim's id behind `:id`, by the route's area. @param {string} key */
  const idFor = key =>
    key.includes('/acquisitions/')
      ? key.includes('/parts/')
        ? partAcq
        : key.includes('/minifigs/')
          ? figAcq
          : setAcq
      : key.includes('/instructions/') || key.includes('/uploads/')
        ? instruction
        : key.includes('/storage/locations/')
          ? location
          : key.includes('/vouchers/')
            ? voucher
            : key.includes('/trash/')
              ? trash
              : key.includes('/qr-pairing/')
                ? qr
                : key.includes('/passkeys/')
                  ? passkey
                  : key.includes('/shares/')
                    ? share
                    : key.includes('/auth/users/')
                      ? victim
                      : key.includes('/job-queue/')
                        ? 1
                        : undefined;
  /** @type {Record<string, (key: string) => unknown>} */
  const VICTIM_VALUE = {
    id: idFor,
    setNumber: () => SET,
    figNumber: () => FIGURE,
    partNumber: () => PART,
    colorId: () => COLOR,
    condition: () => 'N',
    tokenId: () => auth.tokenDigest(token).slice(0, 16),
    sessionId: () => victimSession,
    jobId: () => '1700000000000-abcd',
    kind: () => 'x',
    barcode: () => '4006381333931',
  };
  /** @type {Record<string, unknown>} */
  const NOBODY_VALUE = {
    id: NOBODY_ID,
    setNumber: SET_NOBODY,
    figNumber: FIGURE_NOBODY,
    partNumber: PART_NOBODY,
    colorId: COLOR,
    condition: 'N',
    tokenId: 'f'.repeat(16),
    sessionId: 'f'.repeat(32),
    jobId: '1700000000000-zzzz',
    kind: 'x',
    barcode: '4006381333931',
  };
  /** @param {string} key @param {(name: string) => unknown} value */
  const fill = (key, value) =>
    key
      .split(' ')[1]
      .replace(/:(\w+)/g, (/** @type {string} */ _, /** @type {string} */ n) => encodeURIComponent(String(value(n))));
  /** The answer for the object nobody holds, written with the victim's values, so the two compare as text.
   * @param {string} text */
  const asVictim = text =>
    text
      .replaceAll(SET_NOBODY, SET)
      .replaceAll(FIGURE_NOBODY, FIGURE)
      .replaceAll(PART_NOBODY, PART)
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, 'TIME')
      .replace(/"request_id":"[^"]*"/g, '"request_id":"ID"');

  /** Fields with a format the smallest sample misses (`nonce`: six digits of a QR pairing, `threshold` above 0).
   * @param {string | number} k */
  const sampleValue = k =>
    ({ password: PASS, admin_password: PASS, name: 'Name des Fremden', nonce: '123456', threshold: 100 })[k];
  const keys = Object.keys(CONTRACT).filter(k => k.includes(':'));

  await t.test('every parameter of the contract has a value', () => {
    const unknown = [...new Set(keys.flatMap(paramsOf))].filter(n => !(n in VICTIM_VALUE));
    assert.deepEqual(unknown, []);
    const withoutId = keys.filter(k => !EXCEPTIONS[k] && paramsOf(k).includes('id') && idFor(k) === undefined);
    assert.deepEqual(withoutId, [], 'routes with :id whose area the matrix does not know');
  });

  /** @type {string[]} */
  const deviating = [];
  /** @type {string[]} */
  const leaks = [];
  /** @type {Set<string>} */
  const reached = new Set();
  /** Excepted routes that answered 403/404 after all. @type {string[]} */
  const needless = [];
  as(foreign);
  for (const key of keys) {
    const exception = EXCEPTIONS[key];
    if (exception?.kind === 'no-object') continue;
    await db.run('DELETE FROM api_budget').catch(() => {});
    const [method] = key.split(' ');
    const contract = CONTRACT[key];
    const target = fill(key, n => VICTIM_VALUE[n](key));
    const nobody = fill(key, n => NOBODY_VALUE[n]);
    // Without, then with the optional fields: one of the two should get past the input check.
    const bodies =
      method === 'GET' || contract?.form
        ? [undefined]
        : [example(contract?.input, sampleValue), example(contract?.input, sampleValue, true)];
    let refused = true;
    for (const reqBody of bodies) {
      const r = await callFn(method, target, reqBody);
      if (r.status !== 400) reached.add(key);
      for (const secret of [MARK, VOUCHER]) if (r.text.includes(secret)) leaks.push(`${key} → ${r.status}`);
      if (r.status === 403 || r.status === 404 || r.status === 400) continue;
      refused = false;
      if (exception?.kind === 'caller-owned') continue;
      if (exception?.kind === 'own-view') {
        const other = await callFn(method, nobody, reqBody);
        if (asVictim(other.text) === asVictim(r.text) && other.status === r.status) continue;
        deviating.push(
          `${key}: ${r.status} ${r.text.slice(0, 120)} ≠ nobody's ${other.status} ${other.text.slice(0, 120)}`,
        );
        continue;
      }
      deviating.push(`${key} → ${r.status} ${r.text.slice(0, 120)}`);
    }
    if (exception && refused && reached.has(key)) needless.push(key);
  }

  // The files under /data, outside the contract, from the app's routers.
  const dataRoutes = routesOf(app).filter(([, p]) => p.startsWith('/data/'));
  for (const [method, pattern] of dataRoutes) {
    const route = pattern.includes('instructions')
      ? `/data/instructions/${SET}_1.pdf`
      : `/data/uploads/${victim}/rechnung.pdf`;
    const r = await callFn(method, route);
    if (r.text.includes(MARK)) leaks.push(`${method} ${route}`);
    if (r.status !== 403 && r.status !== 404) deviating.push(`${method} ${route} → ${r.status}`);
  }
  as(victim);

  await t.test('the input check lets the requests through to the ownership', () => {
    // A 400 says nothing about ownership; per route at least one body must get past it.
    const neverReached = keys.filter(k => EXCEPTIONS[k]?.kind !== 'no-object' && !reached.has(k));
    assert.deepEqual(neverReached, []);
  });
  await t.test('the matrix covers the contract and the files', () => {
    assert.ok(keys.length >= 90, `only ${keys.length} routes with a path parameter`);
    assert.deepEqual(dataRoutes.map(([, p]) => p).sort(), ['/data/instructions/*path', '/data/uploads/*path']);
  });
  await t.test('403 or 404, never a 2xx with the victim’s object', () => assert.deepEqual(deviating, []));
  await t.test("no response carries the victim's data", () => assert.deepEqual(leaks, []));
  await t.test('the exceptions are not stale', () => {
    const gone = Object.keys(EXCEPTIONS).filter(k => !CONTRACT[k] || !k.includes(':'));
    assert.deepEqual(gone, [], 'exceptions for routes the contract no longer has');
    assert.deepEqual(needless, [], 'excepted routes that answer 403/404 now: remove them from EXCEPTIONS');
  });
  await t.test("none of the victim's rows changes", async () => {
    const later = await holding();
    assert.deepEqual(
      Object.keys(prior).filter(k => JSON.stringify(prior[k]) !== JSON.stringify(later[k])),
      [],
    );
  });
});
