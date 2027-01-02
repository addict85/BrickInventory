/**
 * Read-only shares (migration 0156, src/shares, docs/sharing.md): the owner invites by mail, the guest
 * opens the link, confirms the mailed code and reads only the shared views; the database opens the
 * owner's rows for reading only, per view, and never the vouchers.
 *
 * Counter-checks (measured 12.12.2026, each alone, then reverted; A and H in db/base.sql, from which the
 * test database is built, the same text as migration 0156):
 *   A  policy share_read on wanted with ARRAY['wanted', 'sets'] → red: “the database opens only the
 *      shared views …” (a sets-only share reads the wanted list)
 *   B  in src/shares/guest.ts guestSession() without refuseIfEnded() → red: “revoking ends the guest at
 *      once, so does expiry” (401 from the database's proof instead of 410 share_expired)
 *   C  in src/shares/guest.ts openShare() without the per-share limit → red: “codes per share are
 *      limited …” (the sixth request is 200)
 *   D  in src/shares/rules.ts CODE_ATTEMPTS = 1000 → red: “… five wrong codes end the code” (the right
 *      code still opens)
 *   E  in src/shares/views/views.ts guestFinances() returning purchase prices regardless of the toggle →
 *      red: “purchase prices only when allowed”
 *   F  in src/shares/http/guestGuard.ts the view check removed → red: “a view the share does not
 *      hold is 403 …”
 *   G  in db/transaction.ts the guest proof through prove_account() instead of prove_share() → red:
 *      every subtest that reads as a guest (not signed in)
 *   H  (14.12.2026, the sets policy is gone since 0157) postgres/app-role.sh granting UPDATE on guest_read
 *      and 0157 without the refuse_write triggers → red: “the database opens only the shared views and
 *      writes nothing” (the UPDATE through the view goes past row security)
 *   J  view guest_read.part_acquisitions without rows (migration 0157) → red: “parts, minifigs and the
 *      wanted list …” (the part counts without its acquisitions)
 *   I  in src/shares/owner.ts listShares() without dropEnded() → red: “revoking ends the guest at
 *      once, so does expiry” (the row of the ended share stays)
 *   K  (13.12.2026) in routes/api/shareGuest.ts the plain secret as cookie value → red: “the guest
 *      cookie carries the secret encrypted …” (the cookie holds the plain secret)
 *   L  in src/shares/http/guestGuard.ts guestCredential() falling back to the plain cookie value →
 *      red: the same test (a plain secret as cookie opens)
 *   M  guestCredential() without decryptCookie() → red: “the guest opens the link …” and the same
 *      test (the encrypted cookie opens nothing)
 *   N  (13.12.2026) in src/shares/views/views.ts guestSetPriceHistory() keeping the purchase points without
 *      the toggle → red: “the detail reads: …” (the purchase point stays)
 *   O  guestSet() returning the purchase price regardless of the toggle → red: the same test
 *   P  in routes/api/shareGuest.ts the part detail behind guest() without its view → red: the same test
 *      (a sets-only share reads the part, 200 instead of 403)
 *   Q  in src/account/http/entry.ts isPublicRoute() opening only `public`, not `guest` → red: the same test (the
 *      detail reads end at the entrance with 401 not_signed_in)
 *   R  guestSetPriceHistory() passing by_condition's purchase price regardless of the toggle → red:
 *      the same test
 *   S  (14.12.2026) in migration 0157 guest_read.set_acquisitions passing purchase_price unmasked → red:
 *      “the database masks purchase prices …” (49.5 without the toggle)
 *   T  the DROP POLICY share_read in migration 0157 removed → red: the same test (public.set_acquisitions
 *      still opens its rows to the share proof)
 *   U  in db/transaction.ts the guest proof without the search_path of the views → red: every subtest
 *      that reads sets, parts or figures as a guest (the base tables open nothing)
 *   V  (14.12.2026) in routes/api/shareGuest.ts the wanted detail behind guest() without its view → red:
 *      “the wanted detail reads …” (a sets-only share reads it, 200 instead of 403)
 *   W  `access: 'guest'` on GET /share/wanted/:setNumber set to 'login' → red: the same test (401 at the entrance)
 *      (guestHistory() keeping the purchase points is not red there: migration 0157 already masks the
 *      price, see S)
 * Counter-checks (measured 15.12.2026, each alone, then reverted):
 *   X  in src/shares/owner.ts mailNames() without the deviceNameValid() checks → red: “names in the
 *      invitation mail carry no address …” (200 instead of 400)
 *   Y  inviteBudget() not called in createShare() → red: “invitation mails are limited …” (eleventh 200)
 *   Z  the per-share limit left out of resendShare() → red: the same test (fourth resend 200)
 *   AA noteOpened() without the `touched` check → red: “repeated opens neither flood …” (10 opens logged)
 *      and “the guest opens the link …” (an open logged right after the confirmation)
 *   AB logAccess() trimming across all events as before → red: the same test (the confirmation is gone)
 *   AC recentOf() back to the newest ten entries → red: the same test (not in the owner's view)
 *   AD migration 0159 passing created_at and day unmasked → red: “the database masks purchase prices …”
 *      (the day shows without prices)
 *
 * Counter-checks (measured 26.12.2026, each alone):
 *   AG in src/shares/rules.ts pricesShown() returning `wanted` alone → red: “without the finances no share shows
 *      purchase prices …” (stored as sent)
 *   AH in migration 0301 row_security_share_prices() without the finances → red: the same test (the database
 *      shows the price)
 *   AI (26.12.2026) share_session_open() opening without comparing the link's hash → red: “a new link also ends a
 *      confirmation still running”
 *   AJ (02.01.2027) CONFIRM_PER_SHARE_AND_ADDRESS not counted in confirmShare() → red: “codes per share are limited …”
 *   AK (02.01.2027) OPEN_PER_SHARE_AND_ADDRESS not counted in openShare() → red: the same test
 *   AL (2.1.2027) sharesOf() listing revoked shares too → red: “revoking ends the guest at once, so does expiry”
 *
 * Counter-checks (planned, verify in test phase):
 *   AE insertShare() stores s.email instead of the sealed value → red: “the share row holds the guest's
 *      address and both names only sealed”
 *   AF sharesOf() returns the rows without opened() → red: the same test (the owner's list shows ciphertext)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL, roles separated (npm test).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.APP_BASE_URL = 'http://localhost';
const S = require('../helpers/sources');
const _req = S.buildAndRequire();
const { dataOrSkip, missingPrecondition } = require('../helpers/db');
const { until } = require('../helpers/time');
const { testServer } = require('../helpers/server');
const { mailFake, enterMailServer } = require('../helpers/mail-fake');
const { holdsPart, holdsMinifig } = require('../helpers/inventory');
const { OWNER_PASSWORD, ownerHash, freshInviteLimit } = require('../helpers/share-owner');
const db = S.testData();
const { Client } = require(path.join(__dirname, '..', '..', 'node_modules', 'pg'));

const sent = mailFake();
const P = process.pid;

/** The token of the newest invitation to `to`, read from the mail's text as the guest would.
 * @param {string} to
 */
