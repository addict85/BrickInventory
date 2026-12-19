/**
 * The data key lives outside data/: from DATA_KEY_FILE, default
 * <APP_ROOT>/keys/data-key. A key in data/.datenschluessel is moved there
 * (or, as a copy of it, deleted); where that fails, operation refuses the
 * start. The names from before the English rename (schluessel/datenschluessel)
 * keep running with a warning; two different keys stop the start. Every case
 * runs in its own process with its own APP_ROOT.
 *
 * Counter-checks (measured 01.11.2026):
 *   A  keyFile() without config().dataKeyFile → red: “the
 *      key from DATA_KEY_FILE …"
 *   B  fallback to data/.datenschluessel removed → red: “a key in data/ is
 *      moved …" (new key, the old secrets would be lost)
 *   I  leaveDataFolder() not called → red: “a key in data/ is moved …” and “a copy in
 *      data/ …” (the file stays in data/)
 *   J  refuseOrWarn() only warning, also in operation → red: “in operation a key that
 *      cannot leave data/ …” (exit 0)
 *   C  comparison of the two files removed → red: “two different …"
 *   D  (30.11.2026) the /run/secrets/ check in dataKey() removed → red: “a missing Docker
 *      secret stops the start …” (a fresh key appears)
 *   E  (06.12.2026) APP_ROOT/schluessel/datenschluessel dropped from the older files → red:
 *      “a key under the names from before …” (a fresh keys/data-key)
 *   F  otherName() returning null → red: “two different keys …”, “a key under the names
 *      from before …” (explicit DATA_KEY_FILE) and “the previous key of a rotation …”
 *   G  the comparison with the older files removed → red: “two different keys stop …”
 *   H  (12.12.2026) dataKey() back to `readSecretKey(file) ?? fresh` after a failed link → red:
 *      “a key that cannot be saved stops the start …” (exit 0, no file)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DIST } = require('../helpers/sources');
require('../helpers/sources').buildAndRequire();

/** Loads the key in a fresh process; returns it base64 together with stderr. `prelude` runs first.
 * @param {string} root
 */
function load(root, env = {}, prelude = '') {
  const script = `${prelude}
    const g = require(${JSON.stringify(path.join(DIST, 'src/infra/secret.js'))});
    process.stdout.write(g.dataKey().toString('base64'));`;
  const r = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    env: { ...process.env, DATA_KEY: '', DATA_KEY_FILE: '', APP_ROOT: root, ...env },
  });
  return { key: r.status === 0 ? r.stdout : null, error: r.stderr, status: r.status };
}

/** The previous key of a rotation in a fresh process, base64 or null.
 * @param {string} root
 * @param {{ DATA_KEY_ALT_FILE: string; }} env
 */
function loadOld(root, env) {
  const script = `const g = require(${JSON.stringify(path.join(DIST, 'src/infra/secret.js'))});
    process.stdout.write(String(g.oldKey()?.toString('base64') ?? null));`;
  const r = spawnSync(process.execPath, ['-e', script], {
    encoding: 'utf8',
    env: { ...process.env, DATA_KEY: '', DATA_KEY_ALT: '', APP_ROOT: root, ...env },
  });
  return { key: r.status === 0 ? r.stdout : null, error: r.stderr };
}

/** @param {import('node:test').TestContext} t */
function installation(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'datenschluessel-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'data'));
  return root;
}
const randomValue = () => crypto.randomBytes(32).toString('base64');

test('the key from DATA_KEY_FILE is used, nothing ends up in data/', t => {
  const root = installation(t),
    file = path.join(root, 'geheim', 'k'),
    k = randomValue();
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, k + '\n', { mode: 0o600 });
  const r = load(root, { DATA_KEY_FILE: file });
  assert.equal(r.key, k, r.error);
  assert.doesNotMatch(r.error, /data folder/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'data')), []);
});

test('without a key it is created under keys/, readable only by the owner', t => {
  const root = installation(t);
  const r = load(root);
  const file = path.join(root, 'keys', 'data-key');
  assert.equal(fs.readFileSync(file, 'utf8'), r.key);
  assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.deepEqual(fs.readdirSync(path.join(root, 'data')), []);
  assert.equal(load(root).key, r.key, 'the second start takes the same one');
});

test('a key in data/ is moved to the key file, readable only by the owner', t => {
  const root = installation(t),
    previous = randomValue();
  fs.writeFileSync(path.join(root, 'data', '.datenschluessel'), previous, { mode: 0o644 });
  const fresh = path.join(root, 'keys', 'data-key');
  const r = load(root, { DATA_KEY_FILE: fresh });
  assert.equal(r.key, previous, r.error);
  assert.equal(fs.readFileSync(fresh, 'utf8').trim(), previous);
  assert.equal(fs.statSync(fresh).mode & 0o077, 0);
  assert.deepEqual(fs.readdirSync(path.join(root, 'data')), [], 'the key stayed in data/');
  assert.match(r.error, /moved out of the data folder/);
  const afterwards = load(root, { DATA_KEY_FILE: fresh });
  assert.equal(afterwards.key, previous);
  assert.doesNotMatch(afterwards.error, /data folder/);
});

