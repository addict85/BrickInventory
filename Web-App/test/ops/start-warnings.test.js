/**
 * Switches that turn off a protection layer in production (security review
 * 16, L5): MAIL_CONSOLE_WITH_TOKEN=1 prevents the start with NODE_ENV=production,
 * COOKIE_SECURE=0 results in a warning line. On the real server; a file of its own
 * because start-bans.test.js moved closer to the file's deadline with every
 * start.
 *
 * Counter-checks (measured 05.11.2026, each on its own):
 *   K  the branch on MAIL_CONSOLE_WITH_TOKEN removed in startBans() → red:
 *      “MAIL_CONSOLE_WITH_TOKEN=1 in production …” (code instead of 1: database error)
 *   L  the loop over startWarnings() removed in server.ts → red:
 *      “COOKIE_SECURE=0 in production …” (no warning line)
 * Counter-checks N10/N11 (measured 05.11.2026, each on its own):
 *   M  the branch on HSTS_MAX_AGE removed in startWarnings() → red:
 *      „HSTS_MAX_AGE=0 …“
 *   N  dbWithoutTls() always delivers false → red: “remote database …”
 *   O  (06.11.2026) in dbWithoutTls() the rule for names without a dot deleted →
 *      red: “remote database …” ({"PGHOST":"db-brickinventory"})
 *   R  (15.12.2026) the date dropped from renamedInUse() → red: “an old variable name: warning with the
 *      date …”
 *   R2 (15.12.2026) the REQUEST_PROOF_REQUIRED_FROM branch removed in startWarnings() → red: “request
 *      signing and app mass deletion: a warning until decided …”
 *   S  APP_DELETION_STEP_UP_FROM back to the default null in loadConfig() → red: “app mass deletion asks
 *      for the proof from a default day …”
 *   S2 (17.12.2026) REQUEST_PROOF_REQUIRED_FROM default back to null in production → red: “app mass deletion
 *      asks for the proof from a default day …” (undefined instead of 2027-04-01); the production condition
 *      dropped from its start warning → red: “production default”
 *   S3 the default day back to production only (`nodeEnv === 'production'` in loadConfig()) → red: “app mass
 *      deletion asks …” (“outside production the default day applies too”); the empty value back into the
 *      start warning → red: “request signing …” (“operation without NODE_ENV=production …”)
 *   T  (17.12.2026) PG_LOCK_MS dropped from STALE in config.ts → red: “a pool knob that is no longer read …”
 *      (not named); PG_LOCK_MS read again with a range check → red: the same (the start stops on "abc")
 *   U  (20.12.2026, not yet run) the REQUIRE_SECOND_FACTOR default back to 'admins' → red: “every account needs
 *      a second factor by default …”; the branch on `admins` removed from startWarnings() → red: the same test
 *      (no warning line)
 *   V  (20.12.2026, not yet run) WEB_TOKEN_MAX_DAYS not read (always TOKEN_MAX_DAYS) → red: “a token made in the
 *      browser has a shorter hard end …”; the preload check removed from loadConfig() → red: “HSTS_PRELOAD
 *      needs the subdomains and a year”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const _req = require('../helpers/sources').buildAndRequire();
const { startWarnings, loadConfig } = _req('src/infra/config.js');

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

test('COOKIE_SECURE=0 in production: warning line at startup', { timeout: 50_000 }, async () => {
  const db = { DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x', APP_BASE_URL: 'http://lego.lan' };
  const withIt = await start({ ...db, COOKIE_SECURE: '0' });
  assert.match(withIt.log, /⚠️ \[start\] COOKIE_SECURE=0: the session cookie also travels over http/);
  assert.match(withIt.log, /Database initialisation failed/, 'only a warning, no ban');
  const without = await start({ ...db, COOKIE_SECURE: '1' });
  assert.doesNotMatch(without.log, /COOKIE_SECURE/);
});

/** Production with every protection switch decided, so a test sees only its own warning. */
const DECIDED = { NODE_ENV: 'production', ROLE: 'web', REQUEST_PROOF_REQUIRED_FROM: '2027-03-01' };

test('HSTS_MAX_AGE=0 in production: exactly one warning', () => {
  const w = startWarnings({ ...DECIDED, HSTS_MAX_AGE: '0' });
  assert.equal(w.length, 1, JSON.stringify(w));
  assert.match(w[0], /HSTS_MAX_AGE=0/);
  assert.deepEqual(startWarnings({ ...DECIDED, HSTS_MAX_AGE: '31536000' }), []);
});

