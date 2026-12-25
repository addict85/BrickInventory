/**
 * Every setting goes through .env: compose.yaml takes the folders and the server settings
 * from there and stays as released. `docker compose config` shows what Docker would start.
 *
 * Counter-checks (measured 10.12.2026, each alone):
 *   A  in compose.yaml `${APP_DATA_DIR:-./data}` at jobs back to `./data` → red:
 *      “the folders come from .env” (jobs still on ./data)
 *   B  `file: ${SECRETS_DIR:-./secrets}/db_jobs_password` back to ./secrets → red:
 *      “the folders come from .env”
 *   C  `<<: *settings` at jobs deleted → red: “server settings reach app and jobs”
 *   D  `scale: ${CADDY_ENABLED:-1}` at caddy deleted → red: “an own proxy instead of Caddy …”
 *   E  the `name:` with BRICK_NETWORK_NAME deleted → red: “an own proxy instead of Caddy …”
 *   F  `${SECRETS_DIR:-${GEHEIMNIS_ORDNER:-./secrets}}` at db_password back to `${SECRETS_DIR:-./secrets}`
 *      → red: “the names from before the English rename still count” (db_password in ./secrets);
 *      the same with `${PG_DATA_DIR:-./pgdata18}` at postgres → red in the same test
 *   G  `name:` deleted at the volume ca-root → red: “the CA volume stays the Docker volume …”
 *      (pi_ca-root instead of pi_ca-wurzel)
 *   H  the default of BRICK_NETWORK_NAME emptied (measured 25.12.2026) → red: “with Caddy by default, in
 *      a network of this project” (no name at all, Docker: “invalid name: name is empty”)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { ROOT, composeConfigWith, composeConfig, mounts } = require('../helpers/compose');

test('the folders come from .env', t => {
  const c = composeConfigWith(t, {
    APP_DATA_DIR: '/srv/brick/data',
    PG_DATA_DIR: '/srv/brick/db',
    SECRETS_DIR: '/srv/brick/secrets',
    DATA_KEY_DIR: '/srv/brick/keys',
    CADDY_DIR: '/srv/brick/caddy',
  });
  if (!c) return;
  for (const s of ['app', 'jobs', 'migration', 'data-permissions'])
    assert.ok(
      mounts(c.services[s]).some(m => m.endsWith('srv/brick/data:/app/data')),
      `${s}: ${mounts(c.services[s])}`,
    );
  assert.ok(mounts(c.services.keys).some(m => m.endsWith('srv/brick/data:/app/data')));
  assert.ok(mounts(c.services.postgres).some(m => m.endsWith('srv/brick/db:/var/lib/postgresql')));
  for (const m of ['data:/data', 'config:/config', 'ca:/ca-own'])
    assert.ok(
      mounts(c.services.caddy).some(x => x.endsWith(`srv/brick/caddy/${m}`)),
      m,
    );
  for (const [name, secret] of Object.entries(c.secrets)) assert.equal(secret.file, `/srv/brick/secrets/${name}`, name);
});

test('without them the default folders apply', t => {
  const c = composeConfig(t);
  if (!c) return;
  assert.ok(mounts(c.services.app).includes('data:/app/data'), mounts(c.services.app).join());
  assert.ok(mounts(c.services.postgres).includes('pgdata18:/var/lib/postgresql'));
  assert.match(c.secrets.db_jobs_password.file, /(?:^|\/)secrets\/db_jobs_password$/);
});

test('server settings reach app and jobs, empty means the default', t => {
  const c = composeConfigWith(t, { IMG_USER_AGENT: 'Probe/1.0', TZ: 'Europe/Zurich', SESSION_IDLE_MINUTES: '60' });
  if (!c) return;
  for (const s of ['app', 'jobs']) {
    assert.equal(c.services[s].environment.IMG_USER_AGENT, 'Probe/1.0', s);
    assert.equal(c.services[s].environment.TZ, 'Europe/Zurich', s);
    assert.equal(c.services[s].environment.PG_POOL_MAX, '', s);
  }
  assert.equal(c.services.migration.environment.TZ, 'Europe/Zurich');
  assert.equal(c.services.app.environment.SESSION_IDLE_MINUTES, '60');
});

test('an own proxy instead of Caddy: no Caddy, a joinable network, its address trusted', t => {
  const c = composeConfigWith(t, {
    CADDY_ENABLED: '0',
    BRICK_NETWORK_NAME: 'brickinventory-net',
    BRICK_SUBNET: '172.30.5.0/24',
    PROXY_IP: '172.30.5.20',
    UPSTREAM_PROXY: '',
  });
  if (!c) return;
  assert.deepEqual([c.services.caddy.scale, c.services['caddy-permissions'].scale], [0, 0]);
  assert.equal(c.networks['brickinventory-net'].name, 'brickinventory-net');
  assert.equal(c.networks['brickinventory-net'].ipam.config[0].subnet, '172.30.5.0/24');
  assert.equal(c.services.app.environment.TRUST_PROXY, '172.30.5.20');
});

test('with Caddy by default, in a network of this project', t => {
  const c = composeConfig(t);
  if (!c) return;
  assert.deepEqual([c.services.caddy.scale ?? 1, c.services['caddy-permissions'].scale ?? 1], [1, 1]);
  assert.equal(c.networks['brickinventory-net'].name, `${c.name}_brickinventory-net`);
  assert.equal(c.services.caddy.networks['brickinventory-net'].ipv4_address, '172.28.73.10');
  assert.equal(c.services.app.environment.TRUST_PROXY, '172.28.73.10');
});

test('the names from before the English rename still count', t => {
  const c = composeConfigWith(t, { GEHEIMNIS_ORDNER: '/srv/alt/geheimnisse', PGDATEN_ORDNER: '/srv/alt/pgdaten' });
  if (!c) return;
  for (const [name, secret] of Object.entries(c.secrets))
    assert.equal(secret.file, `/srv/alt/geheimnisse/${name}`, name);
  assert.ok(mounts(c.services.postgres).some(m => m.endsWith('srv/alt/pgdaten:/var/lib/postgresql')));
  const both = composeConfigWith(t, { SECRETS_DIR: '/srv/neu', GEHEIMNIS_ORDNER: '/srv/alt/geheimnisse' });
  if (!both) return;
  assert.equal(both.secrets.db_password.file, '/srv/neu/db_password', 'the new name wins');
});

test('the CA volume stays the Docker volume that installations already have', t => {
  /** @type {Record<string, string | undefined>} */
  const names = {};
  for (const project of ['brickinventory', 'pi']) {
    const r = spawnSync(
      'docker',
      ['compose', '-p', project, '-f', path.join(ROOT, 'compose.yaml'), 'config', '--format', 'json'],
      {
        encoding: 'utf8',
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          BRICK_HOST: 'nas.lan',
          UPSTREAM_PROXY: 'none',
          BRICK_IMAGE: 'brickinventory:probe',
          CADDY_IMAGE: 'brickinventory-caddy:probe',
          POSTGRES_IMAGE: 'brickinventory-postgres:probe',
        },
      },
    );
    if (r.error) {
      if (process.env.CI || process.env.REQUIRE_DOCKER === '1') throw r.error;
      t.skip('no docker compose');
      return;
    }
    assert.equal(r.status, 0, r.stderr);
    const volumes = JSON.parse(r.stdout).volumes;
    names[project] = volumes['ca-root']?.name;
  }
  assert.deepEqual(names, { brickinventory: 'brickinventory_ca-wurzel', pi: 'pi_ca-wurzel' });
});
