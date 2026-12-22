/**
 * scripts/ops/setup-secrets.sh creates the files that compose.yaml mounts as
 * Docker secrets: newly generated, taken over from an old .env, never
 * overwritten, and not at all without the password of an existing database.
 * The script really runs (sh in a sandbox).
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  `chmod 700 "$ORDNER"` deleted → red: “a second run …” (an
 *      existing folder with 755 stays open)
 *   B  the check for ./pgdata18 without DB_PASSWORD deleted → red: “an
 *      existing database without DB_PASSWORD …” (new password generated)
 *   C  in richte_ein the query `[ -s "$ORDNER/$1" ]` deleted → red: “a
 *      second run …” (session_secret newly generated)
 *   D  compose.yaml: file ./secrets/pgweb_passwort instead of …_password → red: “compose.yaml
 *      mounts exactly these files”
 *   E  in scripts/ops/secrets-location.sh the branch for ./geheimnisse deleted → red: “an installation
 *      with only ./geheimnisse …” (setup-secrets.sh aborts: pgdata18 without DB_PASSWORD, because
 *      it looks into an empty ./secrets)
 *   F  that branch replaced by `mv geheimnisse secrets` → red in the same test (the folder an own
 *      compose file mounts is gone)
 *   G  the check for both folders deleted → red: “both folders: refused …” (exit 0)
 *   H  `setting SECRETS_DIR GEHEIMNIS_ORDNER` without the old name → red: “an old folder named in
 *      .env stays where it is” (SECRETS_DIR appended a second time)
 * Counter-checks (planned, verify in test phase; the data key is a default secret now):
 *   I  the call of data_key_secret in setup-secrets.sh removed → red: “a new installation gets random
 *      secrets …” and “a fresh install gets a new data key as secret …” (no data_key)
 *   J  an existing ./keys/data-key replaced by a new secret → red: “an existing key stays where it lies …”
 *   K  the check for data without a key removed → red: “data without a key: refused …” (a key is made)
 *   L  inside_data_dir() always false → red: “a key in the data folder is refused …” (exit 0)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ops', 'setup-secrets.sh');
const NAMES = [
  'data_key',
  'db_app_password',
  'db_jobs_password',
  'db_migration_password',
  'db_password',
  'db_system_jobs_password',
  'db_system_password',
  'db_system_web_password',
  'pgweb_db_password',
  'session_secret',
];

/** @param {import('node:test').TestContext} t */
function sandbox(t) {
  const location = fs.mkdtempSync(path.join(os.tmpdir(), 'geheimnisse-'));
  t.after(() => fs.rmSync(location, { recursive: true, force: true }));
  const run = (more = {}) =>
    spawnSync('sh', ['-c', 'umask 022; exec sh "$0"', SCRIPT], {
      cwd: location,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ...more },
    });
  /** @param {string} n */
  const read = n => fs.readFileSync(path.join(location, 'secrets', n), 'utf8');
  return { location, lauf: run, read };
}

test('a new installation gets random secrets, only reachable by the owner', t => {
  const s = sandbox(t);
  const r = s.lauf();
  assert.equal(r.status, 0, r.stderr);
  const dir = path.join(s.location, 'secrets');
  assert.deepEqual(fs.readdirSync(dir).sort(), NAMES);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700, 'the folder is open to others');
  for (const n of NAMES) assert.equal(fs.statSync(path.join(dir, n)).mode & 0o777, 0o444, `${n}: mode`);
  assert.match(s.read('session_secret'), /^[0-9a-f]{96}$/);
  assert.match(s.read('db_password'), /^[0-9a-f]{48}$/);
  assert.match(s.read('db_app_password'), /^[0-9a-f]{48}$/);
  assert.notEqual(s.read('db_password'), s.read('db_app_password'));
  assert.match(s.read('db_migration_password'), /^[0-9a-f]{48}$/);
  // Empty means: the reader role does not log in.
  assert.equal(s.read('pgweb_db_password'), '');
});

