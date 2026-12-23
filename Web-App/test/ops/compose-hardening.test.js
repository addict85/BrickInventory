/**
 * Hardening of the services in compose.yaml as Docker reads it (`docker compose config`, see
 * helpers/compose.js): privileges, writable places, networks, secrets and Caddy's start command.
 *
 * Counter-checks (measured 29.10.–15.11.2026 on the text; A–E again on 01.12.2026 against the
 * normalised configuration, each alone, then reverted):
 *   A  cap_drop removed from the service app → red “app: cap_drop: [ALL] missing”
 *   C  for jobs `user: brickinv` deleted → red “jobs runs as root”
 *   D  port 3000 of the app published → red “the app publishes a port bypassing the proxy”
 *   E  for jobs db_password added under secrets → red “jobs knows the superuser password”
 * Further counter-checks stand with the individual tests.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { composeConfig, mounts, secretNames } = require('../helpers/compose');

const ROOT = path.join(__dirname, '..', '..');

test('no service gains privileges, each has only the necessary capabilities', t => {
  const services = composeConfig(t)?.services;
  if (!services) return;
  const expected = {
    postgres: ['CHOWN', 'DAC_OVERRIDE', 'FOWNER', 'SETGID', 'SETUID'],
    app: /** @type {unknown[]} */ ([]),
    jobs: /** @type {unknown[]} */ ([]),
    'data-permissions': ['CHOWN', 'DAC_OVERRIDE', 'SETGID', 'SETUID'],
    migration: /** @type {unknown[]} */ ([]),
    'db-roles': /** @type {unknown[]} */ ([]),
    'db-grants': /** @type {unknown[]} */ ([]),
    caddy: /** @type {unknown[]} */ ([]),
    'caddy-permissions': ['CHOWN', 'DAC_OVERRIDE'],
  };
  for (const [serviceFn, caps] of Object.entries(expected)) {
    const service = services[serviceFn];
    assert.ok(service?.security_opt?.includes('no-new-privileges:true'), `${serviceFn}: no-new-privileges is missing`);
    assert.deepEqual(service.cap_drop, ['ALL'], `${serviceFn}: cap_drop: [ALL] is missing`);
    assert.deepEqual([...(service.cap_add ?? [])].sort(), caps, `${serviceFn}: unexpected capabilities`);
  }
});

test('the app only writes to ./data and /tmp — data-permissions too', t => {
  const app = composeConfig(t)?.services.app;
  if (!app) return;
  assert.equal(app.read_only, true, 'app: read_only is missing');
  assert.equal(app.tmpfs.length, 1);
  assert.match(app.tmpfs[0], /^\/tmp:rw,noexec,nosuid,nodev,size=\d+m$/, 'app: /tmp as tmpfs is missing');
  assert.ok(mounts(app).includes('data:/app/data'), 'app: ./data is not mounted at /app/data');
  assert.ok(
    (app.volumes ?? [])
      .filter((/** @type {{ read_only: unknown }} */ v) => !v.read_only)
      .every((/** @type {{ target: string; }} */ v) => v.target === '/app/data'),
    'app writes into another mount',
  );

  const ep = fs.readFileSync(path.join(ROOT, 'data-permissions.sh'), 'utf8');
  // Executed fully once, /app/data in the sandbox; id, su-exec and chown are substitutes.
  // Counter-check (measured 11.11.2026): `/app/data/images/sets \` deleted from the mkdir list
  // → red “data-permissions does not create what the server needs”.
  const location = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'data-permissions-'));
  try {
    const data = path.join(location, 'data'),
      bin = path.join(location, 'bin');
    fs.mkdirSync(data);
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'id'), '#!/bin/sh\necho 4242\n', { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'su-exec'), '#!/bin/sh\nshift\nexec "$@"\n', { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'chown'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const r = require('node:child_process').spawnSync('sh', ['-c', ep.replaceAll('/app/data', data)], {
      encoding: 'utf8',
      env: { PATH: `${bin}:/usr/bin:/bin`, BRICKINV_CHOWN: 'always' },
    });
    assert.equal(r.status, 0, r.stderr);
    const created = fs.readdirSync(data, { recursive: true }).sort();
    assert.deepEqual(
      created,
      ['.eigentuemer', 'images', 'images/minifigs', 'images/parts', 'images/sets', 'instructions', 'uploads'],
      'data-permissions does not create what the server needs',
    );
    assert.equal(fs.readFileSync(path.join(data, '.eigentuemer'), 'utf8'), '4242');
  } finally {
    fs.rmSync(location, { recursive: true, force: true });
  }
});

