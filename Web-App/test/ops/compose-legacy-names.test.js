/**
 * The one-shot services have English names (keys, data-permissions, caddy-permissions, db-roles). An
 * own override file from before the rename that still names schluessel, daten-rechte, caddy-rechte or
 * db-rolle must keep loading, and those names must never start a container.
 *
 * Counter-checks (measured 12.12.2026, each alone):
 *   A  the block of old names removed from compose.yaml → red: “an override naming the old services
 *      still loads” (Compose: service "schluessel" has neither an image nor a build context)
 *   B  `profiles: [legacy-names]` removed from the old names → red: “the old names start nothing”
 *   C  the volume key ca-wurzel removed from compose.yaml → red: “an override mounting the old
 *      volume key …” (service "app" refers to undefined volume ca-wurzel); `name:` of ca-root
 *      removed → red in the same test (brickinventory_ca-root next to brickinventory_ca-wurzel)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, composeConfig } = require('../helpers/compose');

const OLD = ['schluessel', 'daten-rechte', 'caddy-rechte', 'db-rolle'];

/** `docker compose config` of compose.yaml plus an override, with the minimal .env of helpers/compose. */
function withOverride(/** @type {any} */ t, /** @type {string} */ text, args = ['config', '--services']) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compose-legacy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'override.yaml'), text);
  const r = spawnSync(
    'docker',
    [
      'compose',
      '-p',
      'brickinventory',
      '-f',
      path.join(ROOT, 'compose.yaml'),
      '-f',
      path.join(dir, 'override.yaml'),
      ...args,
    ],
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
    return null;
  }
  return r;
}

test('an override naming the old services still loads', t => {
  const override = `services:\n${OLD.map(n => `  ${n}:\n    environment:\n      DATA_KEY_FILE: /run/secrets/data_key\n`).join('')}`;
  const r = withOverride(t, override);
  if (!r) return;
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.split('\n').includes('keys'), r.stdout);
});

test('the old names start nothing', t => {
  const services = composeConfig(t)?.services;
  if (!services) return;
  assert.deepEqual(
    OLD.filter(n => n in services),
    [],
    'an old name is a service of the default profile',
  );
  for (const n of ['keys', 'data-permissions', 'caddy-permissions', 'db-roles']) assert.ok(services[n], `${n} missing`);
});

test('an override mounting the old volume key ca-wurzel loads and reaches the same volume', t => {
  const override = 'services:\n  app:\n    volumes:\n      - ca-wurzel:/legacy-ca:ro\n';
  const r = withOverride(t, override, ['config', '--format', 'json']);
  if (!r) return;
  assert.equal(r.status, 0, r.stderr);
  const config = JSON.parse(r.stdout);
  assert.deepEqual(
    [config.volumes['ca-root']?.name, config.volumes['ca-wurzel']?.name],
    ['brickinventory_ca-wurzel', 'brickinventory_ca-wurzel'],
  );
});