test('a copy in data/ of the key file is deleted', t => {
  const root = installation(t),
    k = randomValue();
  fs.mkdirSync(path.join(root, 'keys'));
  fs.writeFileSync(path.join(root, 'keys', 'data-key'), k);
  fs.writeFileSync(path.join(root, 'data', '.datenschluessel'), `${k}\n`);
  const r = load(root);
  assert.equal(r.key, k, r.error);
  assert.deepEqual(fs.readdirSync(path.join(root, 'data')), []);
});

test('in operation a key that cannot leave data/ refuses the start; in development it warns', t => {
  const root = installation(t),
    previous = randomValue();
  const old = path.join(root, 'data', '.datenschluessel');
  fs.writeFileSync(old, previous);
  const readOnly = `require('node:fs').linkSync = () => {
      throw Object.assign(new Error('EROFS: read-only file system, link'), { code: 'EROFS' });
    };`;
  const refused = load(root, { NODE_ENV: 'production' }, readOnly);
  assert.equal(refused.key, null, 'the start went on with the key in data/');
  assert.match(refused.error, /cannot be moved.*start refused.*UPGRADE\.md#datenschluessel-ort/s);
  assert.equal(fs.readFileSync(old, 'utf8'), previous, 'the only key was deleted');
  const warned = load(root, { NODE_ENV: 'development' }, readOnly);
  assert.equal(warned.key, previous, warned.error);
  assert.match(warned.error, /cannot be moved/);
  assert.equal(fs.existsSync(path.join(root, 'keys', 'data-key')), false);
});

test('two different keys stop the startup: in data/, or under the old and the new name', t => {
  for (const older of [
    ['data', '.datenschluessel'],
    ['keys', 'datenschluessel'],
  ]) {
    const root = installation(t);
    fs.mkdirSync(path.join(root, 'keys'));
    fs.writeFileSync(path.join(root, 'keys', 'data-key'), randomValue());
    fs.writeFileSync(path.join(root, ...older), randomValue());
    const r = load(root);
    assert.equal(r.key, null, older.join('/'));
    assert.match(r.error, /two different data keys/);
  }
});

test('a missing Docker secret stops the start instead of creating a key', t => {
  const root = installation(t);
  const file = `/run/secrets/brickinventory-test-${process.pid}`;
  t.after(() => fs.rmSync(file, { force: true }));
  const r = load(root, { DATA_KEY_FILE: file });
  assert.equal(r.key, null, 'a key was created');
  assert.match(r.error, /Docker secret .* missing/);
  assert.equal(fs.existsSync(file), false);
});

test('the key from a Docker secret file, with its line break', t => {
  const root = installation(t),
    file = path.join(root, 'run-secrets', 'data_key'),
    k = randomValue();
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, `${k}\n`, { mode: 0o400 });
  assert.equal(load(root, { DATA_KEY_FILE: file }).key, k);
});

test('a key under the names from before the English rename is used, no new one appears', t => {
  const root = installation(t),
    k = randomValue();
  fs.mkdirSync(path.join(root, 'schluessel'));
  fs.writeFileSync(path.join(root, 'schluessel', 'datenschluessel'), k);
  // The default location, and an own compose file that names the old file of a renamed key.
  const standard = load(root);
  assert.equal(standard.key, k, standard.error);
  assert.match(standard.error, /keys[\\/]data-key is missing; using .*datenschluessel/);
  assert.equal(fs.existsSync(path.join(root, 'keys')), false, 'a second key was created');
  fs.renameSync(path.join(root, 'schluessel', 'datenschluessel'), path.join(root, 'schluessel', 'data-key'));
  const named = load(root, { DATA_KEY_FILE: path.join(root, 'schluessel', 'datenschluessel') });
  assert.equal(named.key, k, named.error);
  assert.deepEqual(fs.readdirSync(path.join(root, 'schluessel')), ['data-key']);
});

test('the previous key of a rotation is found under its old name', t => {
  const root = installation(t),
    current = randomValue(),
    previous = randomValue();
  fs.mkdirSync(path.join(root, 'keys'));
  fs.writeFileSync(path.join(root, 'keys', 'data-key'), current);
  fs.writeFileSync(path.join(root, 'keys', 'datenschluessel.alt'), previous);
  const r = loadOld(root, { DATA_KEY_ALT_FILE: path.join(root, 'keys', 'data-key.old') });
  assert.equal(r.key, previous, r.error);
});

test('a key that cannot be saved stops the start instead of living only in memory', t => {
  const root = installation(t);
  const noLinks = `require('node:fs').linkSync = () => {
      throw Object.assign(new Error('EPERM: operation not permitted, link'), { code: 'EPERM' });
    };`;
  const r = load(root, {}, noLinks);
  assert.notEqual(r.status, 0, 'the start went on with a key nobody saved');
  assert.match(r.error, /EPERM/);
  assert.deepEqual(fs.readdirSync(path.join(root, 'keys')), [], 'the temporary file stayed behind');
});