// Counter-checks (measured 11.11.2026, each alone): for jobs `user: brickinv`
// deleted → red “jobs runs as root”; for data-permissions `- ./keys:/app/keys`
// added → red “data-permissions sees more than ./data”; `network_mode: none` there
// deleted → red “data-permissions needs no network”; for app the dependency
// on data-permissions deleted → red “app does not wait for data-permissions”.
test('root sets up ./data only in the service data-permissions, app and jobs run as brickinv', t => {
  const d = composeConfig(t)?.services;
  if (!d) return;
  const rights = d['data-permissions'];
  assert.ok(rights, 'Service data-permissions is missing');
  assert.equal(rights.user, 'root');
  assert.equal(rights.network_mode, 'none', 'data-permissions needs no network');
  assert.equal(rights.read_only, true);
  assert.deepEqual(rights.entrypoint, ['sh', '/app/data-permissions.sh']);
  // Only ./data: a symlink of the service must lead root to nothing else.
  assert.deepEqual(
    (rights.volumes || []).map(
      (/** @type {{ source: string, target: string }} */ v) => `${path.relative(ROOT, v.source)}:${v.target}`,
    ),
    ['data:/app/data'],
    'data-permissions sees more than ./data',
  );
  assert.equal(rights.secrets, undefined, 'data-permissions sees more than ./data');
  assert.equal(rights.image, d.app.image, 'data-permissions.sh comes from the app image');
  for (const n of ['app', 'jobs']) {
    assert.equal(d[n].user, 'brickinv', `${n} runs as root`);
    assert.equal(
      d[n].depends_on?.['data-permissions']?.condition,
      'service_completed_successfully',
      `${n} does not wait for data-permissions`,
    );
  }
});

// Counter-checks (measured 01.11.2026): DATA_KEY_FILE deleted for jobs → red
// “jobs: DATA_KEY_FILE missing”; path to /app/data/.datenschluessel → red “… ./data”.
test('the data key lies outside of ./data for app and jobs', t => {
  const config = composeConfig(t);
  const services = config?.services;
  if (!services) return;
  for (const serviceFn of ['app', 'jobs']) {
    const service = services[serviceFn];
    const file = service.environment?.DATA_KEY_FILE;
    assert.ok(file, `${serviceFn}: DATA_KEY_FILE is missing`);
    // As a Docker secret: read-only under /run/secrets, its file on the host must not lie in ./data.
    if (file.startsWith('/run/secrets/')) {
      const name = path.basename(file);
      assert.ok(
        (service.secrets ?? []).some((/** @type {{ source: string }} */ s) => s.source === name),
        `${serviceFn}: secret ${name} is not mounted`,
      );
      const source = config.secrets?.[name]?.file;
      assert.ok(source, `${serviceFn}: secret ${name} has no file`);
      const inData = path.relative(path.join(ROOT, 'data'), source);
      assert.ok(inData.startsWith('..') || path.isAbsolute(inData), `${serviceFn}: the key is in ./data`);
      continue;
    }
    const dir = (service.volumes ?? []).find(
      (/** @type {{ type: string; target: string; }} */ v) => v.type === 'bind' && file.startsWith(v.target + '/'),
    );
    assert.ok(dir, `${serviceFn}: ${file} is not in any mounted folder`);
    assert.notEqual(path.relative(ROOT, dir.source), 'data', `${serviceFn}: the key is in ./data again`);
    assert.equal(dir.read_only, true, `${serviceFn}: the key folder is writable`);
  }
});

