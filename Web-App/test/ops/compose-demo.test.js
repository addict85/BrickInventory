/**
 * compose.demo.yaml according to `docker compose config`: the demo starts without .env, secrets or a
 * signed digest, listens on 127.0.0.1 only, runs in development mode (so the start bans for cookies
 * without Secure never apply), and its database has no way out and no volume. Skipped without
 * Docker CLI, not in CI.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  NODE_ENV: development removed from the service demo → red “the demo runs in development mode”
 * Counter-checks (planned, verify in test phase):
 *   A  the port as "3000:3000" (all interfaces) → red “the demo listens on this computer only”
 *   C  a `secrets:` entry or an env_file added → red “the demo needs no .env and no secret”
 *   D  `internal: true` removed from db-net, or a volume on demo-db → red “the demo database …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');

/** @param {import('node:test').TestContext} t @returns {any} */
function demo(t) {
  // Only PATH and HOME: a .env or variable of the developer must not be what makes it start.
  const r = spawnSync('docker', ['compose', '-f', path.join(ROOT, 'compose.demo.yaml'), 'config', '--format', 'json'], {
    encoding: 'utf8',
    cwd: path.join(ROOT, 'test'),
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  if (r.error || r.status !== 0) {
    if (process.env.CI && !r.error) assert.fail(`docker compose config: ${r.stderr}`);
    t.skip(`no docker compose: ${r.error?.message || r.stderr}`);
    return null;
  }
  return JSON.parse(r.stdout);
}

test('the demo needs no .env and no secret', t => {
  const j = demo(t);
  if (!j) return;
  assert.deepEqual(Object.keys(j.services).sort(), ['demo', 'demo-db']);
  assert.equal(j.secrets, undefined);
  for (const [name, s] of Object.entries(j.services)) {
    assert.equal(s.secrets, undefined, name);
    assert.equal(s.env_file, undefined, name);
  }
  assert.equal(j.services.demo.build.dockerfile, 'Dockerfile.demo');
});

test('the demo listens on this computer only', t => {
  const j = demo(t);
  if (!j) return;
  const ports = j.services.demo.ports ?? [];
  assert.deepEqual(
    ports.map((/** @type {any} */ p) => [p.host_ip, p.published, p.target]),
    [['127.0.0.1', '3000', 3000]],
  );
  assert.equal(j.services['demo-db'].ports, undefined);
});

test('the demo runs in development mode', t => {
  const j = demo(t);
  if (!j) return;
  assert.equal(j.services.demo.environment.NODE_ENV, 'development');
  assert.equal(j.services.demo.environment.COOKIE_SECURE, undefined, 'the development mode decides, not a switch');
});

test('the demo database has no way out and no volume', t => {
  const j = demo(t);
  if (!j) return;
  assert.deepEqual(Object.keys(j.services['demo-db'].networks), ['db-net']);
  assert.equal(j.networks['db-net'].internal, true);
  assert.deepEqual(
    (j.services['demo-db'].volumes ?? []).filter((/** @type {any} */ v) => v.type !== 'tmpfs'),
    [],
  );
});