test('request signing and app mass deletion: a warning until decided, none once set', () => {
  /** @param {Record<string, string | undefined>} env @param {string} name */
  const about = (env, name) =>
    startWarnings({ ...DECIDED, ...env }).filter((/** @type {string} */ x) => x.includes(name));
  assert.deepEqual(about({ REQUEST_PROOF_REQUIRED_FROM: '' }, 'REQUEST_PROOF_REQUIRED_FROM'), [], 'production default');
  assert.deepEqual(
    about({ REQUEST_PROOF_REQUIRED_FROM: '', NODE_ENV: '' }, 'REQUEST_PROOF_REQUIRED_FROM'),
    [],
    'operation without NODE_ENV=production has the default day too',
  );
  assert.equal(about({ REQUEST_PROOF_REQUIRED_FROM: 'off' }, 'REQUEST_PROOF_REQUIRED_FROM').length, 1);
  assert.deepEqual(about({}, 'REQUEST_PROOF_REQUIRED_FROM'), []);
  assert.equal(about({ APP_DELETION_STEP_UP_FROM: 'off' }, 'APP_DELETION_STEP_UP_FROM').length, 1);
  assert.deepEqual(about({}, 'APP_DELETION_STEP_UP_FROM'), [], 'the default day needs no warning');
  assert.deepEqual(about({ APP_DELETION_STEP_UP_FROM: '2027-06-01' }, 'APP_DELETION_STEP_UP_FROM'), []);
});

test('a pool knob that is no longer read is named at the start, whatever its value', () => {
  const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1/x' };
  assert.deepEqual(loadConfig({ ...env, PG_LOCK_MS: 'abc', PG_IDLE_MS: '' }).deprecated, ['PG_LOCK_MS']);
  assert.deepEqual(loadConfig(env).deprecated, []);
});

test('app mass deletion asks for the proof from a default day; `off` is never', () => {
  const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1/x' };
  assert.equal(loadConfig(env).appDeletionStepUpFrom?.toISOString(), '2027-03-01T00:00:00.000Z');
  assert.equal(loadConfig({ ...env, APP_DELETION_STEP_UP_FROM: 'off' }).appDeletionStepUpFrom, null);
  assert.equal(loadConfig({ ...env, REQUEST_PROOF_REQUIRED_FROM: 'off' }).requestProofRequiredFrom, null);
  assert.equal(
    loadConfig({ ...env, NODE_ENV: 'development' }).requestProofRequiredFrom?.toISOString(),
    '2027-02-01T00:00:00.000Z',
    'outside production the default day applies too',
  );
  assert.equal(loadConfig({ ...env, NODE_ENV: 'test' }).requestProofRequiredFrom, null, 'tests stay opt-in');
  const production = { ...env, NODE_ENV: 'production' };
  assert.equal(loadConfig(production).requestProofRequiredFrom?.toISOString(), '2027-02-01T00:00:00.000Z');
  assert.equal(loadConfig({ ...production, REQUEST_PROOF_REQUIRED_FROM: 'off' }).requestProofRequiredFrom, null);
});

test('remote database without verified TLS: warning', () => {
  /** @param {Record<string, string | undefined>} env */
  const tls = env =>
    startWarnings({ NODE_ENV: 'production', ...env }).filter((/** @type {string} */ x) => x.startsWith('[database]'));
  assert.equal(tls({ PGHOST: 'db.example.org' }).length, 1);
  assert.equal(tls({ DATABASE_URL: 'postgres://u:p@db.example.org/x?sslmode=require' }).length, 1);
  assert.deepEqual(tls({ PGHOST: 'db.example.org', PGSSLMODE: 'verify-full' }), []);
  assert.deepEqual(tls({ DATABASE_URL: 'postgres://u:p@db.example.org/x?sslmode=verify-full' }), []);
  assert.equal(tls({ PGHOST: '192.168.1.20' }).length, 1, 'an address in the LAN');
  for (const near of [
    {},
    { PGHOST: 'postgres' },
    { PGHOST: '127.0.0.1' },
    { DATABASE_URL: 'postgres://u:p@localhost/x' },
    { PGHOST: 'db-brickinventory' },
    { DATABASE_URL: 'postgres://u:p@db-brickinventory:5432/x' },
  ])
    assert.deepEqual(tls(near), [], JSON.stringify(near));
});

test('every account needs a second factor by default; admins is a decision the start repeats', () => {
  const env = { DATABASE_URL: 'postgres://u:p@127.0.0.1/x' };
  assert.equal(loadConfig({ ...env, NODE_ENV: 'production' }).requireSecondFactor, 'all');
  assert.equal(loadConfig(env).requireSecondFactor, 'all', 'development too');
  assert.equal(
    loadConfig({ ...env, NODE_ENV: 'production', REQUIRE_SECOND_FACTOR: 'admins' }).requireSecondFactor,
    'admins',
  );
  const about = (/** @type {Record<string, string>} */ e) =>
    startWarnings({ ...DECIDED, ...e }).filter((/** @type {string} */ x) => x.includes('REQUIRE_SECOND_FACTOR'));
  assert.equal(about({ REQUIRE_SECOND_FACTOR: 'admins' }).length, 1);
  assert.deepEqual(about({ REQUIRE_SECOND_FACTOR: 'all' }), []);
  assert.deepEqual(about({}), [], 'the default needs no warning');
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