// Counter-checks (measured on 30.10.2026): default back to `${TRUST_PROXY:-docker}` →
// red “TRUST_PROXY trusts exactly Caddy …”; `ipam` removed from the network → red “… fixed
// subnet”;
// `sign_with_root` removed from the Caddyfile → red “Caddy: …”; port 3000 of the
// app published again → red “the app is only reachable via Caddy”.
test('TRUST_PROXY trusts exactly Caddy, the network has a fixed subnet', t => {
  const config = composeConfig(t);
  if (!config) return;
  const { app, caddy } = config.services;
  const address = caddy.networks['brickinventory-net']?.ipv4_address;
  assert.equal(address, '172.28.73.10', 'Caddy has no fixed address');
  assert.equal(app.environment.TRUST_PROXY, address, 'TRUST_PROXY does not name exactly Caddy by default');
  const { proxyTrust } = require('../helpers/sources').buildAndRequire()('src/infra/proxyTrust.js');
  assert.deepEqual(proxyTrust(address), ['172.28.73.10'], 'exactly Caddy is trusted, not a whole network');
  assert.deepEqual(
    config.networks['brickinventory-net'].ipam.config,
    [{ subnet: '172.28.73.0/24' }],
    'brickinventory-net has no fixed subnet',
  );
});

test('the app is only reachable via Caddy', t => {
  const services = composeConfig(t)?.services;
  if (!services) return;
  const published = Object.entries(services)
    .filter(([, s]) => (s.ports ?? []).length)
    .map(
      ([n, s]) =>
        `${n}:${s.ports
          .map((/** @type {{ published: unknown, target: unknown }} */ p) => `${p.published}->${p.target}`)
          .sort()
          .join(',')}`,
    );
  assert.deepEqual(published, ['caddy:443->443,80->80'], 'the app publishes a port bypassing the proxy');
  assert.equal(services.caddy.build?.dockerfile, 'Dockerfile.caddy', 'Caddy is not built from Dockerfile.caddy');
  const root = services.app.volumes.find((/** @type {{ source: string; }} */ v) => v.source === 'ca-root');
  assert.ok(root?.target === '/caddy-ca' && root.read_only, 'the root certificate is not mounted read-only');
});

