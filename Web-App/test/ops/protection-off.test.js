/**
 * Switches that turn off a protection layer are start bans in operation, unless PROTECTION_OFF_CONFIRMED
 * names exactly that switch; a confirmed one is named at every start. MAIL_CONSOLE_WITH_TOKEN=1 and
 * APP_DELETION_STEP_UP_FROM=off have no confirmation. On the real server for the wiring, the rest through
 * startBans()/confirmedExceptions().
 *
 * Counter-checks (measured 05.11.2026, each on its own):
 *   K  the branch on MAIL_CONSOLE_WITH_TOKEN removed in startBans() → red:
 *      “MAIL_CONSOLE_WITH_TOKEN=1 in production …” (code instead of 1: database error)
 *   R  (15.12.2026) the date dropped from renamedInUse() → red: “an old variable name: warning with the
 *      date …”
 *   T  (17.12.2026) PG_LOCK_MS dropped from STALE in config.ts → red: “a pool knob that is no longer read …”
 *      (not named); PG_LOCK_MS read again with a range check → red: the same (the start stops on "abc")
 *   V  (20.12.2026) WEB_TOKEN_MAX_DAYS not read (always TOKEN_MAX_DAYS) → red: “a token made in the
 *      browser has a shorter hard end …”; the preload check removed from loadConfig() → red: “HSTS_PRELOAD
 *      needs the subdomains and a year”
 *   P  REQUEST_PROOF_DEFAULT_DAY set to a day still to come → red: “request signing is mandatory at once …”
 *   M  (02.01.2027) METRICS_TOKEN_MIN = 1 → red: “METRICS_TOKEN: a short one is refused unless confirmed”
 * Counter-checks (planned, verify in test phase):
 *   A  the loop over switchedOff() removed from startBans() → red: every “… refused unless confirmed” test
 *   B  confirmedSwitches() returning every name (one confirmation for all) → red: “one confirmation covers
 *      only its own switch”
 *   C  in server.ts the call startBans(undefined, DATA_DIR) without DATA_DIR → red: “a data key in the data
 *      volume stops the real server”
 *   D  the branch on APP_DELETION_STEP_UP_FROM removed from startBans() → red: “APP_DELETION_STEP_UP_FROM=off
 *      is refused …”; APP_DELETION_STEP_UP_FROM dropped from STALE → red: the same test (`2027-06-01` not named)
 *   E  the confirmedExceptions() loop removed in server.ts → red: “COOKIE_SECURE=0 in production …” (no line
 *      for the confirmed switch)
 *   F  each entry of switchedOff() removed on its own → red: the test named after that switch
 *   G  dbWithoutTls() always false → red: “PGSSLMODE …”; its rule for names without a dot dropped → red:
 *      the same test ({"PGHOST":"db-brickinventory"})
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const _req = require('../helpers/sources').buildAndRequire();
const { startBans, confirmedExceptions, loadConfig } = _req('src/infra/config.js');

/** Start the server and wait for its end — at most `ms`, then it counts as running.
 * @param {Record<string, string | undefined>} env
 */
function start(env, ms = 20000) {
  return new Promise(done => {
    const srv = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: '39649',
        SESSION_SECRET: 'startverbot-geheimnis-lang-genug-1234567',
        ROLE: 'web',
        ...env,
      },
    });
    let log = '';
    srv.stdout.on('data', d => {
      log += d;
    });
    srv.stderr.on('data', d => {
      log += d;
    });
    const clock = setTimeout(() => {
      srv.kill('SIGKILL');
    }, ms);
    srv.on('exit', code => {
      clearTimeout(clock);
      done({ code, log });
    });
  });
}

