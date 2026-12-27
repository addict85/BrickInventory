/**
 * Joining a household needs the invitation code and a fresh step-up proof (password, or the
 * second factor's code when one is active), and the owner gets a mail. Afterwards the main
 * account reads and writes the stock.
 *
 * Counter-checks (measured on 28.10.2026):
 *   B  the hint mail not sent → red: “linked with the password, and the owner learns about it”
 * Counter-check (measured 01.11.2026): maskAddress() bypassed in the mailer's console path
 *   → red: “linked with the password, and the owner learns about it”
 * Counter-check (measured 04.11.2026): accountThrottled() removed from redeem/pruefen
 *   → red: “checking a code is throttled per account” (200 instead of 429)
 * Counter-checks (measured 01.12.2026): requireStepUp() removed from the redeem route → red:
 *   “without proof no link”, “linked with the password …” and “with a second factor its code …”;
 *   requireStepUp() reading `code` instead of `factor_code` → red: “with a second factor its code …”
 *
 * Counter-check (measured 23.12.2026, patch under test-counterchecks/):
 *   C  sys_household_inviter() (0224) without `used_at IS NULL` → red: “a used code answers like an unknown
 *      one” (the check names the inviter)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
require('../helpers/system-frame');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';

const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { testServer } = require('../helpers/server');
const db = testData();
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));

const PASS = 'eigenes-Passwort-1';
const MAIN = `beitritt_haupt_${process.pid}`,
  KIND = `beitritt_kind_${process.pid}`,
  MAIN2 = `beitritt_haupt2_${process.pid}`;

test('join household', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = ANY($1)', [[MAIN, KIND, MAIN2]]);
  const hash = await bcrypt.hash(PASS, 4);
  /** @param {string} n */
  const create = async n =>
    (
      await db.get(
        `INSERT INTO users (username, email, password_hash, is_active, email_verified)
    VALUES ($1, $2, $3, true, true) RETURNING id`,
        [n, `${n}@example.org`, hash],
      )
    ).id;
  const main = await create(MAIN),
    kind = await create(KIND),
    main2 = await create(MAIN2);
  await db.run("DELETE FROM global_settings WHERE key LIKE 'smtp_%'");
  const checkCounter = () =>
    db.run('DELETE FROM rate_limit_attempts WHERE key = $1', [`household-check|konto:${kind}`]);
  await checkCounter();
  t.after(async () => {
    await checkCounter();
    await db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1', [`%-bestaetigen|${kind}|%`]);
    await db.run('DELETE FROM users WHERE id = ANY($1)', [[main, kind, main2]]);
    await db.pool.end().catch(() => {});
  });
  const { createInvitation } = {
    ..._req('src/household/rules.js'),
    ..._req('src/household/household.js'),
    ...require('../helpers/sources').testArea('household'),
  };
  const { base } = testServer(_req, { session: { userId: kind }, t });
  /** @param {unknown} body */
  const redeemIt = body =>
    fetch(`${base}/api/v2/settings/household/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then(async r => ({ status: r.status, body: await r.json() }));
  const linkedOne = async () =>
    !!(await db.get('SELECT 1 FROM account_links WHERE main_user_id = $1 AND sub_user_id = $2', [main, kind]));

  await t.test('checking a code is throttled per account', async () => {
    const { code } = await createInvitation(main);
    const check = () =>
      fetch(`${base}/api/v2/settings/household/redeem/check`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      }).then(async r => ({ status: r.status, body: await r.json() }));
    const first = await check();
    assert.deepEqual([first.status, first.body.inviter?.username], [200, MAIN], JSON.stringify(first.body));
    for (let i = 1; i < 30; i++) assert.equal((await check()).status, 200, `Check ${i + 1}`);
    const r = await check();
    assert.deepEqual([r.status, r.body.code], [429, 'too_many_requests'], JSON.stringify(r.body));
    assert.equal(r.body.inviter, undefined, 'when throttled the response names nobody');
    await checkCounter();
  });

  await t.test('no link without a valid code', async () => {
    const r = await redeemIt({ code: 'XXXX-XXXX-XXXX-XXXX', password: PASS });
    assert.ok(r.status >= 400 && r.status < 500, JSON.stringify(r.body));
    assert.equal(await linkedOne(), false);
  });

  await t.test('without proof no link', async () => {
    const { code } = await createInvitation(main);
    const r = await redeemIt({ code });
    assert.deepEqual([r.status, r.body.code, r.body.step_up], [400, 'current_password_required', 'password']);
    assert.equal(await linkedOne(), false);
  });

  /** The code of the successful join: used up from then on. */
  let usedCode = '';
  await t.test('linked with the password, and the owner learns about it', async () => {
    const { code } = await createInvitation(main);
    usedCode = code;
    /** @type {string[]} */
    const lines = [];
    const original = console.log;
    console.log = (...a) => {
      lines.push(a.join(' '));
    };
    let r;
    try {
      r = await redeemIt({ code, password: PASS });
      for (let i = 0; i < 50 && !lines.some(line => line.includes('To:')); i++)
        await new Promise(f => setTimeout(f, 50));
    } finally {
      console.log = original;
    }
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await linkedOne(), true);
    // The console lands in app_logs: the address only stands there masked.
    assert.ok(
      lines.some(line => line.includes(`To:      ${KIND[0]}…@example.org`)),
      lines.join('\n'),
    );
    assert.ok(!lines.some(line => line.includes(`${KIND}@`)), 'the full address is in the log');
    assert.ok(
      lines.some(line => /household/i.test(line)),
      'Subject is missing',
    );
  });

  await t.test('a used code answers like an unknown one', async () => {
    assert.ok(usedCode, 'the join before did not run');
    // The request id differs per response and says nothing about the code.
    const plain = (/** @type {{ status: number, body: Record<string, unknown> }} */ r) => {
      const { request_id: _, ...body } = r.body;
      return { status: r.status, body };
    };
    const check = (/** @type {string} */ code) =>
      fetch(`${base}/api/v2/settings/household/redeem/check`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
      }).then(async r => plain({ status: r.status, body: await r.json() }));
    const unknown = 'XXXX-XXXX-XXXX-XXXX';
    const [usedCheck, unknownCheck] = [await check(usedCode), await check(unknown)];
    assert.equal(usedCheck.body.inviter, undefined, 'a used code still names the inviter');
    assert.deepEqual(usedCheck, unknownCheck);
    const [usedRedeem, unknownRedeem] = [
      plain(await redeemIt({ code: usedCode, password: PASS })),
      plain(await redeemIt({ code: unknown, password: PASS })),
    ];
    assert.deepEqual([usedRedeem.status, usedRedeem.body.code], [409, 'invite_code_expired']);
    assert.deepEqual(usedRedeem, unknownRedeem);
    await checkCounter();
  });

  await t.test('with a second factor its code, not the password', async () => {
    const zf = _req('src/factors/secondFactor.js');
    const secret = await zf.beginSetup(kind);
    assert.ok(Array.isArray(await zf.confirmSetup(kind, zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now())))));
    const { code } = await createInvitation(main2);
    const onlyPassword = await redeemIt({ code, password: PASS });
    assert.deepEqual([onlyPassword.status, onlyPassword.body.code], [400, 'second_factor_required']);
    const factorCode = zf.hotp(zf.fromBase32(secret), zf.timeStep(Date.now()) + 1);
    // Wait for the hint mail: written to stdout late, it disturbs the test run.
    /** @type {string[]} */
    const lines = [];
    const original = console.log;
    console.log = (/** @type {unknown[]} */ ...a) => {
      lines.push(a.join(' '));
    };
    let withIt;
    try {
      withIt = await redeemIt({ code, factor_code: factorCode });
      for (let i = 0; i < 50 && !lines.some(line => line.includes('To:')); i++)
        await new Promise(f => setTimeout(f, 50));
    } finally {
      console.log = original;
    }
    assert.equal(withIt.status, 200, JSON.stringify(withIt.body));
  });
});
