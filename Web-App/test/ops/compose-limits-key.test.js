/**
 * Operation: every service in compose.yaml has limits for memory, processes
 * and CPU, and the data key is read-only for app and jobs — it is created
 * by the service `keys`, whose script really runs here (paths bent into
 * a sandbox, owner the current user).
 *
 * compose.yaml is read as Docker reads it (helpers/compose.js). Counter-checks (measured
 * 03.11.2026, A and B again on 01.12.2026 against `docker compose config`, each alone):
 *   A  mem_limit deleted for caddy → red: “every service has limits" (caddy)
 *   B  ./keys for jobs again without :ro → red: “… read-only" (jobs)
 *   C  in the script the branch for the old key deleted → red: “an old key in data/
 *      is copied into the key folder" (a fresh key instead of the old one)
 *   D  in the script `umask 077` and `chmod 400` deleted → red: “only the
 *      owner reads it"
 *   E  `|| true` after chown/chmod removed → red: “a chown that CIFS refuses
 *      does not stop the key from being created" (exit 1 instead of 0)
 *   F  for jobs `./keys:/app/keys:ro` instead of `${DATA_KEY_DIR:-./keys}` → red:
 *      “DATA_KEY_DIR=./schluessel keeps the old folder" (jobs: keys:/app/keys)
 *   G  `depends_on: keys` of data-permissions deleted → red: “DATA_KEY_DIR moves …"
 *      (undefined instead of service_completed_successfully)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');
const { composeConfig, composeConfigWith, mounts } = require('../helpers/compose');

/** The service's name in compose.yaml (a stored name, not ours to translate). */
const KEY_SERVICE = 'keys';

test('every service has limits for memory, processes and CPU', t => {
  const services = composeConfig(t)?.services;
  if (!services) return;
  const names = Object.keys(services);
  assert.ok(names.length >= 6, `only ${names.join(', ')}`);
  const missing = [];
  for (const [n, s] of Object.entries(services)) {
    const mem = Number(s.mem_limit);
    if (!(mem >= 32 * 2 ** 20 && mem <= 4 * 2 ** 30)) missing.push(`${n}: mem_limit ${s.mem_limit}`);
    if (!(s.pids_limit > 0 && s.pids_limit <= 512)) missing.push(`${n}: pids_limit ${s.pids_limit}`);
    if (!(Number(s.cpus) > 0 && Number(s.cpus) <= 4)) missing.push(`${n}: cpus ${s.cpus}`);
  }
  assert.deepEqual(missing, [], 'every service has limits');
});

test('app and jobs only see the data key read-only', t => {
  const services = composeConfig(t)?.services;
  if (!services) return;
  for (const n of ['app', 'jobs']) {
    const key = services[n].volumes.find((/** @type {{ target: string; }} */ v) => v.target === '/app/keys');
    assert.ok(
      key && key.read_only === true && mounts({ volumes: [key] })[0] === 'keys:/app/keys',
      `${n}: „./keys“ read-only`,
    );
    assert.equal(
      services[n].depends_on?.[KEY_SERVICE]?.condition,
      'service_completed_successfully',
      `${n} does not wait for the key`,
    );
  }
  assert.deepEqual(services[KEY_SERVICE].entrypoint, ['sh', '/app/create-keys.sh']);
  assert.equal(services[KEY_SERVICE].network_mode, 'none');
});

test('DATA_KEY_DIR moves the key folder for every service that mounts it', t => {
  const keyFolders = (/** @type {Record<string, import('../helpers/compose').ComposeService>} */ services) =>
    Object.fromEntries(
      Object.entries(services)
        .map(([n, s]) => [
          n,
          mounts({
            volumes: (s.volumes ?? []).filter((/** @type {{ target: string; }} */ v) => v.target === '/app/keys'),
          }),
        ])
        .filter(([, m]) => m.length > 0),
    );
  const standard = composeConfig(t)?.services;
  if (!standard) return;
  assert.deepEqual(keyFolders(standard), {
    [KEY_SERVICE]: ['keys:/app/keys'],
    app: ['keys:/app/keys'],
    jobs: ['keys:/app/keys'],
  });
  const kept = composeConfigWith(t, { DATA_KEY_DIR: './schluessel' })?.services;
  if (!kept) return;
  assert.deepEqual(
    keyFolders(kept),
    { [KEY_SERVICE]: ['schluessel:/app/keys'], app: ['schluessel:/app/keys'], jobs: ['schluessel:/app/keys'] },
    'DATA_KEY_DIR=./schluessel keeps the old folder',
  );
  // The key service reads an empty ./data as a fresh install; it must look before data-permissions fills it.
  assert.equal(standard['data-permissions'].depends_on?.[KEY_SERVICE]?.condition, 'service_completed_successfully');
});

/** create-keys.sh with its /app paths bent into `location`.
 * @param {string} location
 */
function keyEnv(location) {
  return {
    KEY_DIR: path.join(location, 'keys'),
    LEGACY_KEY_DIR: path.join(location, 'schluessel'),
    LEGACY_DATA_KEY: path.join(location, 'data', '.datenschluessel'),
    KEY_DATA_DIR: path.join(location, 'data'),
    DATA_KEY_FILE: '',
    DATA_KEY_ALT_FILE: '',
    DATA_KEY_CREATE: '',
  };
}

function sandbox() {
  const location = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-'));
  fs.mkdirSync(path.join(location, 'keys'));
  fs.mkdirSync(path.join(location, 'data'));
  const run = () =>
    spawnSync('sh', [path.join(ROOT, 'create-keys.sh')], {
      encoding: 'utf8',
      env: { ...process.env, ...keyEnv(location), KEY_OWNER: os.userInfo().username },
    });
  return { location, lauf: run, file: path.join(location, 'keys', 'data-key') };
}

test('the key is created once, only the owner reads it', t => {
  const { location, lauf: run, file } = sandbox();
  t.after(() => fs.rmSync(location, { recursive: true, force: true }));
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  const firstOne = fs.readFileSync(file, 'utf8');
  assert.equal(Buffer.from(firstOne.trim(), 'base64').length, 32);
  assert.equal(fs.statSync(file).mode & 0o777, 0o400, 'only the owner reads it');
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  fs.chmodSync(file, 0o600);
  assert.equal(run().status, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), firstOne, 'a second run replaces the key');
});

test('an old key in data/ is copied into the key folder', t => {
  const { location, lauf: run, file } = sandbox();
  t.after(() => fs.rmSync(location, { recursive: true, force: true }));
  const previous = Buffer.alloc(32, 7).toString('base64');
  fs.writeFileSync(path.join(location, 'data', '.datenschluessel'), previous);
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(file, 'utf8'), previous, 'a second key next to the old one');
  assert.equal(fs.statSync(file).mode & 0o777, 0o400);
});

test('a chown that CIFS refuses does not stop the key from being created', t => {
  const { location, file } = sandbox();
  t.after(() => fs.rmSync(location, { recursive: true, force: true }));
  // A nonexistent owner makes chown fail the same way CIFS/SMB with a fixed
  // uid does (ERROR exit from the script's own `set -eu`), without needing
  // an actual network mount to reproduce it.
  const r = spawnSync('sh', [path.join(ROOT, 'create-keys.sh')], {
    encoding: 'utf8',
    env: { ...process.env, ...keyEnv(location), KEY_OWNER: 'kein-solcher-benutzer-vorhanden' },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(file), 'the key itself is still created');
});
