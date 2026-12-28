/**
 * The guest routes of a share draw from a budget of their own per share (src/shares/guestBudget.ts):
 * a guest loop gets 429 once the share's budget is used up, the value curve has a smaller one on top
 * (the finances' lists do not: the page reads them with every visit), and none of it counts against
 * the owner's account budget.
 *
 * Counter-checks (each alone):
 *   A  in src/shares/http/guestGuard.ts the call to guestBudget() removed → red: “a used-up share
 *      budget answers 429” (200)
 *   B  in claimGuestBudget() the finances budget left out → red: “the finances view has its own
 *      smaller budget” (200)
 *   C  (15.12.2026) in routes/api/shareGuest.ts /share/finances/sets behind guest('finances', true) → red:
 *      “the finances view has its own smaller budget” (429 for the list)
 *   D  the guests' finances queued under the signed-in account (pageQueue without accountOf in shareGuest.ts) → red:
 *      “the guests of an owner queue apart from him” (200: a guest has no account, so nothing waits)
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
const db = S.testData();
const { GUEST_BUDGET, GUEST_FINANCES_BUDGET } = _req('src/shares/guestBudget.js');
const { queueForPage, PAGE_QUEUE } = _req('src/http/accountLimit.js');

const { OWNER_PASSWORD, ownerHash } = require('../helpers/share-owner');

const sent = mailFake();
const P = process.pid;

test('a budget per share for the guest routes', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const name = `gb_owner_${P}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const ownerId = (
    await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id`, [name, await ownerHash()])
  ).id;
  await db.run(`INSERT INTO sets (user_id, set_number) VALUES ($1, '10001-1')`, [ownerId]);
  const leaveMail = await enterMailServer(db);
  t.after(async () => {
    await leaveMail();
    await db.run('DELETE FROM users WHERE id = $1', [ownerId]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  const ownerSrv = testServer(_req, { session: { userId: ownerId }, t });
  const guestSrv = testServer(_req, { t });
  /** @param {string} base @param {string} method @param {string} url @param {unknown} [body] */
  const call = async (base, method, url, body, headers = {}) => {
    const r = await fetch(`${base}${url}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return {
      status: r.status,
      body: await r.json().catch(() => /** @type {null} */ (null)),
      retry: r.headers.get('retry-after'),
    };
  };
  const email = `gb_${P}@example.org`;
  const created = await call(ownerSrv.base, 'POST', '/api/v2/shares', {
    password: OWNER_PASSWORD,
    email,
    invitee_name: 'Oma',
    views: ['sets', 'finances'],
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const share = created.body.share.id;
  const token = /\/share#t=([A-Za-z0-9_-]{43})/.exec(sent.find(m => m.to === email).text)[1];
  assert.equal((await call(guestSrv.base, 'POST', '/api/v2/share/open', { token })).status, 200);
  const code = /\b(\d{8})\b/.exec([...sent].reverse().find(m => m.to === email && !/share#t=/.test(m.text)).text)[1];
  const confirmed = await call(guestSrv.base, 'POST', '/api/v2/share/confirm', { token, code, client: 'app' });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  const auth = { authorization: `Share ${confirmed.body.guest_token}` };
  /** @param {string} url */
  const asGuest = url => call(guestSrv.base, 'GET', url, undefined, auth);
  /** The counter as a long guest loop would have left it.
   * @param {string} key
   * @param {number} n
   */
  const usedUp = (key, n) =>
    db.run(
      `INSERT INTO rate_limit_attempts (key, count, first_at, last_at) VALUES ($1, $2, NOW(), NOW())
       ON CONFLICT (key) DO UPDATE SET count = $2, first_at = NOW(), last_at = NOW()`,
      [key, n],
    );
  const clear = () =>
    db.run('DELETE FROM rate_limit_attempts WHERE key = ANY($1)', [[`share-api|${share}`, `share-finances|${share}`]]);

  await t.test('a used-up share budget answers 429', async () => {
    await clear();
    const sets = await asGuest('/api/v2/share/sets');
    assert.equal(sets.status, 200, JSON.stringify(sets.body));
    assert.equal(sets.body.sets.length, 1, 'the guest reads the set');
    await usedUp(`share-api|${share}`, GUEST_BUDGET);
    const r = await asGuest('/api/v2/share/sets');
    assert.deepEqual([r.status, r.body.code], [429, 'too_many_requests']);
    assert.ok(Number(r.retry) > 0, 'Retry-After');
  });

  await t.test('the finances view has its own smaller budget', async () => {
    await clear();
    await usedUp(`share-finances|${share}`, GUEST_FINANCES_BUDGET);
    assert.equal((await asGuest('/api/v2/share/finances')).status, 429);
    assert.equal((await asGuest('/api/v2/share/finances/overview?period=max')).status, 429);
    assert.equal((await asGuest('/api/v2/share/sets')).status, 200, 'the other views go on');
    // The finances' tables come with every visit of the page; only the value curve is the expensive read.
    assert.equal((await asGuest('/api/v2/share/finances/sets')).status, 200, 'the finances list');
  });

  await t.test('the guests of an owner queue apart from him', async () => {
    await clear();
    const n = PAGE_QUEUE.running + PAGE_QUEUE.waiting;
    const places = Array.from({ length: n }, () => queueForPage(ownerId, 'guestFinances'));
    for (const path of ['', '/overview', '/sets', '/parts', '/minifigs'])
      assert.equal((await asGuest(`/api/v2/share/finances${path}`)).status, 429, path);
    assert.equal((await call(ownerSrv.base, 'GET', '/api/v2/finance/overview')).status, 200);
    for (const place of places) (await place)?.();
    await clear();
    assert.equal((await asGuest('/api/v2/share/finances/sets')).status, 200);
  });

  await t.test("the guest's requests leave the owner's budget alone", async () => {
    const row = await db.get('SELECT units FROM api_budget WHERE user_id = $1', [ownerId]);
    const before = row?.units ?? 0;
    await clear();
    for (let i = 0; i < 5; i++) assert.equal((await asGuest('/api/v2/share/info')).status, 200);
    const after = (await db.get('SELECT units FROM api_budget WHERE user_id = $1', [ownerId]))?.units ?? 0;
    assert.equal(after, before);
    await clear();
  });
});
