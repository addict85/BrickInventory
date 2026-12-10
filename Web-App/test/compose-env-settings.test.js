/**
 * Every setting goes through .env: compose.yaml takes the folders and the server settings
 * from there and stays as released. `docker compose config` shows what Docker would start.
 *
 * Counter-checks (measured 10.12.2026, each alone):
 *   A  in compose.yaml `${APP_DATA_DIR:-./data}` at jobs back to `./data` → red:
 *      “the folders come from .env” (jobs still on ./data)
 *   B  `file: ${SECRETS_DIR:-./geheimnisse}/db_jobs_password` back to ./geheimnisse → red:
 *      “the folders come from .env”
 *   C  `<<: *settings` at jobs deleted → red: “server settings reach app and jobs”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { composeConfigWith, composeConfig, mounts } = require('./helpers/compose');

test('the folders come from .env', t => {
  const c = composeConfigWith(t, {
    APP_DATA_DIR: '/srv/brick/data',
    PG_DATA_DIR: '/srv/brick/db',
    SECRETS_DIR: '/srv/brick/secrets',
    DATA_KEY_DIR: '/srv/brick/keys',
    CADDY_DIR: '/srv/brick/caddy',
  });
  if (!c) return;
  for (const s of ['app', 'jobs', 'migration', 'daten-rechte'])
    assert.ok(
      mounts(c.services[s]).some(m => m.endsWith('srv/brick/data:/app/data')),
      `${s}: ${mounts(c.services[s])}`,
    );
  assert.ok(mounts(c.services.schluessel).some(m => m.endsWith('srv/brick/data:/app/data')));
  assert.ok(mounts(c.services.postgres).some(m => m.endsWith('srv/brick/db:/var/lib/postgresql')));
  for (const m of ['data:/data', 'config:/config', 'ca:/ca-eigen'])
    assert.ok(
      mounts(c.services.caddy).some(x => x.endsWith(`srv/brick/caddy/${m}`)),
      m,
    );
  for (const [name, secret] of Object.entries(c.secrets)) assert.equal(secret.file, `/srv/brick/secrets/${name}`, name);
});

test('without them the folders stay where they were', t => {
  const c = composeConfig(t);
  if (!c) return;
  assert.ok(mounts(c.services.app).includes('data:/app/data'), mounts(c.services.app).join());
  assert.ok(mounts(c.services.postgres).includes('pgdata18:/var/lib/postgresql'));
  assert.match(c.secrets.db_jobs_password.file, /geheimnisse\/db_jobs_password$/);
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
