/**
 * Every route of the contract, called by a foreign account with identifiers and account IDs
 * of the victim (once with the victim's account ID in fields, once with the
 * own one): no response contains the victim's data, none of its rows
 * changes. Omitted: routes before login and deleting the own account.
 *
 * Counter-checks (measured 09.11.2026, each alone):
 *   A  in deleteVoucher() (src/vouchers/repository) `user_id = $2`
 *      replaced by `$2::int > 0` → red: “no row of the victim changes”
 *   B  in scopeIds() (src/household) a requested account ID taken over without checking
 *      membership → red: “no response contains the victim's
 *      data” and “no row of the victim changes”
 *   Green, by contrast, stayed removing the ownership check only when renaming
 *   or deleting a storage location: there the service already checks ownership
 *   once before (locationName), the second place is backup.
 *
 * Routes that carry a victim's object id or need administrator rights (STRICT) must answer with an
 * error, not only leak nothing. Routes that cross accounts by design (CROSS_ACCOUNT: household, guests of a
 * share) are named with their reason and the test file that checks them; the leak and row checks still apply.
 *
 * Counter-checks (20.12.2026, not yet run; each alone):
 *   C  in shareOf() (src/shares/repository) `user_id = $1` dropped → red: “object routes of the victim and
 *      administrator routes answer with an error” (extend/revoke 200) and “no row of the victim changes”
 *   D  in qrPairingOfAccount() the account condition dropped → red: “object routes … answer with an error”
 *   E  the admin guard of PUT /auth/users/:id/password removed (routes/auth/users.ts) → red: the same test
 *   F  a CROSS_ACCOUNT entry naming a route or test file that does not exist → red: “every cross-account
 *      exception names a route of the contract and the test that checks it”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.APP_BASE_URL = 'http://localhost';
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const ROOT = path.join(__dirname, '..', '..');
const S = require('../helpers/sources');
const { catalogSet } = require('../helpers/inventory');
const _req = S.buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { mailFake } = require('../helpers/mail-fake');
const { example } = require('../helpers/contract-example');
mailFake();
const db = S.testData();
const auth = _req('src/account/deviceAuth/deviceToken.js');
const { CONTRACT } = _req('src/contract/index.js');
const express = require(path.join(ROOT, 'node_modules', 'express'));
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
const PDFDocument = require('pdfkit');

const MARK = `GEHEIM${process.pid}`;
const VICTIM = `opfer_${MARK}`,
  FOREIGN = `fremd_${process.pid}`,
  PASS = 'Fremd-Passwort-1!';
const SET = '99181-1',
  SET2 = '99182-1',
  SET3 = '99183-1',
  PART = '3001fk',
  COLOR = 5,
  FIGURE = 'fk0001';
const VOUCHER = '5045076374450019876';
/** Their 2xx would be an effect on a foreign object or an administrator's action by a non-administrator. */
const STRICT =
  /^(GET|POST|PUT|PATCH|DELETE) \/api\/v2\/(vouchers\/:id|shares\/:id|auth\/qr-pairing\/:id|auth\/users|admin\/)/;
/** Routes that reach another account by design; each has its own test, the leak and row checks still run. */
const CROSS_ACCOUNT = [
  {
    routes: /^(GET|POST) \/api\/v2\/(settings\/household|sets\/household-members)/,
    why: 'household: main and sub account see and link each other only after an invitation was redeemed',
    test: 'test/household/household-db.test.js',
  },
  {
    routes: /^(PUT|POST) \/api\/v2\/wanted\/:setNumber\/:condition\/(owner|take-over)$/,
    why: 'a wanted entry moves between linked household accounts only',
    test: 'test/household/household-change-per-services-db.test.js',
  },
  {
    routes: /^(GET|POST) \/api\/v2\/share\//,
    why: "a share's guest reads the owner's rows through prove_share, never with a session of its own",
    test: 'test/shares/share-guest-proof-db.test.js',
  },
  {
    routes: /^POST \/api\/v2\/share\/handoff/,
    why: 'the handoff carries a share from the guest page into the app, bound to the first app key',
    test: 'test/shares/share-handoff-db.test.js',
  },
];
const BEFORE_THE_LOGIN =
  /^(POST|GET) \/api\/v2\/auth\/(login|register|forgot-password|reset-password|verify[\w/-]*|resend-verification|qr-login[\w/-]*|passkey\/anmelden[\w/-]*|name-frei|email-frei)$/;

