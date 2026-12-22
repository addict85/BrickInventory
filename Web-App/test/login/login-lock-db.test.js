/**
 * Login lock: per address AND per username — and the address only comes
 * from X-Forwarded-For when a trusted proxy stands in front.
 *
 * Counter-checks (measured on 25.10.):
 *   A  counter per name removed in loginAllowed → red: “lock per username applies across all addresses” (since 28.10. per account with growing wait time)
 *   B  server.ts again with `trust proxy` 1 instead of proxyTrust() → red:
 *      “server.ts: TRUST_PROXY=false — X-Forwarded-For is ignored”
 *   C  proxyTrust('') delivers true → red: “proxyTrust: whom X-Forwarded-For is believed”
 *   D  (27.10.) default again with uniquelocal → red: “proxyTrust: whom X-Forwarded-For is believed”
 *   E  (27.10.) exception for known devices removed → red: “the lock per name does not lock out the owner”
 *   E2 (17.12.2026) loginAllowed() keys “known” by the address again instead of the device cookie
 *      → red: the same test (“a stranger behind the owner’s address waits too …”)
 *   G  (27.10.) app.disable('x-powered-by') removed → red: “server.ts: TRUST_PROXY=false — X-Forwarded-For is ignored” (“The server reveals X-Powered-By”)
 *   J  (29.10.) default without TRUST_PROXY again the Docker network → red:
 *      „ohne TRUST_PROXY dem Docker-Netz vertraut: 172.18.0.2"
 *   K  (30.10.) proxyTrust again accepts „docker" (172.16/12 without gateway)
 *      → red: „angenommen: docker"; prefix limit in proxyEntryValid
 *      removed → red: „angenommen: 172.16.0.0/12"
 *   L  (14.11.2026) in proxyEntryValid the narrow limit again /16 or /64 → red:
 *      „ohne Bestätigung angenommen: 192.168.1.0/24“
 *   M  (14.11.2026) the confirmation allows everything (`p <= max`) → red: „bestätigt
 *      angenommen: 172.16.0.0/12“
 *   H  (28.10.) accountKey() again delivers the raw name → red: “lock per username applies across all addresses” (and the counter per account is missing)
 *   I  (28.10.) waitTimeSeconds() fixed at 1 s → red: “lock per
 *      username applies across all addresses” (no doubling)
 *   O  (20.12.2026) _key() or _addressKey() again with the plain address → red: “lock per
 *      username applies across all addresses” (“a login counter stores the plain address”)
 *   N  (01.12.2026) the account's brake answers silently (401 like a failed login, security review 4,
 *      W2); loginAllowed() without the brake per account → red: both tests (200 instead of 401)
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
process.env.SESSION_SECRET = 'test-secret-lang-genug-fuer-die-pruefung';

const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { noDb } = require('../helpers/db');
const AUTH = require('../helpers/sources').mounting('auth');
const db = testData();
const { proxyTrust } = _req('src/infra/proxyTrust.js');
const { MAX_ATTEMPTS, waitTimeSeconds } = _req('src/account/credentials/loginLimiter.js');
const express = require(path.join(ROOT, 'node_modules', 'express'));
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));

const NAME = `sperre_${process.pid}`,
  PASS = 'richtigesPasswort1';
const { sleep } = require('../helpers/time');
const { portOf } = require('../helpers/server');

/** @type {number | null} */
let UID = null;
/** Key of the counter per account (name and email count together). */
const accountKey = () => `login-name|konto:${UID}`;
const clearCounter = () =>
  db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1 OR key LIKE $2', [`%${NAME}%`, `%konto:${UID}`]);

test.after(async () => {
  await db.run('DELETE FROM users WHERE username = $1', [NAME]).catch(() => {});
  await clearCounter().catch(() => {});
  await db.pool.end().catch(() => {});
});

