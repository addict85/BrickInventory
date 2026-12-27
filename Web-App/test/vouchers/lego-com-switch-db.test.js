/**
 * LEGO_COM_REQUESTS=0: no request reaches LEGO's own hosts. The balance button refuses with
 * balance_lookup_off before the throttle, the nightly run checks no card, the LEGO client itself
 * refuses, and a LEGO-hosted instruction PDF is not downloaded while other hosts still are.
 * Switched back on, the button queries LEGO again. LEGO is replaced at the wiring (testSources).
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  the balanceLookupOn() check removed from checkBalance() (src/vouchers/service.ts) → red:
 *      “switched off: the balance button refuses …” (200 and a lookup at LEGO)
 * Counter-checks (planned, verify in test phase):
 *   B  the early return removed from nightlyBalances() (src/vouchers/nightlyBalances.ts) → red:
 *      “switched off: the nightly run …” (cards checked)
 *   C  gatedDownload in buildSources() (src/externalSources/sources.ts) replaced by downloadFile → red:
 *      “switched off: a LEGO-hosted file …” (true from the existing file)
 *   D  gatedLegoFetch replaced by legoFetch → red: “switched off: the LEGO client itself refuses”
 *   E  `legoComRequests: () => config.legoComRequests` dropped from startup/wiring.ts → red:
 *      “switched off: the balance button refuses …” (the services default to on)
 *   F  balanceLookupOn() without the setting (src/externalSources/area.ts) → red: “the administrator’s switch …”
 *   G  `balance_lookup_off` dropped from getVouchers() (routes/api/vouchers.ts) → red: “switched off: the balance
 *      button refuses …” (the list says nothing)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const {
  buildAndRequire,
  testData,
  testSources,
  testServices,
  testContext,
  testAccess,
  asAccount,
  environment,
} = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const S = _req('src/vouchers/balanceThrottle.js');

const response = (/** @type {object} */ json, /** @type {string[]} */ cookies = []) => ({
  ok: true,
  status: 200,
  text: async () => JSON.stringify(json),
  json: async () => json,
  headers: { getSetCookie: () => cookies },
});
const jwt = () =>
  `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString('base64url')}.x`;

/** Every call the stand-in for www.lego.com receives. @type {string[]} */
const calls = [];
testSources(null, {
  legoFetch: async (/** @type {string} */ url) => {
    calls.push(String(url));
    if (String(url).includes('/Login')) return response({}, [`gqauth=${jwt()}; Path=/`]);
    return response({ data: { giftCard: { balance: { centAmount: 1250, currencyCode: 'CHF' } } } });
  },
});

async function throttleFree() {
  await S.forgetThrottle();
  testContext('vouchers')
    .compartments.slot('voucherBalanceSessions', () => new Map())
    .clear();
}

/** Clients without keys or quota: the download gate decides before any of them is asked. */
const throttle = { waitForSlot: async () => {}, throttle: () => {} };
const clients = {
  key: async () => '',
  count: async () => ({ allowed: true, count: 0, limit: 1 }),
  quotaStatus: async () => ({ count: 0, limit: 1, remaining: 1 }),
  throttle: { foreground: throttle, background: throttle },
  bricksetReserve: async () => ({ attempt: 0, queued: false, atMost: 0 }),
  bricksetForgotten: async () => {},
};

