/**
 * Operation according to `docker compose config` (resolved, not via regex): every
 * service has bounded logs, every tmpfs is without exec and bounded,
 * the database only hangs in internal networks and only writes to data and
 * socket, pgweb no longer exists, the database is the official image of our major version and everything
 * of ours is the one signed image. Skipped without Docker CLI, not in CI.
 *
 * Counter-checks (measured 05.11.2026, each alone):
 *   A  for jobs `logging: *logging` deleted → red: “every service has limited logs” (jobs: json-file without limit)
 *   B  for jobs again `- /tmp` without options → red: “every tmpfs …”
 *   C  postgres again additionally in brickinventory-net → red: “the database hangs only in internal networks and only writes to data and socket”
 *   D  for db-net `internal: true` deleted → red: the same check
 *   E  postgres without `read_only: true` → red: “… only writes to data and socket”
 *   F  postgres as `postgres:latest` → red: “the database is the official image of major version 18 …”
 *   G  (25.12.2026) app back to `container_name: brickinventory-app` → red: “containers are named service first”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');

function config() {
  const r = spawnSync(
    'docker',
    ['compose', '-f', path.join(ROOT, 'compose.yaml'), '--profile', 'tools', 'config', '--format', 'json'],
    {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        BRICK_HOST: 'nas.example.lan',
        BRICK_IMAGE: `addict85/brickinventory@sha256:${'0'.repeat(64)}`,
      },
    },
  );
  if (r.error || r.status !== 0) return { error: r.error?.message || r.stderr };
  return { j: JSON.parse(r.stdout) };
}

/** @param {import('node:test').TestContext} t */
function withConfig(t) {
  const { j, error } = config();
  if (!j) {
    if (process.env.CI) assert.fail(`docker compose config in the CI run: ${error}`);
    t.skip(`no docker compose: ${error}`);
  }
  return j;
}

test('every service has limited logs', t => {
  const j = withConfig(t);
  if (!j) return;
  const services = Object.entries(j.services);
  assert.ok(services.length >= 6, Object.keys(j.services).join(', '));
  const without = services
    .filter(
      ([, d]) =>
        !(
          d.logging &&
          d.logging.driver === 'local' &&
          /^\d+m$/.test(d.logging.options?.['max-size'] ?? '') &&
          Number(d.logging.options?.['max-file']) >= 1
        ),
    )
    .map(([n, d]) => `${n}: ${JSON.stringify(d.logging ?? null)}`);
  assert.deepEqual(without, []);
});

test('every tmpfs is without exec, without setuid and limited in size', t => {
  const j = withConfig(t);
  if (!j) return;
  const wrong = [];
  for (const [n, d] of Object.entries(j.services))
    for (const entryRow of d.tmpfs ?? []) {
      const options = entryRow.split(':')[1]?.split(',') ?? [];
      const needed = [entryRow.startsWith('/var/run/postgresql') ? 'nosuid' : 'noexec', 'nosuid', 'nodev'];
      if (
        !needed.every(o => options.includes(o)) ||
        !options.some((/** @type {string} */ o) => /^size=\d+[km]$/.test(o))
      )
        wrong.push(`${n}: ${entryRow}`);
    }
  assert.deepEqual(wrong, []);
  assert.ok(
    Object.values(j.services).filter(d => d.tmpfs?.length).length >= 4,
    'the list of tmpfs is empty — does the check still match?',
  );
});

test('the database hangs only in internal networks and only writes to data and socket', t => {
  const j = withConfig(t);
  if (!j) return;
  const pg = j.services.postgres;
  const networkList = Object.keys(pg.networks ?? {});
  assert.ok(networkList.length >= 1, 'postgres is in no network');
  for (const n of networkList)
    assert.equal(j.networks[n]?.internal, true, `postgres is in network ${n} with a way out`);
  for (const d of ['app', 'jobs', 'db-roles', 'db-grants'])
    assert.ok(
      networkList.some(n => Object.keys(j.services[d].networks ?? {}).includes(n)),
      `${d} does not reach postgres`,
    );
  assert.equal(pg.read_only, true, 'postgres: read_only is missing');
  assert.ok(
    (pg.tmpfs ?? []).some((/** @type {string} */ e) => e.startsWith('/var/run/postgresql:')),
    'postgres: socket folder not a tmpfs',
  );
});

test('pgweb no longer exists, not even in the tools profile', t => {
  const j = withConfig(t);
  if (!j) return;
  assert.equal(j.services.pgweb, undefined);
  assert.ok(!Object.keys(j.networks ?? {}).some(n => /pgweb/.test(n)), Object.keys(j.networks ?? {}).join(', '));
});

test('the database is the official image of major version 18, everything else the one signed image', t => {
  const j = withConfig(t);
  if (!j) return;
  const { postgres, ...ours } = j.services;
  assert.equal(postgres.image, 'postgres:18-alpine');
  for (const [n, d] of Object.entries(ours))
    assert.equal(d.image, `addict85/brickinventory@sha256:${'0'.repeat(64)}`, `${n}: another image`);
});

test('containers are named service first', t => {
  const j = withConfig(t);
  if (!j) return;
  const names = Object.values(j.services).flatMap(d => d.container_name ?? []);
  assert.ok(names.length >= 6, names.join(', '));
  assert.deepEqual(
    names.filter((/** @type {string} */ n) => !/^[a-z-]+-brickinventory$/.test(n)),
    [],
  );
  assert.equal(j.services.app.container_name, 'app-brickinventory');
});