test('an existing installation takes over the values from .env', t => {
  const s = sandbox(t);
  fs.mkdirSync(path.join(s.location, 'pgdata18'));
  fs.writeFileSync(
    path.join(s.location, '.env'),
    [
      'BRICK_HOST=nas.example.lan',
      'SESSION_SECRET="alt-sitzung-mindestens-zweiunddreissig-zeichen"',
      'DB_PASSWORD=su+/=pw',
      "DB_APP_PASSWORD='app pw'",
      'PGWEB_PASSWORD=browser',
      '',
    ].join('\n'),
  );
  const r = s.lauf({ PGWEB: 'ja' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(s.read('session_secret'), 'alt-sitzung-mindestens-zweiunddreissig-zeichen');
  assert.equal(s.read('db_password'), 'su+/=pw');
  assert.equal(s.read('db_app_password'), 'app pw');
  // The migration role was added later; db-roles sets its password, so a new one fits.
  assert.match(s.read('db_migration_password'), /^[0-9a-f]{48}$/);
  assert.match(s.read('db_system_password'), /^[0-9a-f]{48}$/);
  assert.match(s.read('db_system_web_password'), /^[0-9a-f]{48}$/);
  assert.match(s.read('pgweb_db_password'), /^[0-9a-f]{48}$/);
  assert.match(r.stderr, /delete from \.env.*SESSION_SECRET DB_PASSWORD DB_APP_PASSWORD PGWEB_PASSWORD/);
});

test('an existing database without DB_PASSWORD does not get a new one', t => {
  const s = sandbox(t);
  fs.mkdirSync(path.join(s.location, 'pgdata18'));
  const r = s.lauf();
  assert.notEqual(r.status, 0, 'a new superuser password did not match the database');
  assert.match(r.stderr, /DB_PASSWORD/);
  assert.equal(fs.existsSync(path.join(s.location, 'secrets', 'db_password')), false);
});

test('a second run changes nothing, PGWEB=ja only fills the empty ones', t => {
  const s = sandbox(t);
  assert.equal(s.lauf().status, 0);
  const prior = Object.fromEntries(NAMES.map(n => [n, s.read(n)]));
  fs.chmodSync(path.join(s.location, 'secrets'), 0o755);
  const r = s.lauf({ PGWEB: 'ja' });
  assert.equal(r.status, 0, r.stderr);
  for (const n of NAMES.filter(n => n !== 'pgweb_db_password'))
    assert.equal(s.read(n), prior[n], `${n} newly generated`);
  assert.match(s.read('pgweb_db_password'), /^[0-9a-f]{48}$/);
  assert.equal(fs.statSync(path.join(s.location, 'secrets')).mode & 0o777, 0o700, 'an open folder stays open');
  const pw = s.read('pgweb_db_password');
  assert.equal(s.lauf({ PGWEB: 'ja' }).status, 0);
  assert.equal(s.read('pgweb_db_password'), pw);
});

test('compose.yaml mounts exactly these files', t => {
  const config = require('../helpers/compose').composeConfig(t);
  if (!config) return;
  const files = Object.values(config.secrets)
    .map(x => path.relative(path.join(ROOT, 'secrets'), x.file))
    .sort();
  assert.deepEqual(files, NAMES);
});

/** An installation from before the English name: ./geheimnisse with all files, and a database. */
function legacyInstallation(/** @type {string} */ location) {
  const dir = path.join(location, 'geheimnisse');
  fs.mkdirSync(dir, { mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  for (const n of NAMES) {
    fs.writeFileSync(path.join(dir, n), `value-of-${n}`);
    fs.chmodSync(path.join(dir, n), 0o444);
  }
  fs.mkdirSync(path.join(location, 'pgdata18'));
  return dir;
}

test('an installation with only ./geheimnisse keeps it, and .env points compose.yaml at it', t => {
  const s = sandbox(t);
  const dir = legacyInstallation(s.location);
  fs.writeFileSync(path.join(s.location, '.env'), 'BRICK_HOST=nas.lan', { mode: 0o640 });
  const r = s.lauf();
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /\.\/geheimnisse stays; SECRETS_DIR=\.\/geheimnisse written/);
  assert.equal(fs.existsSync(path.join(s.location, 'secrets')), false, 'a second folder appeared');
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  for (const n of NAMES) {
    assert.equal(fs.readFileSync(path.join(dir, n), 'utf8'), `value-of-${n}`, `${n} changed`);
    assert.equal(fs.statSync(path.join(dir, n)).mode & 0o777, 0o444, `${n}: mode`);
  }
  const env = path.join(s.location, '.env');
  assert.equal(fs.readFileSync(env, 'utf8'), 'BRICK_HOST=nas.lan\nSECRETS_DIR=./geheimnisse\n');
  assert.equal(fs.statSync(env).mode & 0o777, 0o640, '.env changed its permissions');
  const again = s.lauf();
  assert.equal(again.status, 0, again.stderr);
  assert.equal(fs.readFileSync(env, 'utf8'), 'BRICK_HOST=nas.lan\nSECRETS_DIR=./geheimnisse\n', 'written twice');
});

test('both folders: refused, nothing changes', t => {
  const s = sandbox(t);
  legacyInstallation(s.location);
  fs.mkdirSync(path.join(s.location, 'secrets'), { mode: 0o700 });
  const r = s.lauf();
  assert.notEqual(r.status, 0, 'one of the two folders was chosen silently');
  assert.match(r.stderr, /both \.\/secrets and \.\/geheimnisse exist/);
  assert.deepEqual(fs.readdirSync(path.join(s.location, 'secrets')), []);
  assert.deepEqual(fs.readdirSync(path.join(s.location, 'geheimnisse')).sort(), NAMES);
});

test('an old folder named in .env stays where it is', t => {
  for (const name of ['SECRETS_DIR', 'GEHEIMNIS_ORDNER']) {
    const s = sandbox(t);
    legacyInstallation(s.location);
    fs.writeFileSync(path.join(s.location, '.env'), `${name}=./geheimnisse\n`);
    const r = s.lauf();
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    assert.equal(fs.existsSync(path.join(s.location, 'secrets')), false, `${name}: a second folder`);
    assert.match(r.stdout, /done: \.\/geheimnisse/, name);
    assert.equal(fs.readFileSync(path.join(s.location, '.env'), 'utf8'), `${name}=./geheimnisse\n`, name);
  }
});

test('a fresh install gets a new data key as secret, a second run keeps it', t => {
  const s = sandbox(t);
  const r = s.lauf();
  assert.equal(r.status, 0, r.stderr);
  const key = s.read('data_key');
  assert.match(key, /^[A-Za-z0-9+/]{43}=\n$/);
  assert.equal(fs.statSync(path.join(s.location, 'secrets', 'data_key')).mode & 0o777, 0o444);
  assert.equal(s.lauf().status, 0);
  assert.equal(s.read('data_key'), key, 'a second run keeps the key');
  assert.equal(fs.existsSync(path.join(s.location, '.env')), false, 'nothing to name in .env');
});

test('an existing key stays where it lies, byte for byte, and .env names it once', t => {
  const s = sandbox(t);
  fs.mkdirSync(path.join(s.location, 'keys'));
  fs.mkdirSync(path.join(s.location, 'data'));
  fs.writeFileSync(path.join(s.location, 'data', 'x'), '1');
  fs.writeFileSync(path.join(s.location, 'keys', 'data-key'), 'vorhandener-schluessel\n');
  const r = s.lauf();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(path.join(s.location, 'secrets', 'data_key')), false, 'no second copy');
  assert.equal(fs.readFileSync(path.join(s.location, 'keys', 'data-key'), 'utf8'), 'vorhandener-schluessel\n');
  const env = () => fs.readFileSync(path.join(s.location, '.env'), 'utf8');
  assert.equal(env(), 'DATA_KEY_SECRET_FILE=./keys/data-key\n');
  assert.equal(s.lauf().status, 0);
  assert.equal(env(), 'DATA_KEY_SECRET_FILE=./keys/data-key\n', 'written twice');
});

test('data without a key: refused, no new key', t => {
  const s = sandbox(t);
  fs.mkdirSync(path.join(s.location, 'data'));
  fs.writeFileSync(path.join(s.location, 'data', 'x'), '1');
  const r = s.lauf();
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /holds data, but there is no data key/);
  assert.equal(fs.existsSync(path.join(s.location, 'secrets', 'data_key')), false);
});

test('a key in the data folder is refused unless confirmed', t => {
  const s = sandbox(t);
  fs.mkdirSync(path.join(s.location, 'data'));
  fs.writeFileSync(path.join(s.location, 'data', 'key'), 'k\n');
  fs.writeFileSync(path.join(s.location, '.env'), 'DATA_KEY_SECRET_FILE=./data/key\n');
  const r = s.lauf();
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /lies in data; every backup of the data would carry the key/);
  const confirmed = s.lauf({ PROTECTION_OFF_CONFIRMED: 'DATA_KEY_FILE' });
  assert.equal(confirmed.status, 0, confirmed.stderr);
  assert.match(confirmed.stderr, /\(confirmed\)/);
});