const tokenFor = to => {
  const m = [...sent].reverse().find(x => x.to === to && /\/share#t=/.test(x.text));
  return m ? /\/share#t=([A-Za-z0-9_-]{43})/.exec(m.text)[1] : null;
};
/** @param {string} to */
const codeFor = to => {
  const m = [...sent].reverse().find(x => x.to === to && /\b\d{8}\b/.test(x.text) && !/\/share#t=/.test(x.text));
  return m ? /\b(\d{8})\b/.exec(m.text)[1] : null;
};

/** The guest proof as db/transaction.ts sends it: the masked views come first in the search path. */
const GUEST_PROOF = "SELECT prove_share($1) AS o, set_config('search_path', 'guest_read, public', true) AS path";

test('read-only shares', { concurrency: 1, timeout: 180_000 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const names = ['owner', 'other'].map(n => `sh_${n}_${P}`);
  await db.run('DELETE FROM users WHERE username = ANY($1)', [names]);
  /** User ids, as the database returns them. @type {number[]} */
  const ids = [];
  for (const n of names)
    ids.push(
      (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id`, [n, await ownerHash()]))
        .id,
    );
  const [ownerId, otherId] = ids;
  const loc = await db.get(`INSERT INTO storage_locations (user_id, name) VALUES ($1, 'Keller links') RETURNING id`, [
    ownerId,
  ]);
  await db.run(`INSERT INTO sets (user_id, set_number, storage_id) VALUES ($1, '10001-1', $2)`, [ownerId, loc.id]);
  await db.run(
    `INSERT INTO set_acquisitions (user_id, set_number, quantity, purchase_price, currency) VALUES ($1, '10001-1', 2, 49.5, 'CHF')`,
    [ownerId],
  );
  await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '20002-1')`, [otherId]);
  await db.run(`INSERT INTO set_acquisitions (user_id, set_number, currency) VALUES ($1, '20002-1', 'CHF')`, [otherId]);
  await db.run(`INSERT INTO wanted (user_id, set_number) VALUES ($1, '30003-1')`, [ownerId]);
  await holdsPart(db, ownerId, '3001sh', { quantity: 4, storageId: loc.id });
  await holdsMinifig(db, ownerId, 'sh001', { storageId: loc.id });
  await db.run(
    `INSERT INTO vouchers (user_id, number, number_search, amount, currency) VALUES ($1, 'v2:x', 'x', 10, 'CHF')`,
    [ownerId],
  );
  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    await leaveMail();
    await db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {});
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`).catch(() => {});
    await db.pool.end().catch(() => {});
  });
  await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);

  const ownerSrv = testServer(_req, { session: { userId: ownerId }, t });
  const guestSrv = testServer(_req, { t });
  // Lets a test speak from another address.
  guestSrv.app.set('trust proxy', true);
  /** @param {string} base @param {string} method @param {string} url @param {unknown} body */
  const call = async (base, method, url, body, headers = {}) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await r.text();
    return { status: r.status, body: text ? JSON.parse(text) : null, cookie: r.headers.get('set-cookie') };
  };
  /** Creating and extending need the step-up proof; every invitation here starts with a fresh limit.
   * @param {string} method
   * @param {string} url
   * @param {object} [body]
   */
  const asOwner = async (method, url, body) => {
    if (method === 'POST' && /^\/api\/v2\/shares(\/\d+\/(extend|resend))?$/.test(url)) {
      await freshInviteLimit(db);
      if (!url.endsWith('/resend')) body = { password: OWNER_PASSWORD, ...body };
    }
    return call(ownerSrv.base, method, url, body);
  };
  /**
   * @param {string} method
   * @param {string} url
   * @param {unknown} [body]
   * @param {Record<string, string>} [headers]
   */
  const asGuest = (method, url, body, headers) => call(guestSrv.base, method, url, body, headers);

  /** A share created by the owner, opened and confirmed as `client`; returns the guest's header.
   * @param {string} email
   * @param {string[]} views
   */
  const shareAndConfirm = async (email, views, o = {}) => {
    const created = await asOwner('POST', '/api/v2/shares', { email, invitee_name: 'Oma', views, ...o });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const token = tokenFor(email);
    assert.ok(token, 'no invitation with a link');
    assert.equal((await asGuest('POST', '/api/v2/share/open', { token })).status, 200);
    const confirmed = await asGuest('POST', '/api/v2/share/confirm', { token, code: codeFor(email), client: 'app' });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    return { id: created.body.share.id, token, auth: { authorization: `Share ${confirmed.body.guest_token}` } };
  };

  await t.test('without a mail server no share can be created', async () => {
    await leaveMail();
    const list = await asOwner('GET', '/api/v2/shares');
    assert.equal(list.body.mail_ready, false);
    const r = await asOwner('POST', '/api/v2/shares', {
      email: 'oma@example.org',
      invitee_name: 'Oma',
      views: ['sets'],
    });
    assert.deepEqual([r.status, r.body.code], [503, 'share_mail_not_ready']);
    await enterMailServer(db);
  });

  await t.test('the guest opens the link, confirms the code and reads the shared sets', async () => {
    const email = `gast1_${P}@example.org`;
    const created = await asOwner('POST', '/api/v2/shares', { email, invitee_name: 'Oma', views: ['sets'] });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.share.status, 'active');
    const days = (new Date(created.body.share.expires_at).getTime() - Date.now()) / 86_400_000;
    assert.ok(days > 89.9 && days <= 90, `valid ${days} days`);
    const token = tokenFor(email);
    assert.ok(token);
    // GET consumes nothing: neither the page nor a GET on the open route sends a code.
    const before = sent.length;
    const page = await fetch(`${guestSrv.base}/share`);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer');
    assert.notEqual((await asGuest('GET', '/api/v2/share/open')).status, 200);
    assert.equal(sent.length, before, 'a GET sent mail');
    assert.equal(
      (await db.get('SELECT count(*)::int AS n FROM share_codes WHERE share_id = $1', [created.body.share.id])).n,
      0,
    );
    // An unknown token gets the same answer as a real one.
    assert.deepEqual((await asGuest('POST', '/api/v2/share/open', { token: 'x'.repeat(43) })).body, {
      success: true,
      sent: true,
    });
    const opened = await asGuest('POST', '/api/v2/share/open', { token });
    assert.deepEqual(opened.body, { success: true, sent: true });
    const code = codeFor(email);
    assert.match(code, /^\d{8}$/);
    const confirmed = await asGuest('POST', '/api/v2/share/confirm', { token, code });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal(confirmed.body.guest_token, undefined, 'the web sees no guest token');
    const cookie = /^([^;]+)/.exec(confirmed.cookie ?? '')?.[1];
    assert.match(cookie ?? '', /^bim\.share=/);
    assert.match(confirmed.cookie, /HttpOnly/i);
    assert.match(confirmed.cookie, /SameSite=Strict/i);
    // The code is used up.
    assert.equal((await asGuest('POST', '/api/v2/share/confirm', { token, code })).status, 400);
    const info = await asGuest('GET', '/api/v2/share/info', undefined, { cookie });
    assert.deepEqual(info.body.share.views, ['sets']);
    assert.equal(info.body.share.owner_name, names[0]);
    const sets = await asGuest('GET', '/api/v2/share/sets', undefined, { cookie });
    assert.equal(sets.status, 200, JSON.stringify(sets.body));
    assert.deepEqual(
      sets.body.sets.map((/** @type {{ quantity: unknown, set_number: unknown }} */ s) => [s.set_number, s.quantity]),
      [['10001-1', 2]],
    );
    const fields = Object.keys(sets.body.sets[0]).sort();
    // The released app's fields and the owner's tile fields the web page draws with (no storage, no account).
    assert.deepEqual(fields, [
      'acq_count',
      'added_at',
      'avg_purchase_price',
      'condition',
      'conditions',
      'image',
      'image_local',
      'image_url',
      'instructions',
      'last_purchase',
      'market_price',
      'max_purchase_price',
      'minifigs',
      'name',
      'pieces',
      'pnl_percent',
      'purchase_price',
      'purchase_price_estimated',
      'purchase_total',
      'quantity',
      'set_number',
      'theme',
      'tile_pnl_pct',
      'tile_price',
      'tile_source',
      'tile_value_total',
      'used_count',
      'year',
    ]);
    assert.ok(!JSON.stringify(sets.body).includes('Keller'), 'the storage location leaked');
    const list = await asOwner('GET', '/api/v2/shares');
    const mine = list.body.shares.find((/** @type {{ id: unknown }} */ s) => s.id === created.body.share.id);
    assert.equal(mine.devices, 1);
    assert.ok(mine.last_opened_at);
    // The open right after the confirmation is that confirmation; opens count from the next hour on.
    assert.deepEqual(
      mine.recent.map((/** @type {{ event: unknown }} */ e) => e.event),
      ['confirmed', 'code_sent'],
    );
  });

  await t.test("the share row holds the guest's address and both names only sealed", async () => {
    const email = `gast_sealed_${P}@example.org`;
    const created = await asOwner('POST', '/api/v2/shares', { email, invitee_name: 'Oma Berta', views: ['sets'] });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const row = await db.get('SELECT email, invitee_name, owner_name FROM shares WHERE id = $1', [
      created.body.share.id,
    ]);
    for (const [value, plain] of [
      [row.email, email],
      [row.invitee_name, 'Oma Berta'],
      [row.owner_name, names[0]],
    ])
      assert.ok(value.startsWith('v2:') && !value.includes(plain), `plaintext in the row: ${value}`);
    const own = (await asOwner('GET', '/api/v2/shares')).body.shares.find(
      (/** @type {{ id: number }} */ s) => s.id === created.body.share.id,
    );
    assert.deepEqual([own.email, own.invitee_name, own.owner_name], [email, 'Oma Berta', names[0]]);
    assert.ok(tokenFor(email), 'the invitation goes to the plaintext address');
  });

  await t.test('a view the share does not hold is 403, every write on the share API is refused', async () => {
    const g = await shareAndConfirm(`gast2_${P}@example.org`, ['sets']);
    for (const v of ['wanted', 'parts', 'minifigs', 'finances']) {
      const r = await asGuest('GET', `/api/v2/share/${v}`, undefined, g.auth);
      assert.deepEqual([r.status, r.body.code], [403, 'share_view_not_allowed'], v);
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      for (const v of ['sets', 'info', 'wanted']) {
        const r = await asGuest(method, `/api/v2/share/${v}`, {}, g.auth);
        assert.ok([401, 404, 405].includes(r.status), `${method} /share/${v}: ${r.status}`);
      }
    // The guest credential opens no owner route either.
    for (const url of ['/api/v2/sets', '/api/v2/vouchers', '/api/v2/shares']) {
      const r = await asGuest('GET', url, undefined, g.auth);
      assert.equal(r.status, 401, url);
    }
    const r = await asGuest('GET', '/api/v2/share/sets', undefined, { authorization: 'Share falsch' });
    assert.deepEqual([r.status, r.body.code], [401, 'share_session_invalid']);
  });

  await t.test('the guest cookie carries the secret encrypted; an altered or plain value is no session', async () => {
    const email = `gast9_${P}@example.org`;
    const created = await asOwner('POST', '/api/v2/shares', { email, invitee_name: 'Oma', views: ['sets'] });
    const token = tokenFor(email);
    await asGuest('POST', '/api/v2/share/open', { token });
    const confirmed = await asGuest('POST', '/api/v2/share/confirm', { token, code: codeFor(email) });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const cookie = /^([^;]+)/.exec(confirmed.cookie ?? '')?.[1] ?? '';
    const value = cookie.slice(cookie.indexOf('=') + 1);
    const stored = await db.all('SELECT session_hash FROM share_sessions WHERE share_id = $1', [created.body.share.id]);
    assert.equal(stored.length, 1, 'the confirmation wrote one session');
    assert.doesNotMatch(value, /^[A-Za-z0-9_-]{43}$/, 'the cookie holds the plain secret');
    assert.notEqual(stored[0].session_hash, crypto.createHash('sha256').update(value).digest('hex'));
    assert.equal((await asGuest('GET', '/api/v2/share/info', undefined, { cookie })).status, 200);

    const at = Math.floor(value.length / 2);
    const altered = `bim.share=${value.slice(0, at)}${value[at] === 'A' ? 'B' : 'A'}${value.slice(at + 1)}`;
    const r = await asGuest('GET', '/api/v2/share/info', undefined, { cookie: altered });
    assert.deepEqual([r.status, r.body.code], [401, 'share_session_invalid'], 'an altered cookie');

    const app = await shareAndConfirm(`gast10_${P}@example.org`, ['sets']);
    const plain = app.auth.authorization.slice('Share '.length);
    assert.equal((await asGuest('GET', '/api/v2/share/info', undefined, app.auth)).status, 200);
    const p = await asGuest('GET', '/api/v2/share/info', undefined, { cookie: `bim.share=${plain}` });
    assert.deepEqual([p.status, p.body.code], [401, 'share_session_invalid'], 'a plain secret as cookie');
  });

  await t.test('parts, minifigs and the wanted list read as the owner has them, without storage', async () => {
    const g = await shareAndConfirm(`gast9_${P}@example.org`, ['parts', 'minifigs', 'wanted']);
    const parts = await asGuest('GET', '/api/v2/share/parts', undefined, g.auth);
    const figs = await asGuest('GET', '/api/v2/share/minifigs', undefined, g.auth);
    const wanted = await asGuest('GET', '/api/v2/share/wanted', undefined, g.auth);
    for (const r of [parts, figs, wanted]) {
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.ok(!JSON.stringify(r.body).includes('Keller'), 'the storage location leaked');
    }
    assert.deepEqual(
      parts.body.parts.map((/** @type {{ part_number: unknown, quantity: unknown }} */ p) => [
        p.part_number,
        p.quantity,
      ]),
      [['3001sh', 4]],
    );
    assert.deepEqual(
      figs.body.figs.map((/** @type {{ fig_number: unknown }} */ f) => f.fig_number),
      ['sh001'],
    );
    assert.deepEqual(
      wanted.body.items.map((/** @type {{ set_number: unknown }} */ w) => w.set_number),
      ['30003-1'],
    );
  });

  await t.test('the detail reads: one set, its prices, a part and a figure, per view and without storage', async () => {
    const g = await shareAndConfirm(`gast11_${P}@example.org`, ['sets', 'parts', 'minifigs', 'finances']);
    const hidden = await shareAndConfirm(`gast12_${P}@example.org`, ['sets'], { show_purchase_prices: false });
    const set = await asGuest('GET', '/api/v2/share/sets/10001-1', undefined, g.auth);
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual(
      [set.body.set.set_number, set.body.set.quantity, set.body.set.purchase_price],
      ['10001-1', 2, 49.5],
    );
    const without = await asGuest('GET', '/api/v2/share/sets/10001-1', undefined, hidden.auth);
    assert.deepEqual([without.body.set.purchase_price, without.body.set.pnl_percent], [null, null]);
    // The other account's set is not the owner's: the database shows the guest no row of it.
    const foreign = await asGuest('GET', '/api/v2/share/sets/20002-1', undefined, g.auth);
    assert.equal(foreign.status, 404, JSON.stringify(foreign.body));

    const history = await asGuest('GET', '/api/v2/share/sets/10001-1/price-history', undefined, g.auth);
    const plain = await asGuest('GET', '/api/v2/share/sets/10001-1/price-history', undefined, hidden.auth);
    assert.equal(history.status, 200, JSON.stringify(history.body));
    assert.equal(plain.status, 200, JSON.stringify(plain.body));
    /** @param {{ status: number; body: any; cookie: string; }} r */
    const purchasePoints = r =>
      r.body.history_new
        .filter((/** @type {{ is_purchase_price: unknown }} */ p) => p.is_purchase_price)
        .map((/** @type {{ qty_avg_price: unknown }} */ p) => p.qty_avg_price);
    assert.deepEqual(purchasePoints(history), [49.5], 'the purchase stands in the history when allowed');
    assert.deepEqual(purchasePoints(plain), [], 'the purchase point left without purchase prices');
    assert.equal(history.body.by_condition.N.purchase_price, 49.5);
    assert.equal(plain.body.by_condition.N.purchase_price, null);
    assert.ok(!JSON.stringify(plain.body).includes('49.5'), 'a purchase price leaked');

    const part = await asGuest('GET', '/api/v2/share/parts/3001sh/0', undefined, g.auth);
    const fig = await asGuest('GET', '/api/v2/share/minifigs/sh001', undefined, g.auth);
    for (const r of [set, part, fig]) {
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.ok(!JSON.stringify(r.body).includes('Keller'), 'the storage location leaked');
      assert.ok(!/storage|owner_ids|user_id/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
    }
    assert.deepEqual([part.body.item.number, part.body.item.quantity], ['3001sh', 4]);
    assert.deepEqual([fig.body.item.number, fig.body.item.quantity], ['sh001', 1]);
    assert.equal((await asGuest('GET', '/api/v2/share/parts/3001sh/99', undefined, g.auth)).status, 404);

    for (const url of ['/api/v2/share/parts/3001sh/0', '/api/v2/share/minifigs/sh001']) {
      const r = await asGuest('GET', url, undefined, hidden.auth);
      assert.deepEqual([r.status, r.body.code], [403, 'share_view_not_allowed'], url);
    }
    for (const url of ['/api/v2/share/sets/10001-1', '/api/v2/share/sets/10001-1/price-history']) {
      const r = await asGuest('GET', url);
      assert.equal(r.status, 401, url);
    }
  });

  await t.test('purchase prices only when allowed', async () => {
    const shown = await shareAndConfirm(`gast3_${P}@example.org`, ['finances']);
    const hidden = await shareAndConfirm(`gast4_${P}@example.org`, ['finances'], { show_purchase_prices: false });
    const a = await asGuest('GET', '/api/v2/share/finances', undefined, shown.auth);
    const b = await asGuest('GET', '/api/v2/share/finances', undefined, hidden.auth);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(b.status, 200, JSON.stringify(b.body));
    assert.deepEqual(
      a.body.sets.map((/** @type {{ purchase_price: unknown, set_number: unknown }} */ s) => [
        s.set_number,
        s.purchase_price,
      ]),
      [['10001-1', 49.5]],
    );
    assert.deepEqual(
      b.body.sets.map((/** @type {{ purchase_price: unknown, purchase_total: unknown, set_number: unknown }} */ s) => [
        s.set_number,
        s.purchase_price,
        s.purchase_total,
      ]),
      [['10001-1', null, null]],
    );
    assert.equal(b.body.cost_basis, null);
  });

  await t.test('revoking ends the guest at once, so does expiry; ended shares go', async () => {
    const g = await shareAndConfirm(`gast5_${P}@example.org`, ['sets']);
    assert.equal((await asOwner('POST', `/api/v2/shares/${g.id}/revoke`, {})).body.share.status, 'revoked');
    const listed = async () =>
      (await asOwner('GET', '/api/v2/shares')).body.shares.map((/** @type {{ id: unknown }} */ s) => s.id);
    assert.ok(!(await listed()).includes(g.id), 'a revoked share is still in the list of the owner');
    const r = await asGuest('GET', '/api/v2/share/sets', undefined, g.auth);
    assert.ok([401, 410].includes(r.status), `after revoking ${r.status}`);
    const again = await asGuest('POST', '/api/v2/share/open', { token: g.token });
    assert.deepEqual([again.status, again.body.code], [410, 'share_revoked']);
    const h = await shareAndConfirm(`gast6_${P}@example.org`, ['sets']);
    await db.run(`UPDATE shares SET expires_at = now() - interval '1 minute' WHERE id = $1`, [h.id]);
    const e = await asGuest('GET', '/api/v2/share/sets', undefined, h.auth);
    assert.deepEqual([e.status, e.body.code], [410, 'share_expired']);
    // Extending brings it back for the devices that confirmed.
    const ext = await asOwner('POST', `/api/v2/shares/${h.id}/extend`, { valid_days: 10 });
    assert.equal(ext.body.share.status, 'active');
    assert.equal((await asGuest('GET', '/api/v2/share/sets', undefined, h.auth)).status, 200);
    // 90 days after its end a share goes, with its address and log.
    await db.run(`UPDATE shares SET revoked_at = now() - interval '91 days' WHERE id = $1`, [g.id]);
    assert.ok((await listed()).includes(h.id), 'an extended share stays in the list');
    assert.equal((await db.get('SELECT count(*)::int AS n FROM shares WHERE id = $1', [g.id])).n, 0);
  });

  await t.test('whoever has only the link cannot keep the invited person out', async () => {
    const email = `gast41_${P}@example.org`;
    await asOwner('POST', '/api/v2/shares', { email, invitee_name: 'Oma', views: ['sets'] });
    const token = tokenFor(email);
    const stranger = { 'x-forwarded-for': '198.51.100.9' };
    const invited = { 'x-forwarded-for': '198.51.100.20' };
    // Every code and every try one address can get, around each code the guest asks for.
    const spoil = async () => {
      for (let i = 0; i < 12; i++) await asGuest('POST', '/api/v2/share/open', { token }, stranger);
      for (let i = 0; i < 12; i++)
        await asGuest('POST', '/api/v2/share/confirm', { token, code: '00000000' }, stranger);
    };
    await spoil();
    const opened = await asGuest('POST', '/api/v2/share/open', { token }, invited);
    assert.equal(opened.status, 200, 'a code is left for the guest');
    await spoil();
    const r = await asGuest('POST', '/api/v2/share/confirm', { token, code: codeFor(email) }, invited);
    assert.equal(r.status, 200, JSON.stringify(r.body));
  });

  await t.test('a new link also ends a confirmation still running', async () => {
    const email = `gast40_${P}@example.org`;
    const created = await asOwner('POST', '/api/v2/shares', { email, invitee_name: 'Oma', views: ['sets'] });
    const { id } = created.body.share;
    const token = tokenFor(email);
    await asGuest('POST', '/api/v2/share/open', { token });
    // The resend holds the share's row, its COMMIT comes after the confirmation has read the old link.
    const c = await db.systemPool.connect();
    /** @type {ReturnType<typeof asGuest>} */
    let running;
    try {
      await c.query('BEGIN');
      await c.query('UPDATE shares SET token_hash = $2 WHERE id = $1', [id, 'f'.repeat(64)]);
      running = asGuest('POST', '/api/v2/share/confirm', { token, code: codeFor(email) });
      const { pid } = (await c.query('SELECT pg_backend_pid() AS pid')).rows[0];
      const waits = async () =>
        (await db.get('SELECT count(*)::int AS n FROM pg_stat_activity WHERE $1 = ANY (pg_blocking_pids(pid))', [pid]))
          .n > 0;
      assert.ok(await until(waits, 5000), 'the confirmation waits for the row');
      await c.query('COMMIT');
    } finally {
      c.release(true); // closes it: nothing of an unfinished transaction stays
    }
    const r = await running;
    assert.deepEqual([r.status, r.body.code], [400, 'share_code_invalid']);
    assert.equal((await db.get('SELECT count(*)::int AS n FROM share_sessions WHERE share_id = $1', [id])).n, 0);
  });

  await t.test('codes per share are limited; five wrong codes end the code', async () => {
    const email = `gast7_${P}@example.org`;
    await asOwner('POST', '/api/v2/shares', { email, invitee_name: 'Oma', views: ['sets'] });
    const token = tokenFor(email);
    for (let i = 0; i < 3; i++)
      assert.equal((await asGuest('POST', '/api/v2/share/open', { token })).status, 200, `request ${i + 1}`);
    assert.equal((await asGuest('POST', '/api/v2/share/open', { token })).status, 429, 'one address has three');
    const from = async (/** @type {string} */ ip) =>
      (await asGuest('POST', '/api/v2/share/open', { token }, { 'x-forwarded-for': ip })).status;
    assert.deepEqual(
      [await from('198.51.100.1'), await from('198.51.100.2'), await from('198.51.100.3')],
      [200, 200, 429],
    );
    const code = codeFor(email);
    const wrong = code === '00000000' ? '11111111' : '00000000';
    /** @param {string} given @param {string} ip */
    const tryCode = (given, ip) =>
      asGuest('POST', '/api/v2/share/confirm', { token, code: given }, { 'x-forwarded-for': ip });
    for (let i = 0; i < 5; i++) {
      const r = await tryCode(wrong, `198.51.100.${30 + (i >> 2)}`);
      assert.deepEqual([r.status, r.body.code], [400, 'share_code_invalid']);
    }
    assert.equal((await tryCode(wrong, '198.51.100.30')).status, 429, 'one address has four tries');
    const right = await tryCode(code, '198.51.100.32');
    assert.deepEqual([right.status, right.body.code], [400, 'share_code_invalid']);
  });

  await t.test(
    'the wanted detail reads: entries and history, per view, purchase points only when allowed',
    async () => {
      await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);
      await db.run(`INSERT INTO wanted (user_id, set_number, condition) VALUES ($1, '10001-1', 'U')`, [ownerId]);
      // With sets as well: a wanted-only share does not read the owner's purchases at all (migration 0157).
      const shown = await shareAndConfirm(`gast15_${P}@example.org`, ['wanted', 'sets', 'finances']);
      const hidden = await shareAndConfirm(`gast16_${P}@example.org`, ['wanted', 'sets'], {
        show_purchase_prices: false,
      });
      const setsOnly = await shareAndConfirm(`gast17_${P}@example.org`, ['sets']);
      /** @param {{ id: any; token: string; auth: { authorization: string; }; }} g @param {string} sn */
      const detail = async (g, sn) => asGuest('GET', `/api/v2/share/wanted/${sn}`, undefined, g.auth);

      const wanted = await detail(shown, '30003-1');
      assert.equal(wanted.status, 200, JSON.stringify(wanted.body));
      assert.deepEqual(
        wanted.body.items.map((/** @type {{ condition: unknown, set_number: unknown }} */ i) => [
          i.set_number,
          i.condition,
        ]),
        [['30003-1', 'N']],
      );
      assert.deepEqual(Object.keys(wanted.body.items[0]).sort(), [
        'condition',
        'created_at',
        'currency',
        'image',
        'image_local',
        'image_url',
        'market_price',
        'name',
        'num_parts',
        'owned',
        'pieces',
        'price_comparison_url',
        'set_number',
        'theme_id',
        'year',
      ]);
      assert.doesNotMatch(JSON.stringify(wanted.body), /voucher|storage/i);
      // The owner also holds 10001-1 with a purchase: its point stands in the history only when allowed.
      /** @param {{ status: number; body: any; cookie: string; }} r */
      const purchasePoints = r =>
        r.body.history_used
          .concat(r.body.history_new)
          .filter((/** @type {{ is_purchase_price: unknown }} */ p) => p.is_purchase_price);
      const held = await detail(shown, '10001-1');
      const plain = await detail(hidden, '10001-1');
      assert.equal(plain.status, 200, JSON.stringify(plain.body));
      assert.deepEqual(
        plain.body.items.map((/** @type {{ condition: unknown }} */ i) => i.condition),
        ['U'],
      );
      assert.equal(purchasePoints(held).length, 1, JSON.stringify(held.body.history_new));
      assert.deepEqual(purchasePoints(plain), [], 'the purchase point left without purchase prices');
      assert.equal(plain.body.by_condition.N?.purchase_price ?? null, null);
      // Not on the wanted list, another account's, or a share without the wanted list.
      assert.equal((await detail(shown, '20002-1')).status, 404);
      assert.equal((await detail(setsOnly, '30003-1')).status, 403);
      assert.equal((await asGuest('GET', '/api/v2/share/wanted/30003-1')).status, 401);
    },
  );

  await t.test('names in the invitation mail carry no address, domain or quote', async () => {
    const before = sent.length;
    /** @param {string} owner_name @param {string} invitee_name */
    const named = (owner_name, invitee_name) =>
      call(ownerSrv.base, 'POST', '/api/v2/shares', {
        password: OWNER_PASSWORD,
        email: `gast20_${P}@example.org`,
        invitee_name,
        owner_name,
        views: ['sets'],
      });
    const owner = await named('Bank www.evil.example', 'Oma');
    assert.deepEqual([owner.status, owner.body.code], [400, 'share_owner_name_invalid']);
    const invitee = await named('Lukas', 'Oma, see evil.example');
    assert.deepEqual([invitee.status, invitee.body.code], [400, 'share_name_invalid']);
    assert.equal(sent.length, before, 'a refused name sent mail');
  });

  await t.test('invitation mails are limited per account, a resend also per share', async () => {
    await freshInviteLimit(db);
    /** @param {number} n */
    const invite = n =>
      call(ownerSrv.base, 'POST', '/api/v2/shares', {
        password: OWNER_PASSWORD,
        email: `gast3${n}_${P}@example.org`,
        invitee_name: 'Oma',
        views: ['sets'],
      });
    const first = await invite(0);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const resend = () => call(ownerSrv.base, 'POST', `/api/v2/shares/${first.body.share.id}/resend`, {});
    for (let i = 0; i < 3; i++) assert.equal((await resend()).status, 200, `resend ${i + 1}`);
    const fourth = await resend();
    assert.deepEqual([fourth.status, fourth.body.code], [429, 'too_many_requests'], 'a fourth resend that day');
    // Three resends counted against the account as well: six more invitations reach the tenth mail.
    for (let n = 1; n <= 6; n++) assert.equal((await invite(n)).status, 200, `invitation ${n}`);
    const before = sent.length;
    const eleventh = await invite(7);
    assert.deepEqual([eleventh.status, eleventh.body.code], [429, 'too_many_requests']);
    assert.equal(sent.length, before, 'the refused invitation sent mail');
    await freshInviteLimit(db);
  });

  await t.test('repeated opens neither flood the log nor push out the confirmation', async () => {
    const g = await shareAndConfirm(`gast21_${P}@example.org`, ['sets']);
    const opened = async () =>
      (await db.get(`SELECT count(*)::int AS n FROM share_access_log WHERE share_id = $1 AND event = 'opened'`, [g.id]))
        .n;
    for (let i = 0; i < 10; i++)
      assert.equal((await asGuest('GET', '/api/v2/share/info', undefined, g.auth)).status, 200);
    assert.equal(await opened(), 0, 'opens within the hour of the confirmation are logged');
    // Each open an hour after the last one counts; sixty of them leave the confirmation in place.
    for (let i = 0; i < 60; i++) {
      await db.run(`UPDATE share_sessions SET last_used_at = now() - interval '2 hours' WHERE share_id = $1`, [g.id]);
      assert.equal((await asGuest('GET', '/api/v2/share/info', undefined, g.auth)).status, 200);
    }
    assert.equal(await opened(), 50, 'the opens are kept bounded');
    const mine = (await asOwner('GET', '/api/v2/shares')).body.shares.find(
      (/** @type {{ id: unknown }} */ x) => x.id === g.id,
    );
    assert.ok(
      mine.recent.some((/** @type {{ event: unknown }} */ e) => e.event === 'confirmed'),
      `the confirmation left the owner's view: ${JSON.stringify(mine.recent)}`,
    );
  });

  await t.test('the database opens only the shared views and writes nothing', async tt => {
    const WEB_URL = process.env.TEST_DB_WEB_URL;
    if (!WEB_URL || WEB_URL === process.env.TEST_DB_SU_URL)
      return missingPrecondition(tt, 'die Rollen sind nur unter npm test getrennt');
    const g = await shareAndConfirm(`gast8_${P}@example.org`, ['sets']);
    const secret = g.auth.authorization.slice(6);
    const c = new Client({ connectionString: WEB_URL });
    await c.connect();
    try {
      await c.query('BEGIN');
      assert.equal((await c.query(GUEST_PROOF, [secret])).rows[0].o, ownerId);
      /** @param {string} sql */
      const rows = async sql => (await c.query(sql, [ids])).rows;
      assert.deepEqual(await rows('SELECT user_id, set_number FROM sets WHERE user_id = ANY($1)'), [
        { user_id: ownerId, set_number: '10001-1' },
      ]);
      assert.deepEqual(await rows('SELECT set_number FROM wanted WHERE user_id = ANY($1)'), []);
      assert.deepEqual(await rows('SELECT id FROM vouchers WHERE user_id = ANY($1)'), []);
      assert.deepEqual(await rows('SELECT id FROM storage_locations WHERE user_id = ANY($1)'), []);
      assert.deepEqual(await rows('SELECT id FROM shares WHERE user_id = ANY($1)'), []);
      assert.deepEqual(
        await rows('SELECT share_id FROM share_sessions WHERE share_id > 0 AND $1::int[] IS NOT NULL'),
        [],
      );
      assert.equal((await c.query('SELECT row_security_account() AS a')).rows[0].a, null);
      await c.query('SAVEPOINT w');
      await assert.rejects(
        c
          .query(`UPDATE public.sets SET storage_id = NULL WHERE user_id = $1 RETURNING 1`, [ownerId])
          .then((/** @type {{ rowCount: unknown }} */ r) => {
            if (!r.rowCount) throw new Error('row-level security: nothing updated');
          }),
        /row-level security/,
      );
      await c.query('ROLLBACK TO SAVEPOINT w');
      await assert.rejects(
        c.query(`INSERT INTO public.sets (user_id, set_number) VALUES ($1, '40004-1')`, [ownerId]),
        /row-level security/,
      );
      await c.query('ROLLBACK TO SAVEPOINT w');
      // The masked views under the same names take no write either.
      await assert.rejects(
        c.query(`UPDATE sets SET set_number = '40004-1' WHERE user_id = $1`, [ownerId]),
        /permission denied|read only/,
      );
      await c.query('ROLLBACK');
      // A wrong secret proves nothing, and proving an account afterwards drops the share proof.
      await c.query('BEGIN');
      assert.equal((await c.query('SELECT prove_share($1) AS o', ['falsch'])).rows[0].o, null);
      assert.deepEqual(await rows('SELECT set_number FROM sets WHERE user_id = ANY($1)'), []);
      await c.query('SELECT prove_share($1)', [secret]);
      await c.query('SELECT prove_account(NULL)');
      assert.deepEqual(await rows('SELECT set_number FROM sets WHERE user_id = ANY($1)'), []);
      await c.query('ROLLBACK');
    } finally {
      await c.end();
    }
  });

  await t.test('without the finances no share shows purchase prices, whatever the app sent', async tt => {
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);
    // Released apps send the switch as on for every share; its owner sees it only beside the finances.
    const g = await shareAndConfirm(`gast20_${P}@example.org`, ['sets', 'parts'], { show_purchase_prices: true });
    const flag = async () => (await db.get('SELECT show_purchase_prices AS p FROM shares WHERE id = $1', [g.id])).p;
    assert.equal(await flag(), false, 'stored as sent');
    // A share from before the rule: the row still says yes.
    await db.run('UPDATE shares SET show_purchase_prices = true WHERE id = $1', [g.id]);
    const listed = (await asOwner('GET', '/api/v2/shares')).body.shares.find(
      (/** @type {{ id: unknown }} */ s) => s.id === g.id,
    );
    assert.equal(listed.show_purchase_prices, false, 'the owner is told otherwise');
    const info = await asGuest('GET', '/api/v2/share/info', undefined, g.auth);
    assert.equal(info.body.share.show_purchase_prices, false);
    for (const url of [
      'sets',
      'sets/10001-1',
      'sets/10001-1/acquisitions',
      'sets/10001-1/price-history',
      'parts/manual',
    ]) {
      const r = await asGuest('GET', `/api/v2/share/${url}`, undefined, g.auth);
      assert.equal(r.status, 200, `${url}: ${JSON.stringify(r.body)}`);
      assert.ok(!JSON.stringify(r.body).includes('49.5'), `${url}: a purchase price leaked`);
    }
    const WEB_URL = process.env.TEST_DB_WEB_URL;
    if (!WEB_URL || WEB_URL === process.env.TEST_DB_SU_URL)
      return missingPrecondition(tt, 'die Rollen sind nur unter npm test getrennt');
    const c = new Client({ connectionString: WEB_URL });
    await c.connect();
    try {
      await c.query('BEGIN');
      await c.query(GUEST_PROOF, [g.auth.authorization.slice(6)]);
      const rows = (await c.query('SELECT purchase_price FROM set_acquisitions WHERE user_id = $1', [ownerId])).rows;
      assert.deepEqual(rows, [{ purchase_price: null }], 'the database shows the price');
    } finally {
      await c.end();
    }
    // The migration clears such rows.
    const file = path.join(__dirname, '..', '..', 'db', 'migrations', '0301-share-prices-with-finances.sql');
    await db.exec(fs.readFileSync(file, 'utf8'));
    assert.equal(await flag(), false, 'the migration leaves the row');
  });

  await t.test('the database masks purchase prices and storage for a guest', async tt => {
    const WEB_URL = process.env.TEST_DB_WEB_URL;
    if (!WEB_URL || WEB_URL === process.env.TEST_DB_SU_URL)
      return missingPrecondition(tt, 'die Rollen sind nur unter npm test getrennt');
    const views = ['sets', 'parts', 'minifigs', 'finances'];
    await db.run(`DELETE FROM rate_limit_attempts WHERE key LIKE 'share-%'`);
    const g = await shareAndConfirm(`gast13_${P}@example.org`, views);
    const c = new Client({ connectionString: WEB_URL });
    await c.connect();
    /** @param {boolean} prices @param {string} sql */
    const read = async (prices, sql) => {
      await db.run('UPDATE shares SET show_purchase_prices = $2 WHERE id = $1', [g.id, prices]);
      await c.query('BEGIN');
      try {
        await c.query(GUEST_PROOF, [g.auth.authorization.slice(6)]);
        return (await c.query(sql, [ownerId])).rows;
      } finally {
        await c.query('ROLLBACK');
      }
    };
    try {
      const prices = 'SELECT quantity, purchase_price::float AS price FROM set_acquisitions WHERE user_id = $1';
      assert.deepEqual(await read(true, prices), [{ quantity: 2, price: 49.5 }]);
      assert.deepEqual(await read(false, prices), [{ quantity: 2, price: null }], 'the price stays hidden');
      for (const table of ['sets', 'parts', 'minifigs']) {
        const rows = await read(true, `SELECT storage_id FROM ${table} WHERE user_id = $1`);
        assert.ok(rows.length > 0, `${table}: no rows`);
        assert.deepEqual(
          new Set(rows.map((/** @type {{ storage_id: unknown }} */ r) => r.storage_id)),
          new Set([null]),
          `${table}: storage shown`,
        );
      }
      // The purchase day tells as much as the price: hidden under the same switch.
      for (const table of ['set_acquisitions', 'part_acquisitions', 'minifig_acquisitions']) {
        const days = `SELECT created_at, day FROM ${table} WHERE user_id = $1`;
        const shown = await read(true, days);
        assert.ok(
          shown.length > 0 && shown.every((/** @type {{ created_at: null; }} */ r) => r.created_at !== null),
          `${table}: no days with prices`,
        );
        const hidden = (await read(false, days)).flatMap((/** @type {{ created_at: unknown, day: unknown }} */ r) => [
          r.created_at,
          r.day,
        ]);
        assert.deepEqual(new Set(hidden), new Set([null]), `${table}: purchase day shown without prices`);
      }
      // Past the views, the base tables open nothing to a share proof.
      assert.deepEqual(await read(true, 'SELECT id FROM public.set_acquisitions WHERE user_id = $1'), []);
      assert.deepEqual(await read(true, 'SELECT id FROM public.parts WHERE user_id = $1'), []);
    } finally {
      await c.end();
    }
  });
});