/** @param {import('node:test').TestContext} t */
async function prepare(t) {
  try {
    await db.initSchema();
  } catch (e) {
    noDb(t, e);
    return false;
  }
  const c = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(c);
  } finally {
    c.release();
  }
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  UID = (
    await db.get(
      'INSERT INTO users (username, email, password_hash, is_active, email_verified) VALUES ($1, $2, $3, true, true) RETURNING id',
      [NAME, `${NAME}@example.org`, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  await clearCounter();
  return true;
}

test('proxyTrust: whom X-Forwarded-For is believed', () => {
  /** @param {string | undefined} setting @param {string} address */
  const trusted = (setting, address) => {
    const app = express();
    app.set('trust proxy', proxyTrust(setting));
    return app.get('trust proxy fn')(address, 0);
  };
  // Without a setting only loopback: outside of Docker 172.16/12 is a network like any other.
  for (const own of ['127.0.0.1', '127.8.9.10', '::1', '::ffff:127.0.0.1'])
    assert.equal(trusted(undefined, own), true, `${own} is the own proxy`);
  for (const network of ['172.18.0.2', '172.31.255.1', 'fd00::5'])
    assert.equal(trusted(undefined, network), false, `trusted the Docker network without TRUST_PROXY: ${network}`);
  // A fixed proxy address in the Compose network: exactly this one, not its neighbors
  // and not the gateway through which clients come in themselves.
  assert.equal(trusted('172.28.73.10', '172.28.73.10'), true, 'the configured proxy');
  assert.equal(trusted('172.28.73.10', '::ffff:172.28.73.10'), true, 'also in the IPv6 wrapper');
  for (const neighbor of ['172.28.73.11', '172.28.73.1', '172.18.0.2', '127.0.0.1'])
    assert.equal(trusted('172.28.73.10', neighbor), false, `not configured and still trusted: ${neighbor}`);
  // Whole networks, hop counts and blank checks refuse the start.
  for (const wrong of [
    'docker',
    'true',
    '1',
    '2',
    '172.16.0.0/12',
    '10.0.0.0/8',
    '0.0.0.0/0',
    '::/0',
    'fd00::/8',
    'uniquelocal',
    'proxy.example.org',
    '192.168.1.5/33',
    '172.28.73.10, docker',
  ])
    assert.throws(() => proxyTrust(wrong), /TRUST_PROXY contains/, `angenommen: ${wrong}`);
  assert.deepEqual(proxyTrust('172.28.73.10, 192.168.1.8/29 fd00::7 fd00::100/120'), [
    '172.28.73.10',
    '192.168.1.8/29',
    'fd00::7',
    'fd00::100/120',
  ]);
  // A network above eight addresses only when confirmed, and even then at most /16 or /64.
  for (const wide of ['192.168.1.0/24', '172.18.0.0/16', '192.168.1.0/28', 'fd00::/64', 'fd00::/119']) {
    assert.throws(() => proxyTrust(wide), /PROXY_NETWORK_CONFIRMED=1/, `accepted without confirmation: ${wide}`);
    assert.deepEqual(proxyTrust(wide, true), [wide]);
  }
  for (const toWide of ['172.16.0.0/12', 'fd00::/48'])
    assert.throws(() => proxyTrust(toWide, true), /TRUST_PROXY contains/, `accepted with confirmation: ${toWide}`);
  for (const foreign of ['203.0.113.5', '8.8.8.8', '2001:db8::1'])
    assert.equal(trusted(undefined, foreign), false, `public address trusted: ${foreign}`);
  // Computers in the home network do not state their address themselves.
  for (const lan of ['192.168.1.10', '10.1.2.3', '169.254.1.1'])
    assert.equal(trusted(undefined, lan), false, `home network machine trusted: ${lan}`);
  assert.equal(trusted('192.168.1.5', '192.168.1.5'), true, 'a proxy in the home network can be named');
  assert.equal(trusted('false', '127.0.0.1'), false);
  assert.equal(trusted('203.0.113.5', '203.0.113.5'), true);
  assert.equal(trusted('203.0.113.5', '127.0.0.1'), false);
});

test('lock per username applies across all addresses', { concurrency: 1 }, async t => {
  if (!(await prepare(t))) return;
  const app = express();
  app.set('trust proxy', proxyTrust(undefined)); // Requests come from 127.0.0.1
  app.use(express.json());
  app.use(AUTH, require('../helpers/sources').routerFrom(_req, 'routes/auth.js'));
  const srv = app.listen(0);
  t.after(() => new Promise(r => srv.close(r)));
  /** @param {string} password @param {string} ip */
  const signIn = async (password, ip) =>
    (
      await fetch(`http://127.0.0.1:${srv.address().port}${AUTH}/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
        body: JSON.stringify({ username: NAME, password }),
      })
    ).status;

  // Per address: after MAX_ATTEMPTS it is over for this address.
  for (let i = 0; i < MAX_ATTEMPTS; i++) assert.equal(await signIn('falsch', '198.51.100.1'), 401);
  assert.equal(await signIn(PASS, '198.51.100.1'), 429, 'no lock per address');
  // The reading role reads the counters: the address lands there only as an HMAC.
  const plain = await db.all("SELECT key FROM rate_limit_attempts WHERE key LIKE '%198.51.100.1%'");
  assert.deepEqual(plain, [], 'a login counter stores the plain address');
  // Per account: from MAX_ATTEMPTS failed attempts every other address waits too. Silently: the right
  // password gets a failed login's answer, a 429 would tell which names share the account.
  assert.equal(
    await signIn(PASS, '198.51.100.2'),
    401,
    'guessing without limit with changing addresses — the counter per account is missing',
  );
  // Once the wait time is over, it continues — and it doubles.
  /** @param {unknown} sek */
  const back = sek =>
    db.run(`UPDATE rate_limit_attempts SET last_at = NOW() - make_interval(secs => $2) WHERE key = $1`, [
      accountKey(),
      sek,
    ]);
  assert.equal(waitTimeSeconds(MAX_ATTEMPTS), 1);
  assert.equal(waitTimeSeconds(MAX_ATTEMPTS + 1), 2);
  await back(waitTimeSeconds(MAX_ATTEMPTS) + 0.5);
  assert.equal(await signIn('falsch', '198.51.100.3'), 401, 'after the waiting time it may go on');
  await back(waitTimeSeconds(MAX_ATTEMPTS) + 0.5);
  assert.equal(await signIn(PASS, '198.51.100.4'), 401, 'the waiting time does not grow');

  // After the wait time the right password counts and clears the counter.
  await back(waitTimeSeconds(MAX_ATTEMPTS + 1) + 0.5);
  assert.equal(await signIn(PASS, '198.51.100.5'), 200);
  const rest = await db.get('SELECT count FROM rate_limit_attempts WHERE key = $1', [accountKey()]);
  assert.equal(rest, undefined, 'a successful sign-in does not clear the counter per account');
});

test('the lock per name does not lock out the owner', { concurrency: 1 }, async t => {
  if (!(await prepare(t))) return;
  await db.run('DELETE FROM rate_limit_attempts WHERE key LIKE $1', [`%${NAME}%`]);
  const app = express();
  app.set('trust proxy', proxyTrust(undefined));
  app.use(express.json());
  app.use(AUTH, require('../helpers/sources').routerFrom(_req, 'routes/auth.js'));
  const srv = app.listen(0);
  t.after(() => new Promise(r => srv.close(r)));
  const OWNER_DEVICE = `sperre-geraet-${process.pid}`.padEnd(43, 'x');
  /** @param {string} password @param {string} ip */
  const signIn = async (password, ip, name = NAME, /** @type {string | null} */ device = null) =>
    (
      await fetch(`http://127.0.0.1:${srv.address().port}${AUTH}/login`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-for': ip,
          ...(device ? { cookie: `device=${device}; __Host-device=${device}` } : {}),
        },
        body: JSON.stringify({ username: name, password }),
      })
    ).status;

  assert.equal(
    await signIn(PASS, '198.51.100.7', NAME, OWNER_DEVICE),
    200,
    'Precondition: the owner has been there before',
  );
  // An attacker distributes his failed attempts — across name AND email.
  for (let i = 0; i < MAX_ATTEMPTS; i++)
    assert.equal(
      await signIn('falsch', `203.0.113.${i + 1}`, i % 2 ? `${NAME}@example.org` : NAME),
      401,
      `Attempt ${i + 1}`,
    );
  // Five failures brake for one second, which a loaded run can outlast before the next sign-in; six more
  // in the counter make it 64 s, and the brake stays the same.
  const longer = await db.run('UPDATE rate_limit_attempts SET count = count + 6 WHERE key = $1', [accountKey()]);
  assert.equal(longer.changes, 1, 'the account counter exists');
  assert.equal(await signIn(PASS, '203.0.113.200'), 401, 'an unknown address waits — name and e-mail count together');
  assert.equal(
    await signIn(PASS, '198.51.100.7'),
    401,
    'a stranger behind the owner’s address waits too: known is the device, not the address',
  );
  assert.equal(await signIn(PASS, '203.0.113.201', NAME, OWNER_DEVICE), 200, 'the owner’s device still gets in');
});

