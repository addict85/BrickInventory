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
 *   E  the `name:` with BRICK_NETWORK_NAME deleted → red: “the own proxy joins …”
 *   F  `${SECRETS_DIR:-${GEHEIMNIS_ORDNER:-./secrets}}` at db_password back to `${SECRETS_DIR:-./secrets}`
 *      → red: “the names from before the English rename still count” (db_password in ./secrets);
 *      the same with `${PG_DATA_DIR:-./pgdata18}` at postgres → red in the same test
 *   H  the default of BRICK_NETWORK_NAME emptied (measured 25.12.2026) → red: “by default a network of
 *      this project” (no name at all, Docker: “invalid name: name is empty”)
 *   I  (02.01.2027) `${JOB_PARALLEL:-${AUFTRAG_PARALLEL:-}}` back to `${JOB_PARALLEL:-}` → red: “a renamed server
 *      setting in .env …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { composeConfigWith, composeConfig, mounts } = require('../helpers/compose');

test('the folders come from .env', t => {
  const c = composeConfigWith(t, {
    APP_DATA_DIR: '/srv/brick/data',
    PG_DATA_DIR: '/srv/brick/db',
    SECRETS_DIR: '/srv/brick/secrets',
    DATA_KEY_DIR: '/srv/brick/keys',
  });
  if (!c) return;
  for (const s of ['app', 'jobs', 'migration', 'data-permissions'])
    assert.ok(
      mounts(c.services[s]).some(m => m.endsWith('srv/brick/data:/app/data')),
      `${s}: ${mounts(c.services[s])}`,
    );
  assert.ok(mounts(c.services.keys).some(m => m.endsWith('srv/brick/data:/app/data')));
  assert.ok(mounts(c.services.postgres).some(m => m.endsWith('srv/brick/db:/var/lib/postgresql')));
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

test('the own proxy joins the network by name, with its address trusted', t => {
  const c = composeConfigWith(t, {
    BRICK_NETWORK_NAME: 'brickinventory-net',
    BRICK_SUBNET: '172.30.5.0/24',
    PROXY_IP: '172.30.5.20',
    TLS_PROOF_ADDRESS: '172.30.5.20:443',
  });
  if (!c) return;
  assert.equal(c.networks['brickinventory-net'].name, 'brickinventory-net');
  assert.equal(c.networks['brickinventory-net'].ipam.config[0].subnet, '172.30.5.0/24');
  assert.equal(c.services.app.environment.TRUST_PROXY, '172.30.5.20');
  assert.equal(c.services.app.environment.TLS_PROOF_ADDRESS, '172.30.5.20:443');
});

test('by default a network of this project', t => {
  const c = composeConfig(t);
  if (!c) return;
  assert.equal(c.networks['brickinventory-net'].name, `${c.name}_brickinventory-net`);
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

test('a renamed server setting in .env still reaches its container under the new name', t => {
  const c = composeConfigWith(t, {
    AUFTRAG_PARALLEL: '3',
    UPLOAD_GESAMT_MB: '500',
    ERFASSUNG_ZEITZONE: 'Europe/Paris',
  });
  if (!c) return;
  assert.equal(c.services.jobs.environment.JOB_PARALLEL, '3');
  assert.equal(c.services.app.environment.UPLOAD_TOTAL_MB, '500');
  for (const s of ['app', 'jobs', 'migration'])
    assert.equal(c.services[s].environment.ACQUISITION_TIME_ZONE, 'Europe/Paris', s);
  const both = composeConfigWith(t, { AUFTRAG_PARALLEL: '3', JOB_PARALLEL: '5' });
  if (!both) return;
  assert.equal(both.services.jobs.environment.JOB_PARALLEL, '5', 'the new name wins');
});
