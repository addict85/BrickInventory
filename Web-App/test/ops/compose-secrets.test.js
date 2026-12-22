/**
 * No service gets a password or secret as an environment variable: those are
 * shown by `docker inspect` to everyone with access to Docker. compose.yaml is read
 * by `docker compose config` itself (interpolation, profiles, short notations),
 * not via regex. Skipped without Docker CLI, not in CI.
 *
 * Counter-checks (measured 03.11.2026, each alone):
 *   A  for app again `SESSION_SECRET: ${SESSION_SECRET:-x}` → red: “the data key as a Docker secret: keys, app and jobs see the mounted file”
 *   B  for jobs `secrets: [db_app_password]` deleted → red: “jobs:
 *      PGPASSWORD_FILE points to a secret that is not mounted”
 *   C  (30.11.2026) in compose.data-key-secret.yaml `data_key` dropped from the secrets of jobs
 *      → red: “the data key as a Docker secret …” (jobs: DATA_KEY_FILE not mounted)
 *   D  (06.12.2026) the service keys dropped from compose.data-key-secret.yaml → red:
 *      “the data key as a Docker secret …” (keys: DATA_KEY_FILE undefined); without it the
 *      key service would stop for a missing ./keys/data-key while ./data holds data
 * Counter-checks (planned, verify in test phase; the secret is the default of compose.yaml now):
 *   E  in compose.yaml app back to DATA_KEY_FILE: /app/keys/data-key → red: “the data key as a Docker
 *      secret …” (app: DATA_KEY_FILE, without the override file)
 *   F  the secret's file without ${DATA_KEY_SECRET_FILE:-…} → red: the same test (an existing ./keys/data-key
 *      named in .env is not the source)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');

/** @param {string[]} [extra] @param {Record<string, string>} [more] variables as from .env */
function config(extra = [], more = {}) {
  const files = ['compose.yaml', ...extra].flatMap(f => ['-f', path.join(ROOT, f)]);
  const r = spawnSync('docker', ['compose', ...files, '--profile', 'tools', 'config', '--format', 'json'], {
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      BRICK_HOST: 'nas.example.lan',
      UPSTREAM_PROXY: 'none',
      BRICK_IMAGE: `addict85/brickinventory@sha256:${'0'.repeat(64)}`,
      CADDY_IMAGE: 'brickinventory-caddy:probe',
      POSTGRES_IMAGE: 'brickinventory-postgres:probe',
      ...more,
    },
  });
  if (r.error || r.status !== 0) return { error: r.error?.message || r.stderr };
  return { j: JSON.parse(r.stdout) };
}

test('secrets only as files under /run/secrets', t => {
  const { j, error } = config();
  if (!j) {
    if (process.env.CI) assert.fail(`docker compose config in the CI run: ${error}`);
    t.skip(`no docker compose: ${error}`);
    return;
  }
  const services = Object.keys(j.services).sort();
  assert.deepEqual(services, [
    'app',
    'caddy',
    'caddy-permissions',
    'data-permissions',
    'db-grants',
    'db-roles',
    'jobs',
    'keys',
    'migration',
    'postgres',
  ]);
  let files = 0;
  for (const [name, d] of Object.entries(j.services)) {
    const env = d.environment || {};
    const suspicious = Object.keys(env).filter(k => /(PASSWORD|SECRET|_PASS|DATABASE_URL|DATA_KEY)$/.test(k));
    assert.deepEqual(suspicious, [], `${name}: secret as an environment variable (${suspicious})`);
    const mounted = (d.secrets || []).map(
      (/** @type {{ source: unknown, target: unknown }} */ s) => s.target || `/run/secrets/${s.source}`,
    );
    for (const [k, v] of Object.entries(env).filter(
      ([k]) => k.endsWith('_FILE') && !['DATA_KEY_FILE', 'DATA_KEY_ALT_FILE'].includes(k),
    )) {
      files++;
      assert.ok(mounted.includes(v), `${name}: ${k} points to a secret that is not mounted (${v})`);
    }
  }
  assert.ok(files >= 8, `only ${files} *_FILE entries — does the test still read the right file?`);
  for (const s of Object.values(j.secrets)) assert.match(s.file, /[\\/]secrets[\\/][a-z_]+$/);
});

test('the data key as a Docker secret: keys, app and jobs see the mounted file, with and without the old override', t => {
  for (const extra of [[], ['compose.data-key-secret.yaml']]) {
    const { j, error } = config(extra);
    if (!j) {
      if (process.env.CI) assert.fail(`docker compose config in the CI run: ${error}`);
      t.skip(`no docker compose: ${error}`);
      return;
    }
    for (const name of ['keys', 'app', 'jobs']) {
      const d = j.services[name];
      const mounted = (d.secrets || []).map(
        (/** @type {{ source: unknown, target: unknown }} */ s) => s.target || `/run/secrets/${s.source}`,
      );
      assert.equal(d.environment.DATA_KEY_FILE, '/run/secrets/data_key', `${name}: DATA_KEY_FILE (${extra})`);
      assert.ok(mounted.includes('/run/secrets/data_key'), `${name}: DATA_KEY_FILE not mounted (${extra})`);
      if (name !== 'keys') assert.ok(mounted.length >= 3, `${name}: the other secrets stay (${mounted})`);
    }
    assert.match(j.secrets.data_key.file, /[\\/]secrets[\\/]data_key$/);
  }
  const kept = config([], { DATA_KEY_SECRET_FILE: './keys/data-key' });
  if (kept.j) assert.match(kept.j.secrets.data_key.file, /[\\/]keys[\\/]data-key$/, 'an existing key stays the source');
});
