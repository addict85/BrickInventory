/**
 * In production the server does not start with the example password of the
 * database or a TRUST_PROXY that believes whole networks. Checked on the
 * real server: it must exit with code 1 and a clear message
 * before it needs a database.
 *
 * Counter-checks (measured on 30.10.2026):
 *   A  the call of startBans() removed in server.ts → red: “example database password: startup refused” (both subchecks)
 *   B  the TRUST_PROXY branch removed in startBans() → red only at
 *      „TRUST_PROXY=docker“
 *   C  startBans() without the query on NODE_ENV → red: “outside production no ban, with an own password none”
 * Counter-checks (measured 04.11.2026):
 *   D  sessionSecretRule() again with `!config().production` instead of
 *      `config().entwicklung` → red: “without NODE_ENV no public
 *      session secret” (both cases start)
 *   E  the early call of sessionSecretRule() deleted in starte() → red:
 *      the same check (the start only fails at the database, without a reason)
 *   G  the message on APP_BASE_URL deleted in server.ts → red: “without
 *      APP_BASE_URL in production …” (with the exception no message)
 * Counter-checks H4 (measured 04.11.2026, each on its own):
 *   H  the branch on APP_BASE_URL removed in startBans() → red: “without
 *      APP_BASE_URL in production …” (code instead of 1: database error)
 *   I  APP_BASE_URL_MISSING_OK not evaluated → red: the same check (refused
 *      with the exception)
 *   J  the exception for ROLE=jobs removed → red: the same check ({"ROLE":"jobs"})
 * Counter-checks (measured 08.11.2026, each on its own):
 *   K  'change-me-to-a-long-random-string' deleted from PLACEHOLDER_SECRETS
 *      → red: “example value and too short session secret …”
 *   L  the minimum length deleted in sessionSecretRule() → red: the same check
 * Counter-checks (measured 14.12.2026, each on its own):
 *   M  the STRICT_ROLE branch removed in startBans() → red: “STRICT_ROLE=1 refuses ROLE=both …” (the
 *      process starts up to the database)
 *   N  in that branch the query on ROLE_COMBINED_CONFIRMED removed → red: the same test (confirmed is refused)
 *   O  `STRICT_ROLE: ${STRICT_ROLE:-}` removed from compose.yaml → red: “… compose.yaml passes it …”
 *      (app has no STRICT_ROLE)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const _req = require('../helpers/sources').buildAndRequire();
const { startBans } = _req('src/infra/config.js');
const { composeConfigWith } = require('../helpers/compose');

/** Start the server and wait for its end — at most `ms`, then it counts as running. */
function launch(env, ms = 8000) {
  return new Promise(done => {
    const srv = spawn(process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        PORT: '39648',
        SESSION_SECRET: 'startverbot-geheimnis-lang-genug-1234567',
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

test('example database password: startup refused', { timeout: 30_000 }, async () => {
  for (const env of [
    { PGPASSWORD: 'brickinventory_secret', PGHOST: '127.0.0.1', PGPORT: '1' },
    { DATABASE_URL: 'postgres://brickinventory:brickinventory_secret@127.0.0.1:1/x' },
  ]) {
    const { code, log } = await launch(env);
    assert.equal(code, 1, `the server keeps running with the example password: ${log.slice(-400)}`);
    assert.match(log, /example password .*start refused/);
  }
});

test('TRUST_PROXY=docker: startup refused', { timeout: 30_000 }, async () => {
  const { code, log } = await launch({ DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x', TRUST_PROXY: 'docker' });
  assert.equal(code, 1, log.slice(-400));
  assert.match(log, /TRUST_PROXY contains «docker/);
});

test('without NODE_ENV no public session secret', { timeout: 30_000 }, async () => {
  const without = {
    NODE_ENV: undefined,
    DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x',
    APP_BASE_URL: 'https://lego.example.org',
  };
  for (const secret of [undefined, 'brickinventory-manager-dev-secret']) {
    const { code, log } = await launch({ ...without, SESSION_SECRET: secret });
    assert.equal(code, 1, log.slice(-400));
    assert.match(log, /SESSION_SECRET .*start refused/);
  }
  // Explicitly in development the development secret applies; the start
  // then only fails at the database, which does not exist here.
  const { log } = await launch({ ...without, NODE_ENV: 'development', SESSION_SECRET: undefined });
  assert.doesNotMatch(log, /SESSION_SECRET/);
  assert.match(log, /Database initialisation failed/);
});

test('example value and too short session secret: startup refused', { timeout: 30_000 }, async () => {
  const env = { DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x', APP_BASE_URL: 'https://lego.example.org' };
  for (const [secret, reason] of /** @type {[string, RegExp][]} */ ([
    ['change-me-to-a-long-random-string', /example value/],
    ['nur-31-zeichen-lang-1234567890x', /too short \(at least 32 characters/],
  ])) {
    const { code, log } = await launch({ ...env, SESSION_SECRET: secret });
    assert.equal(code, 1, log.slice(-400));
    assert.match(log, reason);
  }
});

test('without APP_BASE_URL in production: startup refused, only explicitly allowed', { timeout: 60_000 }, async () => {
  const db = { DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x' };
  const without = await launch(db);
  assert.equal(without.code, 1, without.log.slice(-400));
  assert.match(without.log, /APP_BASE_URL is missing in operation: .*start refused/);
  assert.doesNotMatch(without.log, /Database initialisation failed/, 'the ban comes before the database');
  // With the exception it starts up to the database, reported loudly.
  const allowed = await launch({ ...db, APP_BASE_URL_MISSING_OK: '1' });
  assert.match(
    allowed.log,
    /❌ \[start\] APP_BASE_URL is missing in operation \(APP_BASE_URL_MISSING_OK=1\): the host filter/,
  );
  assert.match(allowed.log, /Database initialisation failed/);
  for (const env of [{ APP_BASE_URL: 'https://lego.example.org' }, { ROLE: 'jobs' }, { NODE_ENV: 'development' }]) {
    const r = await launch({ ...db, ...env });
    assert.doesNotMatch(r.log, /APP_BASE_URL is missing/, JSON.stringify(env));
    assert.match(r.log, /Database initialisation failed/, JSON.stringify(env));
  }
});

test('outside production no ban, with an own password none', () => {
  assert.deepEqual(startBans({ NODE_ENV: 'development' }), [], 'outside production no ban');
  const basis = { NODE_ENV: 'production', PGPASSWORD: 'eigenes', APP_BASE_URL: 'https://lego.example.org' };
  assert.deepEqual(startBans({ ...basis, TRUST_PROXY: '172.28.73.10' }), []);
  assert.equal(startBans({ ...basis, TRUST_PROXY: '1' }).length, 1);
});

test('STRICT_ROLE=1 refuses ROLE=both at the start; without it only the warning', { timeout: 60_000 }, async () => {
  const db = { DATABASE_URL: 'postgres://u:eigenes@127.0.0.1:1/x', APP_BASE_URL: 'https://lego.example.org' };
  // No ROLE: the image default both.
  const strict = await launch({ ...db, STRICT_ROLE: '1' });
  assert.equal(strict.code, 1, strict.log.slice(-400));
  assert.match(strict.log, /STRICT_ROLE=1 and ROLE=both: .*start refused/);
  assert.doesNotMatch(strict.log, /Database initialisation failed/, 'the ban comes before the database');
  for (const env of [{ ROLE: 'web' }, { ROLE: 'jobs' }, { ROLE_COMBINED_CONFIRMED: '1' }]) {
    const r = await launch({ ...db, STRICT_ROLE: '1', ...env });
    assert.doesNotMatch(r.log, /STRICT_ROLE/, JSON.stringify(env));
    assert.match(r.log, /Database initialisation failed/, JSON.stringify(env));
  }
  const ban = env => startBans({ NODE_ENV: 'production', ...db, ...env }).filter(x => x.includes('STRICT_ROLE'));
  assert.deepEqual(ban({}), [], 'without STRICT_ROLE the default stays a warning');
  assert.deepEqual(ban({ STRICT_ROLE: '0' }), []);
  assert.equal(ban({ STRICT_ROLE: '1', ROLE: 'beides' }).length, 1, 'the old spelling');
});

test('STRICT_ROLE: compose.yaml passes it to app and jobs, which still start', t => {
  const c = composeConfigWith(t, { STRICT_ROLE: '1' });
  if (!c) return;
  for (const s of ['app', 'jobs']) {
    const env = c.services[s].environment;
    assert.equal(env.STRICT_ROLE, '1', s);
    assert.deepEqual(
      startBans({ NODE_ENV: 'production', PGPASSWORD: 'eigenes', ...env }).filter(x => x.includes('ROLE')),
      [],
      s,
    );
  }
});
