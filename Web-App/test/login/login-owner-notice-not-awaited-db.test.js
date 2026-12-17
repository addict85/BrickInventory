/**
 * The owner's notices on a refused login (unlock link above the daily limit, lock hint at the fifth
 * failure) cost queries only an existing account runs. The answer must not wait for them, or its time
 * tells an account from an unknown name (security review 5, W1). Their queries are slowed here by
 * 1.5 s: the existing account's answer may not take half of that longer than the unknown name's. The
 * wide margin keeps a loaded machine (a few hundred ms of jitter) from looking like an awaited notice.
 *
 * Counter-checks (measured 02.12.2026, each alone):
 *   A  in overDailyLimit() `await offerRelease(…)` again → red: "above the daily limit …" (known 836 ms, unknown 48 ms)
 *   B  in failedAttempt() the `sperr-hinweis` check awaited again → red: "at the fifth failure …" (known 423 ms, unknown 23 ms)
 *   C  (17.12.2026, SLOW_MS 1500) A again → red: "above the daily limit …"
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { environment, testData, buildAndRequire, testServices, replaceServices } = require('../helpers/sources');

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
environment({ SESSION_SECRET: 'test-secret-lang-genug-fuer-die-pruefung', APP_BASE_URL: 'http://localhost' });

const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const { sleep } = require('../helpers/time');
const db = testData();

const SLOW_MS = 1500;
/** @type {string[]} */
const slowed = [];

test.after(() => db.pool.end().catch(() => {}));

test('a refused login does not wait for the owner notices', { concurrency: 1 }, async t => {
  if (!(await dataOrSkip(t, _req))) return;
  const original = testServices().throttle.countInWindow;
  replaceServices('throttle', {
    countInWindow: async (/** @type {string} */ key, /** @type {number} */ minutes) => {
      if (/^(freigabe-mail|sperr-hinweis)\|/.test(key)) {
        slowed.push(key.split('|')[0] ?? '');
        await sleep(SLOW_MS);
      }
      return original(key, minutes);
    },
  });
  // Without a factor the notices go on to their throttle queries instead of stopping at the factor.
  replaceServices('factors', { isActive: async () => false });

  const { searchValue } = _req('src/infra/secret.js');
  const { hashPassword } = _req('src/account/credentials/passwordHash.js');
  const P = process.pid;
  // One pair per state: the counters per name of the first would shift the second's fifth failure.
  const [known, known5] = [`notice_known_${P}`, `notice_known5_${P}`];
  const [unknown, unknown5] = [`notice_nobody_${P}`, `notice_nobody5_${P}`];
  const hash = await hashPassword('richtigesPasswort1');
  /** @type {number[]} */
  const ids = [];
  for (const name of [known, known5]) {
    await db.run('DELETE FROM users WHERE username = $1', [name]);
    const row = await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified)
       VALUES ($1, $2, $3, true, true) RETURNING id`,
      [name, `${name}@example.org`, hash],
    );
    ids.push(row.id);
  }
  const id = ids[0];
  t.after(() => db.run('DELETE FROM users WHERE id = ANY($1)', [ids]).catch(() => {}));
  const keys = [`login-tag|konto:${id}`, `login-tag|name:${searchValue('anmeldename', unknown)}`];
  t.after(() => db.run('DELETE FROM rate_limit_attempts WHERE key = ANY($1)', [keys]).catch(() => {}));

  let ip = 1;
  /** One refused attempt from its own address and its duration in ms. @param {string} name @param {string} [address] */
  const attempt = async (name, address = `198.51.100.${ip++}`) => {
    const start = process.hrtime.bigint();
    const r = await testServices().login.checkCredentials({ ip: address }, name, 'falschesPasswort9');
    assert.ok(!r.ok, 'precondition: refused');
    return Number(process.hrtime.bigint() - start) / 1e6;
  };

  await t.test('above the daily limit the known name answers as fast as the unknown one', async () => {
    for (const key of keys)
      await db.run(
        `INSERT INTO rate_limit_attempts (key, count, first_at, last_at) VALUES ($1, 50, NOW(), NOW())
         ON CONFLICT (key) DO UPDATE SET count = 50, first_at = NOW(), last_at = NOW()`,
        [key],
      );
    slowed.length = 0;
    const unknownMs = await attempt(unknown);
    const knownMs = await attempt(known);
    await sleep(SLOW_MS + 100);
    assert.ok(slowed.includes('freigabe-mail'), 'precondition: the unlock link was considered');
    assert.ok(knownMs - unknownMs < SLOW_MS / 2, `known ${knownMs} ms, unknown ${unknownMs} ms`);
    await db.run('DELETE FROM rate_limit_attempts WHERE key = ANY($1)', [keys]);
  });

  await t.test('at the fifth failure the known name answers as fast as the unknown one', async () => {
    /** @type {Record<string, number>} */
    const fifth = {};
    for (const name of [unknown5, known5]) {
      const address = `198.51.101.${ip++}`;
      for (let i = 0; i < 4; i++) await attempt(name, address);
      slowed.length = 0;
      fifth[name] = await attempt(name, address);
    }
    await sleep(SLOW_MS + 100);
    assert.ok(slowed.includes('sperr-hinweis'), 'precondition: the lock hint was considered');
    const knownMs = fifth[known5] ?? 0,
      unknownMs = fifth[unknown5] ?? 0;
    assert.ok(knownMs - unknownMs < SLOW_MS / 2, `known ${knownMs} ms, unknown ${unknownMs} ms`);
  });
});