/** @param {string[]} rows */
function pdfWith(rows) {
  return new Promise(done => {
    const doc = new PDFDocument({ compress: false });
    /** @type {Buffer[]} */
    const pieces = [];
    doc.on('data', (/** @type {Buffer} */ s) => pieces.push(s));
    doc.on('end', () => done(Buffer.concat(pieces)));
    for (const row of rows) doc.text(row);
    doc.end();
  });
}

test('a foreign account sees and changes no data of another via any route', {
  concurrency: 1,
  timeout: 600_000,
}, async t => {
  if (!(await dataOrSkip(t, _req))) return;

  await db.run('DELETE FROM users WHERE username = ANY($1)', [[VICTIM, FOREIGN]]);
  const hash = await bcrypt.hash(PASS, 4);
  /** @param {string} n */
  const create = async n =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_admin, is_active, email_verified)
     VALUES ($1, $2, $3, false, true, true) RETURNING id`,
        [n, `${n}@example.org`, hash],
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
    for (const tab of ['set_catalog', 'set_parts_catalog', 'set_minifigs_catalog'])
      await db.run(`DELETE FROM ${tab} WHERE set_number = ANY($1)`, [[SET, SET2, SET3]]).catch(() => {});
    await db.run('DELETE FROM part_color_catalog WHERE part_number = $1', [PART]).catch(() => {});
    await db.run('DELETE FROM part_catalog WHERE part_number = $1', [PART]).catch(() => {});
    await db.run('DELETE FROM minifigs_catalog WHERE fig_number = $1', [FIGURE]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  for (const s of [SET, SET2, SET3])
    await catalogSet(db, s, { name: 'Fremdprobe', year: 2024, theme: 'Test', pieces: 10, minifigs: 1 });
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
  await db.run(`INSERT INTO minifigs_catalog (fig_number, fig_name) VALUES ($1, 'Probefigur') ON CONFLICT DO NOTHING`, [
    FIGURE,
  ]);

  // ── Server as in server.ts; the session switches between the accounts ──
  let as = victim;
  const app = express();
  app.use(express.json());
  app.use(
    (
      /** @type {import('../helpers/server').TestRequest} */ req,
      /** @type {import('express').Response} */ _res,
      /** @type {import('express').NextFunction} */ next,
    ) => {
      const name = as === victim ? VICTIM : FOREIGN;
      req.session = {
        userId: as,
        username: name,
        isAdmin: false,
        regenerate(/** @type {() => void} */ cb) {
          cb();
        },
        save(/** @type {() => void} */ cb) {
          cb?.();
        },
        destroy(/** @type {() => void} */ cb) {
          cb?.();
        },
      };
      req.apiUser = { user_id: as, username: name, is_admin: 0 };
      next();
    },
  );
  require('../helpers/sources').mountRouters(app);
  const srv = app.listen(0);
  t.after(async () => {
    srv.closeAllConnections?.();
    await new Promise(r => srv.close(r));
    // LISTEN connection and timers that routes trigger on the side would otherwise keep the process open.
    await S.testAccess()
      .notification.close()
      .catch(() => {});
  });
  const basis = `http://127.0.0.1:${srv.address().port}`;

  /** @param {string} method @param {string} routePath @param {unknown} body
   * @param {FormData} [form]
   */
  const callFn = async (method, routePath, body, form) => {
    /** @type {RequestInit} */
    const init = { method: method, signal: AbortSignal.timeout(4000) };
    if (form) init.body = form;
    else if (body !== undefined) {
      init.body = JSON.stringify(body);
      init.headers = { 'content-type': 'application/json' };
    }
    try {
      const r = await fetch(basis + routePath, init);
      return { status: r.status, text: Buffer.from(await r.arrayBuffer()).toString('latin1') };
    } catch (e) {
      return { status: 0, text: e instanceof Error ? e.name : String(e) };
    }
  };
  /** @param {string} method @param {string} routePath @param {unknown} [body] @param {FormData} [form] */
  const ok = async (method, routePath, body, form) => {
    const r = await callFn(method, routePath, body, form);
    assert.equal(r.status, 200, `${method} ${routePath}: ${r.text.slice(0, 300)}`);
    return JSON.parse(r.text);
  };

  // ── The victim creates via the API what it owns ─────────────────────────
  const location = (await ok('POST', '/api/v2/storage/locations', { name: `Ort ${MARK}` })).location.id;
  await ok('POST', '/api/v2/sets', { set_number: SET, quantity: 1, purchase_price: 12.34, condition: 'N' });
  await ok('PUT', `/api/v2/sets/${SET}/storage`, { storage: `Ort ${MARK}` });
  await ok('PUT', `/api/v2/sets/${SET}/alert`, { direction: 'below', threshold: 30, condition: 'N' });
  const setAcq = (await db.get('SELECT id FROM set_acquisitions WHERE user_id = $1 AND set_number = $2', [victim, SET]))
    .id;
  const pdf = await pdfWith(['Bauanleitung']);
  const f = new FormData();
  f.append('file', new Blob([pdf], { type: 'application/pdf' }), 'anleitung.pdf');
  f.append('description', `Anleitung ${MARK}`);
  await ok('POST', `/api/v2/sets/${SET}/instructions/upload`, undefined, f);
  const instruction = (
    await db.get('SELECT id FROM instructions WHERE user_id = $1 ORDER BY id DESC LIMIT 1', [victim])
  ).id;
  await ok('POST', '/api/v2/parts', {
    part_number: PART,
    color_id: COLOR,
    color_name: 'Rot',
    quantity: 3,
    unit_price: 0.2,
    condition: 'N',
  });
  await ok('PUT', `/api/v2/parts/${PART}/${COLOR}/storage`, { storage: `Kiste ${MARK}` });
  const partAcq = (await db.get('SELECT id FROM part_acquisitions WHERE user_id = $1', [victim])).id;
  await ok('POST', '/api/v2/minifigs', { fig_number: FIGURE, quantity: 1, unit_price: 4, condition: 'N' });
  const figAcq = (await db.get('SELECT id FROM minifig_acquisitions WHERE user_id = $1', [victim])).id;
  await ok('POST', '/api/v2/wanted', { set_number: SET2, condition: 'N' });
  const voucher = (await ok('POST', '/api/v2/vouchers', { number: VOUCHER, pin: '4711', amount: 50, currency: 'CHF' }))
    .voucher.id;
  await ok('POST', '/api/v2/sets', { set_number: SET3, quantity: 1, condition: 'N' });
  await ok('DELETE', `/api/v2/sets/${SET3}`);
  const trash = (await db.get('SELECT id FROM trash WHERE user_id = $1', [victim])).id;
  const token = await auth.createToken(victim, `Gerät ${MARK}`, true);
  const nonce = `fremd${process.pid}${Date.now()}`;
  const qr = (
    await db.get(
      `INSERT INTO qr_login_tokens (token, user_id, expires_at, pickup_code, code_hash)
    VALUES ($1, $2, NOW() + INTERVAL '5 minutes', 'abh', 'x') RETURNING id`,
      [auth.tokenDigest(nonce), victim],
    )
  ).id;
  const share = (
    await db.get(
      `INSERT INTO shares (user_id, email, invitee_name, owner_name, views, token_hash)
       VALUES ($1, 'gast@example.org', 'Gast', $2, ARRAY['sets'], $3) RETURNING id`,
      [victim, `Besitzer ${MARK}`, auth.tokenDigest(`freigabe-${nonce}`)],
    )
  ).id;

  /** What the victim owns, row by row; afterwards none of it may have changed. */
  const columns = await db.all(`SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND column_name IN ('user_id', 'owner_user_id', 'main_user_id', 'sub_user_id')`);
  const holding = async () => {
    /** @type {Record<string, unknown[]>} */
    const out = { users: await db.all('SELECT * FROM users WHERE id = $1', [victim]) };
    for (const { table_name: tab, column_name: sp } of columns) {
      const rows = await db.all(`SELECT * FROM "${tab}" WHERE "${sp}" = $1`, [victim]);
      out[`${tab}.${sp}`] = rows.map(row => JSON.stringify(row)).sort();
    }
    return out;
  };
  const prior = await holding();
  const rowsOfVictim = Object.values(prior).reduce((n, row) => n + row.length, 0);
  assert.ok(rowsOfVictim >= 15, `only ${rowsOfVictim} rows of the victim created`);

  // ── Values of the victim for path, query and body ───────────────────────
  /** @param {string} p */
  const idFor = p =>
    p.includes('/acquisitions/')
      ? acqFor(p)
      : p.includes('/instructions/')
        ? instruction
        : p.includes('/storage/locations/')
          ? location
          : p.includes('/trash/')
            ? trash
            : p.includes('/shares/')
              ? share
              : p.includes('/vouchers/')
                ? voucher
                : p.includes('/qr-pairing/')
                  ? qr
                  : p.includes('/parts/')
                    ? partAcq
                    : p.includes('/minifigs/')
                      ? figAcq
                      : victim;
  /** @param {string} p */
  const acqFor = p => (p.startsWith('/api/v2/parts') ? partAcq : p.startsWith('/api/v2/minifigs') ? figAcq : setAcq);
  /** @param {string} p @param {number} n */
  const pathValue = (p, n) =>
    ({
      setNumber: p.includes('/wanted/') ? SET2 : SET,
      partNumber: PART,
      colorId: COLOR,
      figNumber: FIGURE,
      id: idFor(p),
      tokenId: auth.tokenDigest(token).slice(0, 16),
      jobId: '1700000000000-abcd',
      condition: 'N',
      type: 'instructions',
      barcode: '5702016616354',
    })[n];
  /** `account`: the victim (foreign account ID in the field) or the own one — then the request gets past the
   * account check and hits the row's ownership check with the victim's identifiers.
   * @param {string} k
   * @param {number} account
   */
  const fieldValue = (k, account) =>
    ({
      accounts: String(account),
      owner: String(account),
      owner_user_id: account,
      from_user_id: account,
      sub_user_id: account,
      main_user_id: account,
      to_user_id: account,
      new_owner: foreign,
      id: location,
      acquisition_ids: [setAcq],
      set_number: SET,
      sets: [SET],
      set_numbers: [SET],
      part_number: PART,
      color_id: COLOR,
      fig_number: FIGURE,
      parts: [{ part_number: PART, color_id: COLOR }],
      condition: 'N',
      storage: 'Lager des Fremden',
      name: 'Name des Fremden',
      search: 'GEHEIM',
      q: 'GEHEIM',
      // The own password: the attacker can confirm in the own account, what is asked is the ownership behind it.
      password: PASS,
      admin_password: PASS,
      current: PASS,
      password_current: PASS,
      number: '5045076374450010001',
      pin: '0001',
      passkey: undefined,
      date: '2024-01-01',
      acquired_at: '2024-01-01',
    })[k];
  /** @param {string} k @param {number} account */
  const queryValue = (k, account) => {
    const v = fieldValue(k, account);
    return v === undefined ? undefined : Array.isArray(v) ? v.join(',') : String(v);
  };

  // ── The foreign account calls every route with these values ─────────────
  as = foreign;
  /** @type {unknown[]} */
  const leaks = [];
  /** @type {string[]} */
  const called = [];
  /** @type {Map<string, number[]>} */
  const statuses = new Map();
  for (const [key, route] of Object.entries(CONTRACT)) {
    if (BEFORE_THE_LOGIN.test(key) || key === 'DELETE /api/v2/auth/account') continue;
    const [method, pattern] = key.split(' ');
    const routePath = pattern.replace(/:(\w+)/g, (_, n) => encodeURIComponent(String(pathValue(pattern, n) ?? 'x')));
    const fields = route.query?.shape ? Object.keys(route.query.shape) : [];
    for (const account of [victim, foreign]) {
      /** @param {string} k */
      const w = k => fieldValue(k, account);
      const query = new URLSearchParams(
        fields.map(k => [k, queryValue(k, account)]).filter(([, v]) => v !== undefined),
      ).toString();
      const bodies =
        method === 'GET' || route.form ? [undefined] : [example(route.input, w, false), example(route.input, w, true)];
      for (const reqBody of bodies)
        for (const q of query ? [query, ''] : ['']) {
          const r = await callFn(method, routePath + (q ? '?' + q : ''), reqBody);
          called.push(`${key} ${r.status}`);
          statuses.set(key, [...(statuses.get(key) ?? []), r.status]);
          for (const secret of [MARK, VOUCHER])
            if (r.text.includes(secret)) leaks.push(`${key}${q ? '?' + q : ''} → ${r.status}: enthält ${secret}`);
        }
    }
  }
  as = victim;

  await t.test('every route was called', () => {
    const routes = new Set(called.map(g => g.split(' ').slice(0, 2).join(' ')));
    assert.ok(routes.size >= 180, `only ${routes.size} routes called`);
    // Without a reached check the whole thing proves nothing: a good share must get through the input check.
    const via = called.filter(g => !/ (400|0)$/.test(g)).length;
    assert.ok(via >= called.length / 2, `only ${via} of ${called.length} calls got past the input validation`);
  });

  await t.test("no response contains the victim's data", () => assert.deepEqual(leaks, []));

  await t.test('object routes of the victim and administrator routes answer with an error', () => {
    const strict = [...statuses].filter(([key]) => STRICT.test(key));
    assert.ok(strict.length >= 30, `only ${strict.length} strict routes called`);
    const succeeded = strict.filter(([, codes]) => codes.some(c => c >= 200 && c < 300));
    assert.deepEqual(
      succeeded.map(([key, codes]) => `${key} → ${codes.join(',')}`),
      [],
    );
    // An error before the ownership check (400, 428) proves less: most must reach 403 or 404.
    const reached = strict.filter(([, codes]) => codes.some(c => c === 403 || c === 404));
    assert.ok(reached.length >= strict.length * 0.8, `only ${reached.length} of ${strict.length} reached 403/404`);
  });

  await t.test('every cross-account exception names a route of the contract and the test that checks it', () => {
    const fs = require('node:fs');
    for (const e of CROSS_ACCOUNT) {
      assert.ok(
        Object.keys(CONTRACT).some(k => e.routes.test(k)),
        `${e.routes} matches no route of the contract`,
      );
      assert.ok(fs.existsSync(path.join(ROOT, e.test)), `${e.test} is missing`);
      assert.ok(e.why.length > 20, `${e.routes}: no reason`);
    }
  });

  await t.test('no row of the victim changes', async () => {
    const later = await holding();
    const changed = Object.keys(prior).filter(k => JSON.stringify(prior[k]) !== JSON.stringify(later[k]));
    assert.deepEqual(
      changed.map(k => [k, prior[k].length, later[k].length]),
      [],
    );
  });
});
