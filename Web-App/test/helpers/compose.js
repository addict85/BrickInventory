/**
 * compose.yaml as Docker reads it: `docker compose config --format json` resolves interpolation,
 * short notations and defaults, so a test asserts what Docker will start, not how a line is
 * spelled. Without Docker the test is skipped locally and red in CI, like REQUIRE_BROWSER.
 */
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..');

/** The minimal .env a start needs; TRUST_PROXY and the like stay unset so their defaults show. */
const ENV = {
  BRICK_HOST: 'nas.lan',
  UPSTREAM_PROXY: 'none',
  BRICK_IMAGE: 'brickinventory:probe',
  CADDY_IMAGE: 'brickinventory-caddy:probe',
  POSTGRES_IMAGE: 'brickinventory-postgres:probe',
};

/** @type {{ error?: string, config?: any } | undefined} */
let cached;

/**
 * @param {import('node:test').TestContext} t
 * @returns {any} the normalised configuration, or null when the test was skipped
 */
function composeConfig(t) {
  if (!cached) {
    const r = spawnSync('docker', ['compose', '-f', path.join(ROOT, 'compose.yaml'), 'config', '--format', 'json'], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...ENV },
    });
    cached = r.error || r.status !== 0 ? { error: r.error?.message || r.stderr } : { config: JSON.parse(r.stdout) };
  }
  if (cached.error) {
    if (process.env.CI || process.env.REQUIRE_DOCKER === '1') throw new Error(`docker compose config: ${cached.error}`);
    t.skip('no docker compose');
    return null;
  }
  return cached.config;
}

/**
 * `docker compose config` with one variable of the minimal .env left out: whether Compose refuses to
 * start without it. @returns {{ status: number | null, stderr: string } | null} null without Docker
 */
function composeWithout(/** @type {string} */ name) {
  const env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...ENV };
  delete env[/** @type {keyof typeof env} */ (name)];
  const r = spawnSync('docker', ['compose', '-f', path.join(ROOT, 'compose.yaml'), 'config', '--quiet'], {
    encoding: 'utf8',
    env,
  });
  if (r.error && (process.env.CI || process.env.REQUIRE_DOCKER === '1')) throw r.error;
  return r.error ? null : { status: r.status, stderr: r.stderr };
}

/**
 * `docker compose config` with variables added to the minimal .env, uncached.
 * @param {import('node:test').TestContext} t
 * @param {Record<string, string>} extra
 * @returns {any} the normalised configuration, or null when the test was skipped
 */
function composeConfigWith(t, extra) {
  const r = spawnSync('docker', ['compose', '-f', path.join(ROOT, 'compose.yaml'), 'config', '--format', 'json'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...ENV, ...extra },
  });
  if (r.error || r.status !== 0) {
    const error = r.error?.message || r.stderr;
    if (process.env.CI || process.env.REQUIRE_DOCKER === '1') throw new Error(`docker compose config: ${error}`);
    t.skip('no docker compose');
    return null;
  }
  return JSON.parse(r.stdout);
}

/**
 * A service as `docker compose config --format json` prints it, as far as the helpers read it.
 * @typedef {{ volumes?: { type: string, source: string, target: string }[], secrets?: { source: string }[] }} ComposeService
 */

/** Bind mounts of a service as "relative/source:target" (named volumes keep their name).
 * @param {ComposeService} service */
const mounts = service =>
  (service.volumes ?? []).map(v => `${v.type === 'bind' ? path.relative(ROOT, v.source) : v.source}:${v.target}`);

/** The secret names a service receives, sorted. @param {ComposeService} service */
const secretNames = service => (service.secrets ?? []).map(s => s.source).sort();

/**
 * The script Caddy's `command: [sh, <path>]` runs, found through the bind mount compose.yaml puts at that
 * path: a test runs it without Docker, and a command that no longer names the mounted file fails here.
 */
function caddyStartScript() {
  const fs = require('node:fs');
  const YAML = require('yaml');
  const compose = YAML.parse(fs.readFileSync(path.join(ROOT, 'compose.yaml'), 'utf8'), { merge: true });
  const { command, volumes } = compose.services.caddy;
  if (!Array.isArray(command) || command[0] !== 'sh' || command.length !== 2)
    throw new Error(`caddy command is not [sh, script]: ${JSON.stringify(command)}`);
  const mount = /** @type {unknown[]} */ (volumes).map(String).find(v => v.split(':')[1] === command[1]);
  if (!mount) throw new Error(`no mount provides ${command[1]}`);
  return fs.readFileSync(path.join(ROOT, mount.split(':')[0]), 'utf8');
}

module.exports = { ROOT, composeConfig, composeConfigWith, composeWithout, mounts, secretNames, caddyStartScript };