// Counter-checks (measured 09.11.2026, each alone): for caddy `user:` deleted →
// red “Caddy runs as root”; `sysctls` deleted → red “… ports below 1024”;
// in caddy-permissions 1000:1000 instead of 10443:10443 → red “… other identifier”;
// `- ./caddy/config:/config` deleted from caddy-permissions → red “… not handed over”;
// the dependency on caddy-permissions deleted → red “Caddy does not wait …”.
// Counter-check (measured 15.12.2026): the find back to `chown -R 10443:10443 /data /config /ca-root` → red
// “caddy-permissions follows no symlink”.
test('Caddy runs without root, caddy-permissions hands it its folders', t => {
  const services = composeConfig(t)?.services;
  if (!services) return;
  const caddy = services.caddy;
  const rights = services['caddy-permissions'];
  const tokenId = String(caddy.user ?? '').match(/^(\d+):(\d+)$/);
  assert.ok(tokenId && tokenId[1] !== '0' && tokenId[2] !== '0', 'Caddy runs as root');
  assert.equal(
    String(caddy.sysctls?.['net.ipv4.ip_unprivileged_port_start']),
    '0',
    'without root and without NET_BIND_SERVICE Caddy needs the ports below 1024 unlocked',
  );
  assert.equal(
    caddy.depends_on?.['caddy-permissions']?.condition,
    'service_completed_successfully',
    'Caddy does not wait for caddy-permissions',
  );
  assert.equal(rights.network_mode, 'none', 'caddy-permissions needs no network');
  assert.equal(rights.read_only, true);
  const target = `${tokenId[1]}:${tokenId[2]}`;
  const script = rights.entrypoint.join(' ');
  // Root in a mount the operator does not watch: a planted symlink must not hand over its target.
  assert.deepEqual(
    [...script.matchAll(/chown (?!-h )\S+/g)].map(m => m[0]),
    [],
    'caddy-permissions follows no symlink (chown -h only)',
  );
  const chown = [
    ...[...script.matchAll(/chown -h (\d+:\d+) ([^;\n{]+)/g)].map(m => [m[1], m[2]]),
    ...[...script.matchAll(/find ([^;\n]+?) -xdev -exec chown -h (\d+:\d+) \{\}/g)].map(m => [m[2], m[1]]),
  ].map(([id, paths]) => ['', id, paths]);
  assert.ok(
    chown.length && chown.every(m => m[1] === target),
    `caddy-permissions hands over to a different ID than ${target}`,
  );
  const passed = chown.flatMap(m => m[2].trim().split(/\s+/));
  // Every folder Caddy mounts (not the read-only files under /etc/caddy) is mounted there and belongs to it.
  const dir = mounts(caddy).filter(e => !e.includes(':/etc/caddy/'));
  assert.ok(dir.length >= 4, `Caddy’s folder not found: ${dir}`);
  const missing = dir.filter(e => !mounts(rights).includes(e) || !passed.some(u => e.endsWith(':' + u)));
  assert.deepEqual(missing, [], 'caddy-permissions did not hand over these places');
});

// Counter-check (measured 12.12.2026): `-c log_parameter_max_length_on_error=0` deleted from the postgres
// command → red “postgres logs bound parameters: log_parameter_max_length_on_error”.
test('postgres never writes bound parameters (session ids, token digests) into its log', t => {
  const command = composeConfig(t)?.services.postgres.command;
  if (!command) return;
  for (const setting of ['log_parameter_max_length', 'log_parameter_max_length_on_error'])
    assert.ok(
      command.some(
        (/** @type {string} */ c, /** @type {number} */ i) => c === `${setting}=0` && command[i - 1] === '-c',
      ),
      `postgres logs bound parameters: ${setting} (${command.join(' ')})`,
    );
});

test('no service has a substitute database password', t => {
  const services = composeConfig(t)?.services;
  if (!services) return;
  const passwords = Object.entries(services).flatMap(([n, s]) =>
    Object.entries(s.environment ?? {})
      .filter(([k, v]) => /PASSWORD$/.test(k) && v)
      .map(([k]) => `${n}:${k}`),
  );
  assert.deepEqual(passwords, [], 'a service falls back to an example password');
});

// Counter-checks (measured 02.11.2026): for jobs the dependency back on
// postgres → red “jobs does not wait for db-roles”; in the service db-roles another
// digest → red “db-roles takes another Postgres image”. (03.11.2026) for jobs
// db_password added under secrets → red “jobs knows the password of the
// superuser”; for app PGPASSWORD_FILE to /run/secrets/db_password → red
// “app: PGPASSWORD_FILE not from db_app_password”. (11.11.2026) for jobs the
// dependency on migration deleted → red “jobs does not wait for migration”;
// migration additionally in brickinventory-net → red “migration only needs the
// internal network …”; keys gets db_migration_password → red “a
// runtime service knows the password of the migration role”. (15.11.2026) app again with
// db_system_password → red “app knows more than the web system role”; for db-roles
// DB_SYSTEM_WEB_PASSWORD_FILE deleted → red “db-roles creates the role system_web …”.
// (06.12.2026) for jobs the dependency on db-grants deleted → red “jobs does not wait for
// db-grants”; postgres again with the bind mount of app-role.sh → red “postgres mounts the
// role script from the compose folder”. (08.12.2026, each alone) jobs again as brickinventory_app
// with db_app_password, app additionally with db_jobs_password, for db-roles DB_JOBS_PASSWORD_FILE
// deleted → red each time in this test. (20.12.2026, not yet run) jobs back to brickinventory_system with
// db_system_password → red “jobs knows the superuser password” and “jobs without a system role”; for db-roles
// DB_SYSTEM_JOBS_PASSWORD_FILE deleted → red “db-roles creates the role system_jobs without a password”.
test('only postgres, db-roles and db-grants know the superuser, only migration the migration role, app the runtime role and jobs the jobs role', t => {
  const d = composeConfig(t)?.services;
  if (!d) return;
  /** @param {string} n */
  const env = n => d[n].environment ?? {};
  assert.deepEqual(
    ['postgres', 'db-roles', 'db-grants', 'app', 'jobs'].filter(n => secretNames(d[n]).includes('db_password')),
    ['postgres', 'db-roles', 'db-grants'],
  );
  assert.deepEqual(
    secretNames(d.app),
    ['data_key', 'db_app_password', 'db_system_web_password', 'session_secret'],
    'app knows more than the web system role',
  );
  assert.deepEqual(
    secretNames(d.jobs),
    ['data_key', 'db_jobs_password', 'db_system_jobs_password'],
    'jobs knows the superuser password',
  );
  for (const n of ['app', 'jobs']) {
    const runtime = n === 'app' ? 'app' : 'jobs';
    assert.equal(env(n).PGUSER, `brickinventory_${runtime}`, `${n} does not connect as the ${runtime} role`);
    assert.equal(
      env(n).PGPASSWORD_FILE,
      `/run/secrets/db_${runtime}_password`,
      `${n}: PGPASSWORD_FILE not from db_${runtime}_password`,
    );
    const role = n === 'app' ? 'system_web' : 'system_jobs';
    assert.equal(env(n).PGSYSTEM_USER, `brickinventory_${role}`, `${n} without a system role`);
    assert.equal(env(n).PGSYSTEM_PASSWORD_FILE, `/run/secrets/db_${role}_password`);
    for (const before of ['db-roles', 'migration', 'db-grants'])
      assert.equal(
        d[n].depends_on?.[before]?.condition,
        'service_completed_successfully',
        `${n} does not wait for ${before}`,
      );
  }
  for (const n of ['postgres', 'db-roles']) {
    for (const role of ['system', 'system_web', 'system_jobs', 'migration', 'jobs'])
      assert.equal(
        env(n)[`DB_${role.toUpperCase()}_PASSWORD_FILE`],
        `/run/secrets/db_${role}_password`,
        `${n} creates the role ${role} without a password`,
      );
  }
  assert.equal(
    env('db-roles').PGWEB_DB_PASSWORD_FILE,
    '/run/secrets/pgweb_db_password',
    'the reader role has no password',
  );
  for (const n of ['db-roles', 'db-grants'])
    assert.equal(d[n].image, d.postgres.image, `${n} uses a different Postgres image`);
  assert.deepEqual(d['db-grants'].environment, d['db-roles'].environment, 'db-grants sets other roles');
  assert.deepEqual(secretNames(d['db-grants']), secretNames(d['db-roles']));
  assert.equal(
    d['db-grants'].depends_on?.migration?.condition,
    'service_completed_successfully',
    'db-grants does not wait for migration',
  );
  assert.deepEqual(
    Object.keys(d)
      .filter(n => secretNames(d[n]).includes('db_migration_password'))
      .sort(),
    ['db-grants', 'db-roles', 'migration', 'postgres'],
    'a runtime service knows the password of the migration role',
  );
  const mig = d.migration;
  assert.deepEqual(secretNames(mig), ['db_migration_password']);
  assert.equal(mig.environment.PGUSER, 'brickinventory_migration');
  assert.equal(mig.environment.PGPASSWORD_FILE, '/run/secrets/db_migration_password');
  assert.deepEqual(mig.entrypoint, ['node', 'dist/startup/migrate.js']);
  assert.equal(mig.image, d.app.image, 'migration uses a different image than app');
  assert.deepEqual(Object.keys(mig.networks), ['db-net'], 'migration only needs the internal network of the database');
  // The script comes with the image (Dockerfile.postgres), not from the compose folder.
  for (const n of ['postgres', 'db-roles', 'db-grants'])
    assert.deepEqual(
      mounts(d[n]).filter(m => /app-role/.test(m)),
      [],
      `${n} mounts the role script from the compose folder`,
    );
  assert.equal(d.postgres.build?.dockerfile, 'Dockerfile.postgres', JSON.stringify(d.postgres.build ?? null));
  for (const n of ['db-roles', 'db-grants']) assert.deepEqual(d[n].entrypoint, ['sh', '/app-role.sh']);
});
