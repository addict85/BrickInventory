/**
 * The key folder moved from ./schluessel/datenschluessel to ./keys/data-key. create-keys.sh
 * (the service `schluessel`) and scripts/ops/rotate-data-key.sh really run here, with the
 * container paths bent into a sandbox: an existing install never gets a fresh key.
 *
 * Counter-checks (measured 06.12.2026, each alone):
 *   A  take_over() call for datenschluessel deleted → red: “an old datenschluessel is
 *      renamed …” (no data-key) and “two different keys …” (exit 0)
 *   B  `cmp -s` in take_over() replaced by `true` → red: “two different keys under the old and the new name stop the start”
 *      (exit 0, the old name removed)
 *   C  the branch for a mount at /app/schluessel only deleted → red: “an own compose file
 *      …” and “a rotation in the old folder …” (the script looks in the missing ./keys)
 *   D  the check of ./data before creating deleted → red: “data without a key …”
 *   E  `[ ! -e "$PREVIOUS" ]` deleted there → red: “a rotation in the old folder …”
 *      (exit 1, no new key)
 *   F  in data-key-location.sh the fallback to ./schluessel deleted → red: “a rotation
 *      in the old folder …” (keys/data-key is missing)
 *   G  (20.12.2026) the start-password folder not created → red: “an old datenschluessel is
 *      renamed …” (start-password missing in the listing)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const randomKey = () => crypto.randomBytes(32).toString('base64');

/** A sandbox for /app: `keys` and `schluessel` only exist where a test mounts them.
 * @param {import('node:test').TestContext} t
 */
function sandbox(t, { keys = true, legacy = false, data = false } = {}) {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'key-rename-'));
  t.after(() => fs.rmSync(app, { recursive: true, force: true }));
  fs.mkdirSync(path.join(app, 'data'));
  if (keys) fs.mkdirSync(path.join(app, 'keys'));
  if (legacy) fs.mkdirSync(path.join(app, 'schluessel'));
  if (data) fs.mkdirSync(path.join(app, 'data', 'images'));
  const run = (env = {}) =>
    spawnSync('sh', [path.join(ROOT, 'create-keys.sh')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        KEY_DIR: path.join(app, 'keys'),
        LEGACY_KEY_DIR: path.join(app, 'schluessel'),
        LEGACY_DATA_KEY: path.join(app, 'data', '.datenschluessel'),
        KEY_DATA_DIR: path.join(app, 'data'),
        KEY_OWNER: os.userInfo().username,
        DATA_KEY_FILE: '',
        DATA_KEY_ALT_FILE: '',
        DATA_KEY_CREATE: '',
        ...env,
      },
    });
  const at = (/** @type {string[]} */ ...p) => path.join(app, ...p);
  return { app, run, at };
}

test('an old datenschluessel is renamed to data-key, byte for byte, never replaced', t => {
  const { run, at } = sandbox(t, { data: true });
  const current = randomKey(),
    previous = randomKey();
  fs.writeFileSync(at('keys', 'datenschluessel'), current, { mode: 0o400 });
  fs.writeFileSync(at('keys', 'datenschluessel.alt'), previous, { mode: 0o400 });
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(at('keys', 'data-key'), 'utf8'), current);
  assert.equal(fs.readFileSync(at('keys', 'data-key.old'), 'utf8'), previous);
  assert.deepEqual(fs.readdirSync(at('keys')).sort(), ['data-key', 'data-key.old', 'start-password']);
  assert.equal(run().status, 0, 'a second start');
  assert.equal(fs.readFileSync(at('keys', 'data-key'), 'utf8'), current);
});

test('two different keys under the old and the new name stop the start', t => {
  const { run, at } = sandbox(t, { data: true });
  const a = randomKey(),
    b = randomKey();
  fs.writeFileSync(at('keys', 'data-key'), a);
  fs.writeFileSync(at('keys', 'datenschluessel'), b);
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /verschiedene Schlüssel/);
  assert.equal(fs.readFileSync(at('keys', 'data-key'), 'utf8'), a);
  assert.equal(fs.readFileSync(at('keys', 'datenschluessel'), 'utf8'), b);
});

test('an own compose file with /app/schluessel and DATA_KEY_FILE keeps its key and names', t => {
  const { run, at } = sandbox(t, { keys: false, legacy: true, data: true });
  const k = randomKey();
  fs.writeFileSync(at('schluessel', 'datenschluessel'), k);
  for (const env of [{}, { DATA_KEY_FILE: at('schluessel', 'datenschluessel') }]) {
    const r = run(env);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fs.readdirSync(at('schluessel')), ['datenschluessel'], JSON.stringify(env));
    assert.equal(fs.readFileSync(at('schluessel', 'datenschluessel'), 'utf8'), k);
  }
  assert.equal(fs.existsSync(at('keys')), false);
});

test('data without a key is an existing install: no new key, unless asked for', t => {
  const { run, at } = sandbox(t, { data: true });
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.stderr, /mv schluessel keys.*DATA_KEY_DIR=\.\/schluessel/s);
  assert.deepEqual(fs.readdirSync(at('keys')), []);
  // The old folder mounted next to the new, empty one: move it, do not guess.
  fs.mkdirSync(at('schluessel'));
  fs.writeFileSync(at('schluessel', 'datenschluessel'), randomKey());
  assert.equal(run({ DATA_KEY_CREATE: '1' }).status, 1, 'a key in the old folder was ignored');
  assert.deepEqual(fs.readdirSync(at('keys')), []);
  fs.rmSync(at('schluessel'), { recursive: true });
  const asked = run({ DATA_KEY_CREATE: '1' });
  assert.equal(asked.status, 0, asked.stderr);
  assert.equal(Buffer.from(fs.readFileSync(at('keys', 'data-key'), 'utf8').trim(), 'base64').length, 32);
});

test('a rotation in the old folder keeps the previous key and creates the new one there', t => {
  const { app, run, at } = sandbox(t, { keys: false, legacy: true, data: true });
  const previous = randomKey();
  fs.writeFileSync(at('schluessel', 'datenschluessel'), previous);
  const bin = path.join(app, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // The installation folder on the host is `app` here: ./schluessel, no ./keys, no .env.
  const rotate = spawnSync('sh', [path.join(ROOT, 'scripts', 'ops', 'rotate-data-key.sh'), 'start'], {
    cwd: app,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, DATA_KEY_DIR: '' },
  });
  assert.equal(rotate.status, 0, rotate.stderr);
  assert.equal(fs.readFileSync(at('schluessel', 'datenschluessel.alt'), 'utf8'), previous);
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  const fresh = fs.readFileSync(at('schluessel', 'datenschluessel'), 'utf8');
  assert.notEqual(fresh, previous);
  assert.deepEqual(fs.readdirSync(at('schluessel')).sort(), ['datenschluessel', 'datenschluessel.alt']);
});
