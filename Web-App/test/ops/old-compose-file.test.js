/**
 * An installation with its own compose file from before the English names (old service names,
 * ./geheimnisse mounted by path) keeps working after setup-secrets.sh of this version ran, as check-image.sh
 * calls it: every file that compose file mounts must still exist, and compose.yaml of this version must reach
 * the same folder.
 *
 * Counter-checks (each alone):
 *   A  in scripts/ops/secrets-location.sh the branch for ./geheimnisse replaced by
 *      `mv geheimnisse secrets` → red: “the own compose file …” (geheimnisse/db_password missing)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT } = require('../helpers/compose');

const SECRETS = ['db_app_password', 'db_password', 'session_secret'];
const OLD_COMPOSE = `
services:
  db:
    image: brickinventory-postgres:probe
    container_name: brickinventory-db
    secrets: [db_password]
  db-rolle:
    image: brickinventory-postgres:probe
    container_name: brickinventory-db-rolle
    secrets: [db_password, db_app_password]
  schluessel:
    image: brickinventory:probe
    container_name: brickinventory-schluessel
    volumes: [./schluessel:/app/schluessel]
  app:
    image: brickinventory:probe
    container_name: app-brickinventory
    secrets: [session_secret, db_app_password]
secrets:
${SECRETS.map(n => `  ${n}:\n    file: ./geheimnisse/${n}`).join('\n')}
`;

function sh(/** @type {string} */ cwd, /** @type {string[]} */ args, env = {}) {
  return spawnSync('sh', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
}

/** `docker compose config` as JSON, or null when the test was skipped. */
function config(/** @type {any} */ t, /** @type {string} */ cwd, /** @type {string[]} */ files) {
  const r = spawnSync(
    'docker',
    ['compose', '-p', 'brickinventory', ...files.flatMap(f => ['-f', f]), 'config', '--format', 'json'],
    {
      cwd,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    },
  );
  if (r.error) {
    if (process.env.CI || process.env.REQUIRE_DOCKER === '1') throw r.error;
    t.skip('no docker compose');
    return null;
  }
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('the own compose file from before the English names still finds every file it mounts', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'old-compose-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'geheimnisse'), { mode: 0o700 });
  for (const n of SECRETS) fs.writeFileSync(path.join(dir, 'geheimnisse', n), `old-${n}`, { mode: 0o444 });
  fs.mkdirSync(path.join(dir, 'pgdata18'));
  fs.writeFileSync(
    path.join(dir, '.env'),
    'BRICK_HOST=nas.lan\nBRICK_IMAGE=brickinventory:probe\n' + 'POSTGRES_IMAGE=brickinventory-postgres:probe\n',
  );
  fs.writeFileSync(path.join(dir, 'old.yaml'), OLD_COMPOSE);
  const secrets = sh(dir, [path.join(ROOT, 'scripts', 'ops', 'setup-secrets.sh')]);
  assert.equal(secrets.status, 0, secrets.stderr);
  const own = config(t, dir, ['old.yaml']);
  if (!own) return;
  for (const [n, s] of Object.entries(own.secrets)) {
    assert.ok(fs.existsSync(s.file), `${n}: ${s.file} missing`);
    assert.equal(fs.readFileSync(s.file, 'utf8'), `old-${n}`, `${n} changed`);
  }
  fs.copyFileSync(path.join(ROOT, 'compose.yaml'), path.join(dir, 'compose.yaml'));
  const ours = config(t, dir, ['compose.yaml']);
  if (!ours) return;
  assert.equal(ours.secrets.db_password.file, path.join(fs.realpathSync(dir), 'geheimnisse', 'db_password'));
});
