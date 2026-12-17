/**
 * An installation with its own compose file from before the English names (old service names,
 * ./geheimnisse and ./caddy/ca/zwischen.* mounted by path, the volume ca-wurzel) keeps working
 * after the host scripts of this version ran: setup-secrets.sh (as check-image.sh calls it) and
 * setup-ca.sh with RENEW=1. Every file that compose file mounts must still exist, and compose.yaml
 * of this version must reach the same folder and the same Docker volume.
 *
 * Counter-checks (each alone):
 *   A  in scripts/ops/secrets-location.sh the branch for ./geheimnisse replaced by
 *      `mv geheimnisse secrets` → red: “the own compose file …” (geheimnisse/db_password missing)
 *   B  in scripts/ops/setup-ca.sh the hard links to zwischen.* deleted → red: “the own compose file …”
 *      (the renewal leaves the old intermediate files behind, not the new key under the old name)
 *   C  `name:` deleted at the volume ca-root in compose.yaml → red: “compose.yaml of this version …”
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
    volumes: [ca-wurzel:/caddy-ca:ro]
  caddy:
    image: brickinventory-caddy:probe
    volumes:
      - ./caddy/ca/zwischen.key:/ca-eigen/zwischen.key:ro
      - ./caddy/ca/zwischen-kette.crt:/ca-eigen/zwischen-kette.crt:ro
      - ca-wurzel:/ca-wurzel
volumes:
  ca-wurzel:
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
    'BRICK_HOST=nas.lan\nUPSTREAM_PROXY=none\nBRICK_IMAGE=brickinventory:probe\n' +
      'CADDY_IMAGE=brickinventory-caddy:probe\nPOSTGRES_IMAGE=brickinventory-postgres:probe\n',
  );
  fs.writeFileSync(path.join(dir, 'old.yaml'), OLD_COMPOSE);
  // A CA set up by the old setup-ca.sh: only zwischen.*.
  const ca = path.join(dir, 'caddy', 'ca');
  const first = sh(dir, [path.join(ROOT, 'scripts', 'ops', 'setup-ca.sh'), 'nas.lan'], { CA_DIR: ca });
  assert.equal(first.status, 0, first.stderr);
  for (const f of ['intermediate.key', 'intermediate.crt', 'intermediate-chain.crt']) {
    const old = f.replace('intermediate-chain', 'zwischen-kette').replace('intermediate', 'zwischen');
    fs.rmSync(path.join(ca, old));
    fs.renameSync(path.join(ca, f), path.join(ca, old));
  }

  const secrets = sh(dir, [path.join(ROOT, 'scripts', 'ops', 'setup-secrets.sh')]);
  assert.equal(secrets.status, 0, secrets.stderr);
  const renew = sh(dir, [path.join(ROOT, 'scripts', 'ops', 'setup-ca.sh'), 'nas.lan'], { CA_DIR: ca, RENEW: '1' });
  assert.equal(renew.status, 0, renew.stderr);

  const own = config(t, dir, ['old.yaml']);
  if (!own) return;
  for (const [n, s] of Object.entries(own.secrets)) {
    assert.ok(fs.existsSync(s.file), `${n}: ${s.file} missing`);
    assert.equal(fs.readFileSync(s.file, 'utf8'), `old-${n}`, `${n} changed`);
  }
  const key = own.services.caddy.volumes.find((/** @type {any} */ v) => v.target === '/ca-eigen/zwischen.key');
  assert.equal(fs.statSync(key.source).ino, fs.statSync(path.join(ca, 'intermediate.key')).ino, 'the renewed key');
  assert.equal(own.volumes['ca-wurzel'].name, 'brickinventory_ca-wurzel');

  fs.copyFileSync(path.join(ROOT, 'compose.yaml'), path.join(dir, 'compose.yaml'));
  const ours = config(t, dir, ['compose.yaml']);
  if (!ours) return;
  assert.equal(ours.secrets.db_password.file, path.join(fs.realpathSync(dir), 'geheimnisse', 'db_password'));
  assert.equal(ours.volumes['ca-root'].name, 'brickinventory_ca-wurzel', 'compose.yaml of this version …');
});