test('MAIL_CONSOLE_WITH_TOKEN=1 in production: startup refused', { timeout: 50_000 }, async () => {
  const db = { DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x', APP_BASE_URL: 'https://lego.example.org' };
  const r = await start({ ...db, MAIL_CONSOLE_WITH_TOKEN: '1' });
  assert.equal(r.code, 1, r.log.slice(-400));
  assert.match(r.log, /❌ \[mail\] MAIL_CONSOLE_WITH_TOKEN=1 .*start refused/);
  assert.doesNotMatch(r.log, /Database initialisation failed/, 'the ban comes before the database');
  const draft = await start({ ...db, MAIL_CONSOLE_WITH_TOKEN: '1', NODE_ENV: 'development' });
  assert.doesNotMatch(draft.log, /MAIL_CONSOLE_WITH_TOKEN/);
  assert.match(draft.log, /Database initialisation failed/);
});

test('an old variable name: warning with the date its fallback ends', { timeout: 50_000 }, async () => {
  const db = { DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x', APP_BASE_URL: 'https://lego.example.org' };
  const r = await start({ ...db, UPLOAD_KONTINGENT_MB: '5' });
  assert.match(
    r.log,
    /⚠️ \[start\] variable renamed: UPLOAD_KONTINGENT_MB → UPLOAD_QUOTA_MB \(old name works until 2028-01-01\)/,
  );
});

test('COOKIE_SECURE=0 in production: refused, with its confirmation named at the start', {
  timeout: 50_000,
}, async () => {
  const db = { DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x', APP_BASE_URL: 'http://lego.lan' };
  const refused = await start({ ...db, COOKIE_SECURE: '0' });
  assert.equal(refused.code, 1, refused.log.slice(-400));
  assert.match(
    refused.log,
    /❌ \[start\] COOKIE_SECURE=0: the session cookie also travels over http.*PROTECTION_OFF_CONFIRMED/,
  );
  assert.doesNotMatch(refused.log, /Database initialisation failed/, 'the ban comes before the database');
  const confirmed = await start({ ...db, COOKIE_SECURE: '0', PROTECTION_OFF_CONFIRMED: 'COOKIE_SECURE' });
  assert.match(confirmed.log, /⚠️ \[start\] COOKIE_SECURE=0: .*Confirmed in PROTECTION_OFF_CONFIRMED/);
  assert.match(confirmed.log, /Database initialisation failed/, 'confirmed: the start goes on');
  const without = await start({ ...db, COOKIE_SECURE: '1' });
  assert.doesNotMatch(without.log, /COOKIE_SECURE/);
});

test('a data key in the data volume stops the real server', { timeout: 50_000 }, async () => {
  const db = { DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x', APP_BASE_URL: 'https://lego.example.org' };
  const r = await start({ ...db, DATA_KEY_FILE: path.join(ROOT, 'data', 'data-key') });
  assert.equal(r.code, 1, r.log.slice(-400));
  assert.match(r.log, /❌ \[secret\] .*data-key lies in the data volume/);
});

/** Production with every protection switch decided, so a test sees only its own switch. */
const DECIDED = {
  NODE_ENV: 'production',
  ROLE: 'web',
  APP_BASE_URL: 'https://lego.example.org',
  DATABASE_URL: 'postgres://u:eigenes@127.0.0.1/x',
};
const DATA = '/app/data';

/** The bans and confirmed exceptions that name `name`.
 * @param {Record<string, string | undefined>} env @param {string} name */
const about = (env, name) => ({
  bans: startBans({ ...DECIDED, ...env }, DATA).filter((/** @type {string} */ x) => x.includes(name)),
  confirmed: confirmedExceptions({ ...DECIDED, ...env }, DATA).filter((/** @type {string} */ x) => x.includes(name)),
});

/** A switch is refused alone, passes with its confirmation (and is named then), and is quiet when not set.
 * @param {string} name @param {Record<string, string>} off @param {Record<string, string>} on */
function refusedUnlessConfirmed(name, off, on) {
  assert.deepEqual(startBans(DECIDED, DATA), [], 'the decided base has no ban');
  const refused = about(off, name);
  assert.equal(refused.bans.length, 1, JSON.stringify(refused));
  assert.match(refused.bans[0], new RegExp(`name ${name} in PROTECTION_OFF_CONFIRMED`));
  const confirmed = about({ ...off, PROTECTION_OFF_CONFIRMED: name }, name);
  assert.deepEqual(confirmed.bans, [], 'confirmed: no ban');
  assert.equal(confirmed.confirmed.length, 1, 'confirmed: named at the start');
  assert.deepEqual(about(on, name), { bans: [], confirmed: [] });
  assert.deepEqual(startBans({ ...off, NODE_ENV: 'development' }, DATA), [], 'development refuses nothing');
}

test('COOKIE_SECURE=0 is refused unless confirmed', () =>
  refusedUnlessConfirmed('COOKIE_SECURE', { COOKIE_SECURE: '0' }, { COOKIE_SECURE: '1' }));

test('HSTS_MAX_AGE=0 is refused unless confirmed', () =>
  refusedUnlessConfirmed('HSTS_MAX_AGE', { HSTS_MAX_AGE: '0' }, { HSTS_MAX_AGE: '31536000' }));

test('REQUEST_PROOF_REQUIRED_FROM=off is refused unless confirmed', () => {
  refusedUnlessConfirmed(
    'REQUEST_PROOF_REQUIRED_FROM',
    { REQUEST_PROOF_REQUIRED_FROM: 'off' },
    { REQUEST_PROOF_REQUIRED_FROM: '2027-03-01' },
  );
  assert.deepEqual(about({ REQUEST_PROOF_REQUIRED_FROM: '' }, 'REQUEST_PROOF_REQUIRED_FROM').bans, [], 'the default');
});

test('METRICS_TOKEN: a short one is refused unless confirmed', () =>
  refusedUnlessConfirmed('METRICS_TOKEN', { METRICS_TOKEN: 'x'.repeat(23) }, { METRICS_TOKEN: 'x'.repeat(24) }));

test('REQUIRE_SECOND_FACTOR=admins is refused unless confirmed', () =>
  refusedUnlessConfirmed(
    'REQUIRE_SECOND_FACTOR',
    { REQUIRE_SECOND_FACTOR: 'admins' },
    { REQUIRE_SECOND_FACTOR: 'all' },
  ));

test('DB_SUPERUSER_ALLOWED=1 is refused unless confirmed', () =>
  refusedUnlessConfirmed('DB_SUPERUSER_ALLOWED', { DB_SUPERUSER_ALLOWED: '1' }, { DB_SUPERUSER_ALLOWED: '0' }));

test('PGSSLMODE: a remote database without verified TLS is refused unless confirmed', () => {
  const remote = { DATABASE_URL: '', PGPASSWORD: 'eigenes', PGHOST: 'db.example.org' };
  refusedUnlessConfirmed('PGSSLMODE', remote, { ...remote, PGSSLMODE: 'verify-full' });
  /** @param {Record<string, string>} env */
  const tls = env => about({ DATABASE_URL: '', PGPASSWORD: 'eigenes', ...env }, 'PGSSLMODE').bans;
  assert.equal(tls({ DATABASE_URL: 'postgres://u:p@db.example.org/x?sslmode=require' }).length, 1);
  assert.deepEqual(tls({ DATABASE_URL: 'postgres://u:p@db.example.org/x?sslmode=verify-full' }), []);
  assert.equal(tls({ PGHOST: '192.168.1.20' }).length, 1, 'an address in the LAN');
  for (const near of /** @type {Record<string, string>[]} */ ([
    {},
    { PGHOST: 'postgres' },
    { PGHOST: '127.0.0.1' },
    { DATABASE_URL: 'postgres://u:p@localhost/x' },
    { PGHOST: 'db-brickinventory' },
    { DATABASE_URL: 'postgres://u:p@db-brickinventory:5432/x' },
  ]))
    assert.deepEqual(tls(near), [], JSON.stringify(near));
});

test('DATA_KEY_FILE in the data volume is refused unless confirmed', () => {
  refusedUnlessConfirmed(
    'DATA_KEY_FILE',
    { DATA_KEY_FILE: `${DATA}/keys/data-key` },
    { DATA_KEY_FILE: '/run/secrets/data_key' },
  );
  assert.equal(about({ DATA_KEY_ALT_FILE: `${DATA}/data-key.old` }, 'DATA_KEY_FILE').bans.length, 1, 'the old key too');
  assert.deepEqual(about({ DATA_KEY_FILE: '/app/database/key' }, 'DATA_KEY_FILE').bans, [], 'only a real subfolder');
});

test('one confirmation covers only its own switch', () => {
  const both = { COOKIE_SECURE: '0', HSTS_MAX_AGE: '0', PROTECTION_OFF_CONFIRMED: 'cookie_secure' };
  assert.deepEqual(about(both, 'COOKIE_SECURE').bans, [], 'names are case-insensitive');
  assert.equal(about(both, 'HSTS_MAX_AGE').bans.length, 1);
  assert.deepEqual(
    about({ ...both, PROTECTION_OFF_CONFIRMED: 'COOKIE_SECURE, HSTS_MAX_AGE' }, 'HSTS_MAX_AGE').bans,
    [],
  );
});

test('APP_DELETION_STEP_UP_FROM=off is refused without a way out; any other value is only named', () => {
  const off = { APP_DELETION_STEP_UP_FROM: 'off', PROTECTION_OFF_CONFIRMED: 'APP_DELETION_STEP_UP_FROM' };
  assert.equal(about(off, 'APP_DELETION_STEP_UP_FROM').bans.length, 1);
  assert.deepEqual(about({ APP_DELETION_STEP_UP_FROM: '2027-06-01' }, 'APP_DELETION_STEP_UP_FROM').bans, []);
  const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1/x' };
  assert.deepEqual(loadConfig({ ...env, APP_DELETION_STEP_UP_FROM: '2027-06-01' }).deprecated, [
    'APP_DELETION_STEP_UP_FROM',
  ]);
  assert.equal('appDeletionStepUpFrom' in loadConfig(env), false);
});

test('a pool knob that is no longer read is named at the start, whatever its value', () => {
  const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1/x' };
  assert.deepEqual(loadConfig({ ...env, PG_LOCK_MS: 'abc', PG_IDLE_MS: '' }).deprecated, ['PG_LOCK_MS']);
  assert.deepEqual(loadConfig(env).deprecated, []);
});

test('request signing is mandatory at once; `off` is never', () => {
  const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1/x' };
  assert.equal(loadConfig({ ...env, REQUEST_PROOF_REQUIRED_FROM: 'off' }).requestProofRequiredFrom, null);
  assert.equal(
    loadConfig({ ...env, NODE_ENV: 'development' }).requestProofRequiredFrom?.toISOString(),
    '2026-12-28T00:00:00.000Z',
    'outside production the default day applies too',
  );
  assert.equal(loadConfig({ ...env, NODE_ENV: 'test' }).requestProofRequiredFrom, null, 'tests stay opt-in');
  const production = { ...env, NODE_ENV: 'production' };
  assert.equal(loadConfig(production).requestProofRequiredFrom?.toISOString(), '2026-12-28T00:00:00.000Z');
  const from = loadConfig(production).requestProofRequiredFrom;
  assert.ok(from && from.getTime() <= Date.now(), 'a day still to come would leave copied tokens usable until then');
});

test('every account needs a second factor by default', () => {
  const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1/x' };
  assert.equal(loadConfig({ ...env, NODE_ENV: 'production' }).requireSecondFactor, 'all');
  assert.equal(loadConfig(env).requireSecondFactor, 'all', 'development too');
  assert.equal(
    loadConfig({ ...env, NODE_ENV: 'production', REQUIRE_SECOND_FACTOR: 'admins' }).requireSecondFactor,
    'admins',
  );
  assert.deepEqual(about({}, 'REQUIRE_SECOND_FACTOR').bans, [], 'the default needs no confirmation');
});

test('a token made in the browser has a shorter hard end than an app sign-in', () => {
  const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1/x', NODE_ENV: 'production' };
  assert.equal(loadConfig(env).webTokenMaxDays, 30);
  assert.equal(loadConfig(env).tokenMaxDays, 90);
  assert.equal(loadConfig({ ...env, WEB_TOKEN_MAX_DAYS: '7' }).webTokenMaxDays, 7);
  assert.throws(() => loadConfig({ ...env, WEB_TOKEN_MAX_DAYS: '0' }), /WEB_TOKEN_MAX_DAYS/);
});

test('HSTS_PRELOAD needs the subdomains and a year', () => {
  const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1/x', NODE_ENV: 'production' };
  assert.equal(loadConfig(env).hstsPreload, false);
  assert.throws(() => loadConfig({ ...env, HSTS_PRELOAD: '1' }), /HSTS_PRELOAD=1 needs/);
  assert.throws(
    () => loadConfig({ ...env, HSTS_PRELOAD: '1', HSTS_INCLUDE_SUBDOMAINS: '1', HSTS_MAX_AGE: '86400' }),
    /HSTS_PRELOAD=1 needs/,
  );
  assert.equal(loadConfig({ ...env, HSTS_PRELOAD: '1', HSTS_INCLUDE_SUBDOMAINS: '1' }).hstsPreload, true);
});
