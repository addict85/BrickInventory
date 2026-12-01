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
  VORGELAGERTER_PROXY: 'keiner',
  BRICK_IMAGE: 'brickinventory:probe',
  CADDY_IMAGE: 'brickinventory-caddy:probe',
};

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

/** Bind mounts of a service as "relative/source:target" (named volumes keep their name). */
const mounts = service =>
  (service.volumes ?? []).map(v => `${v.type === 'bind' ? path.relative(ROOT, v.source) : v.source}:${v.target}`);

/** The secret names a service receives, sorted. */
const secretNames = service => (service.secrets ?? []).map(s => s.source).sort();

module.exports = { ROOT, composeConfig, mounts, secretNames };