test('LEGO_COM_REQUESTS switches every request to LEGO off', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  // Off on a new installation (migration 0322).
  await db.run(
    `INSERT INTO global_settings (key, value) VALUES ('gift_card_balance_lookup', '1') ON CONFLICT DO NOTHING`,
  );
  const name = `lego-off-${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const uid = (await db.get(`INSERT INTO users (username, password_hash) VALUES ($1, 'x') RETURNING id`, [name])).id;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lego-off-'));
  t.after(async () => {
    environment({ LEGO_COM_REQUESTS: undefined });
    fs.rmSync(dir, { recursive: true, force: true });
    await db.run('DELETE FROM users WHERE id = $1', [uid]);
    await testAccess()
      .notification.close()
      .catch(() => {});
    await db.pool.end().catch(() => {});
  });
  const number = `50450763744${String(process.pid % 1000).padStart(3, '0')}77777`;
  const card = await asAccount(uid, () =>
    testServices().vouchers.createVoucher(uid, { number, pin: '1234', amount: 50 }),
  );
  const srv = testServer(_req, { session: { userId: uid }, t });
  const query = async () => {
    const r = await fetch(`${srv.base}/api/v2/vouchers/${card.id}/balance`, { method: 'POST' });
    return { status: r.status, d: await r.json() };
  };
  /** What the voucher page of an ordinary account learns about the switch. */
  const listSaysOff = async () => (await (await fetch(`${srv.base}/api/v2/vouchers`)).json()).balance_lookup_off;

  await t.test('switched off: the balance button refuses before asking LEGO', async () => {
    environment({ LEGO_COM_REQUESTS: '0' });
    await throttleFree();
    calls.length = 0;
    const { status, d } = await query();
    assert.equal(status, 400, JSON.stringify(d));
    assert.equal(d.code, 'balance_lookup_off');
    assert.deepEqual(calls, []);
    assert.equal(await listSaysOff(), true);
  });

  await t.test('switched off: the nightly run checks no card', async () => {
    calls.length = 0;
    const { nightlyBalances } = _req('src/vouchers/nightlyBalances.js');
    const report = await testServices().jobQueue.runAsJobAccount({ type: 'voucher_balances', user_id: null }, () =>
      nightlyBalances(testContext('vouchers'), undefined, async () => {}),
    );
    assert.deepEqual([report.checked, report.removed, report.failed], [0, 0, 0]);
    assert.deepEqual(calls, []);
  });

  await t.test('switched on again: the button asks LEGO and shows the balance', async () => {
    environment({ LEGO_COM_REQUESTS: '1' });
    await throttleFree();
    calls.length = 0;
    const { status, d } = await query();
    assert.equal(status, 200, JSON.stringify(d));
    assert.equal(d.voucher.amount, 12.5);
    assert.equal(await listSaysOff(), false);
    assert.ok(calls.length > 0);
  });

  await t.test(
    'the administrator’s switch alone also stops the button and the nightly run; a new installation is off',
    async () => {
      const { nightlyBalances } = _req('src/vouchers/nightlyBalances.js');
      const nightly = () =>
        testServices().jobQueue.runAsJobAccount({ type: 'voucher_balances', user_id: null }, () =>
          nightlyBalances(testContext('vouchers'), undefined, async () => {}),
        );
      for (const row of [`UPDATE global_settings SET value = '0'`, 'DELETE FROM global_settings']) {
        await db.run(`${row} WHERE key = 'gift_card_balance_lookup'`);
        await throttleFree();
        calls.length = 0;
        const { status, d } = await query();
        assert.deepEqual([status, d.code], [400, 'balance_lookup_off'], row);
        assert.equal(await listSaysOff(), true, row);
        assert.equal((await nightly()).checked, 0, row);
        assert.deepEqual(calls, [], row);
      }
    },
  );

  await t.test('switched off: a LEGO-hosted file is not fetched, other hosts are', async () => {
    const { buildSources } = _req('src/externalSources/sources.js');
    let on = false;
    const sources = buildSources(clients, () => on);
    // An existing usable file: the real download answers true without any network.
    const file = path.join(dir, 'present.pdf');
    fs.writeFileSync(file, Buffer.alloc(200, 0x25));
    assert.equal(await sources.downloadFile('https://assets.lego.com/x/6000000.pdf', file), false);
    assert.equal(await sources.downloadFile('https://bdpinstructions.s3.amazonaws.com/75192.pdf', file), false);
    assert.equal(await sources.downloadFile('https://cdn.rebrickable.com/media/x.pdf', file), true);
    on = true;
    assert.equal(await sources.downloadFile('https://assets.lego.com/x/6000000.pdf', file), true);
  });

  await t.test('switched off: the LEGO client itself refuses', async () => {
    const { buildSources } = _req('src/externalSources/sources.js');
    const sources = buildSources(clients, () => false);
    await assert.rejects(sources.legoFetch('https://www.lego.com/api/graphql/Login'), /switched off/);
  });
});