test('server.ts: TRUST_PROXY=false — X-Forwarded-For is ignored', { concurrency: 1, timeout: 120_000 }, async t => {
  if (!(await prepare(t))) return;
  for (const k of ['rb_csv_last_sync', 'rb_part_categories_last_sync', 'rb_catalog_extras_last_sync'])
    await db.run(
      `INSERT INTO run_state (key, value) VALUES ($1, to_char(NOW(), 'YYYY-MM-DD'))
                  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [k],
    );
  const port = await new Promise(opened => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = portOf(s);
      s.close(() => opened(p));
    });
  });
  const srv = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      DATABASE_URL: URL_DB,
      SESSION_SECRET: 'sperre-test-geheimnis-lang-genug-1234',
      PORT: String(port),
      NODE_ENV: 'production',
      TRUST_PROXY: 'false',
      DB_SUPERUSER_ALLOWED: '1',
      PROTECTION_OFF_CONFIRMED: 'DB_SUPERUSER_ALLOWED',
      APP_BASE_URL_MISSING_OK: '1',
      ROLE_COMBINED_CONFIRMED: '1',
      // The combined process runs jobs; the test run's system role has BYPASSRLS.
      DB_ALLOW_JOBS_SYSTEM_BYPASS: '1',
    },
  });
  let log = '';
  srv.stdout.on('data', d => {
    log += d;
  });
  srv.stderr.on('data', d => {
    log += d;
  });
  t.after(async () => {
    srv.kill('SIGTERM');
    for (let i = 0; i < 40 && srv.exitCode === null && srv.signalCode === null; i++) await sleep(100);
    if (srv.exitCode === null && srv.signalCode === null) srv.kill('SIGKILL');
  });
  /** @param {string} password @param {string} ip */
  const signIn = async (password, ip) => {
    try {
      return (
        await fetch(`http://127.0.0.1:${port}/api/v2/auth/login`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
          body: JSON.stringify({ username: NAME, password }),
        })
      ).status;
    } catch {
      return 0;
    }
  };
  for (let i = 0; i < 240 && !/localhost:\d+|Startup complete/.test(log); i++) await sleep(250);
  for (
    let i = 0;
    i < 40 && (await fetch(`http://127.0.0.1:${port}/api/v2/`).catch(() => /** @type {null} */ (null))) === null;
    i++
  )
    await sleep(250);
  assert.equal(
    (await fetch(`http://127.0.0.1:${port}/api/v2/`)).headers.get('x-powered-by'),
    null,
    'The server reveals X-Powered-By',
  );

  // Changing X-Forwarded-For, but the same sender: without trust everything
  // counts on 127.0.0.1, the lock kicks in after MAX_ATTEMPTS.
  for (let i = 0; i < MAX_ATTEMPTS; i++)
    assert.equal(await signIn('falsch', `198.51.100.${i + 1}`), 401, log.slice(-1500));
  assert.equal(await signIn(PASS, '198.51.100.99'), 429, 'TRUST_PROXY=false is not respected');
});
