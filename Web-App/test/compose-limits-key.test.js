/**
 * Operation: every service in compose.yaml has limits for memory, processes
 * and CPU, and the data key is read-only for app and jobs — it is created
 * by the service `schluessel`, whose script really runs here (paths bent into
 * a sandbox, owner the current user).
 *
 * compose.yaml is read as Docker reads it (helpers/compose.js). Counter-checks (measured
 * 03.11.2026, A and B again on 01.12.2026 against `docker compose config`, each alone):
 *   A  mem_limit deleted for caddy → red: “every service has limits" (caddy)
 *   B  ./schluessel for jobs again without :ro → red: “… read-only" (jobs)
 *   C  in the script the check for the old key deleted → red: “an
 *      old key in data/ stays the only one"
 *   D  in the script `umask 077` and `chmod 400` deleted → red: “only the
 *      owner reads it"
 *   E  `|| true` after chown/chmod removed → red: “a chown that CIFS refuses
 *      does not stop the key from being created" (exit 1 instead of 0)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const { composeConfig, mounts } = require('./helpers/compose');

/** The service's name in compose.yaml (a stored name, not ours to translate). */
const KEY_SERVICE = 'schluessel';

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
    const key = services[n].volumes.find(v => v.target === '/app/schluessel');
    assert.ok(
      key && key.read_only === true && mounts({ volumes: [key] })[0] === 'schluessel:/app/schluessel',
      `${n}: „./schluessel“ read-only`,
    );
    assert.equal(
      services[n].depends_on?.[KEY_SERVICE]?.condition,
      'service_completed_successfully',
      `${n} does not wait for the key`,
    );
  }
  assert.deepEqual(services[KEY_SERVICE].entrypoint, ['sh', '/app/create-keys.sh']);
  assert.equal(services[KEY_SERVICE].network_mode, 'none');
  const copy = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
  assert.match(copy, /^COPY .*\bcreate-keys\.sh\b.* \.\/$/m, 'the script is not in the image');
  assert.match(copy, /^COPY .*\bdata-permissions\.sh\b.* \.\/$/m, 'data-permissions.sh is not in the image');
});

function sandbox() {
  const location = fs.mkdtempSync(path.join(os.tmpdir(), 'schluessel-'));
  fs.mkdirSync(path.join(location, 'schluessel'));
  fs.mkdirSync(path.join(location, 'data'));
  const run = () =>
    spawnSync('sh', [path.join(ROOT, 'create-keys.sh')], {
      encoding: 'utf8',
      env: {
        ...process.env,
        SCHLUESSEL_ORDNER: path.join(location, 'schluessel'),
        ALTER_SCHLUESSEL: path.join(location, 'data', '.datenschluessel'),
        SCHLUESSEL_EIGNER: os.userInfo().username,
      },
    });
  return { location, lauf: run, file: path.join(location, 'schluessel', 'datenschluessel') };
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

test('an old key in data/ stays the only one', t => {
  const { location, lauf: run, file } = sandbox();
  t.after(() => fs.rmSync(location, { recursive: true, force: true }));
  fs.writeFileSync(path.join(location, 'data', '.datenschluessel'), Buffer.alloc(32, 7).toString('base64'));
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(file), false, 'a second key next to the old one');
});

test('a chown that CIFS refuses does not stop the key from being created', t => {
  const { location, file } = sandbox();
  t.after(() => fs.rmSync(location, { recursive: true, force: true }));
  // A nonexistent owner makes chown fail the same way CIFS/SMB with a fixed
  // uid does (ERROR exit from the script's own `set -eu`), without needing
  // an actual network mount to reproduce it.
  const r = spawnSync('sh', [path.join(ROOT, 'create-keys.sh')], {
    encoding: 'utf8',
    env: {
      ...process.env,
      SCHLUESSEL_ORDNER: path.join(location, 'schluessel'),
      ALTER_SCHLUESSEL: path.join(location, 'data', '.datenschluessel'),
      SCHLUESSEL_EIGNER: 'kein-solcher-benutzer-vorhanden',
    },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(file), 'the key itself is still created');
});
