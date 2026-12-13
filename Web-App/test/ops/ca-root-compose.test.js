/**
 * The key of the Caddy CA stays in Caddy: the app only sees the volume
 * ca-wurzel, into which Caddy's startup loop copies only root.crt. The loop
 * from compose.yaml (as `docker compose config` resolves it) really runs here (sh, paths bent into a sandbox,
 * `caddy run` replaced by `sleep`).
 *
 * Counter-checks (measured 01.11.2026; A again on 01.12.2026 with a mount ./caddy/data in app):
 *   A  app again with `./caddy/data/caddy/pki/authorities/local:/caddy-ca:ro`
 *      → red: “no service except Caddy …"
 *   B  in the loop additionally `cp /data/caddy/pki/authorities/local/*
 *      /ca-wurzel/` → red: “the loop only copies root.crt, even if Caddy creates the CA only later” (root.key in the volume)
 *   C  `sleep 5` replaced by `exit 0` (only one pass) → red: “… even if
 *      Caddy creates the CA only later"
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const { composeConfig, mounts } = require('../helpers/compose');

/** The script behind Caddy's `command: [sh, -c, …]`, as Compose passes it ($$ → $). */
const caddyScript = config => config.services.caddy.command[2].replace(/\$\$/g, '$');

test("no service except Caddy mounts Caddy's data, the app only the certificate", t => {
  const config = composeConfig(t);
  if (!config) return;
  const { services } = config;
  assert.ok(services.app && services.caddy, `Services not found: ${Object.keys(services)}`);
  // caddy-permissions hands Caddy its folders and has no network (compose-hardening).
  for (const [n, service] of Object.entries(services).filter(([n]) => n !== 'caddy' && n !== 'caddy-permissions'))
    assert.deepEqual(
      mounts(service).filter(e => e.startsWith('caddy/')),
      [],
      `${n} sees Caddy’s data`,
    );
  const ca = services.app.volumes.find(v => v.source === 'ca-wurzel');
  assert.ok(ca?.target === '/caddy-ca' && ca.read_only === true, 'the app mounts the root certificate read-only');
  assert.equal(services.app.environment.CA_CERTIFICATE, '/caddy-ca/root.crt');
  const own = services.caddy.volumes.find(v => v.source === 'ca-wurzel');
  assert.ok(own?.target === '/ca-wurzel' && !own.read_only);
  assert.ok(config.volumes?.['ca-wurzel'], 'the volume ca-wurzel is not created');
});

test('the loop only copies root.crt, even if Caddy creates the CA only later', async t => {
  const config = composeConfig(t);
  if (!config) return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wurzelprobe-'));
  const ca = path.join(tmp, 'data', 'caddy', 'pki', 'authorities', 'local'),
    vol = path.join(tmp, 'vol');
  fs.mkdirSync(vol);
  const script = caddyScript(config);
  assert.match(script, /exec caddy run /, 'Caddy no longer starts at the end of the script');
  const rerouted = script
    .replaceAll('/data/', `${tmp}/data/`)
    .replaceAll('/ca-wurzel', vol)
    .replace(/exec caddy run .*/, 'exec sleep 60');
  const p = spawn('sh', ['-c', rerouted], {
    detached: true,
    stdio: 'ignore',
    env: {
      PATH: process.env.PATH,
      CA_WITHOUT_NAME_CONSTRAINTS: 'yes',
      UPSTREAM_PROXY: 'none',
      BRICK_HOST: 'nas.example.lan',
    },
  });
  t.after(() => {
    try {
      process.kill(-p.pid, 'SIGKILL');
    } catch {
      /* already ended */
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  await new Promise(r => setTimeout(r, 500));
  assert.deepEqual(fs.readdirSync(vol), [], 'without a CA nothing in the volume');
  // As Caddy at first start: key and certificate, readable only by root.
  fs.mkdirSync(ca, { recursive: true });
  fs.writeFileSync(path.join(ca, 'root.key'), '-----BEGIN EC PRIVATE KEY-----\ngeheim\n', { mode: 0o600 });
  fs.writeFileSync(path.join(ca, 'root.crt'), '-----BEGIN CERTIFICATE-----\nwurzel\n', { mode: 0o600 });
  for (let i = 0; i < 80 && !fs.existsSync(path.join(vol, 'root.crt')); i++) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(fs.readdirSync(vol), ['root.crt']);
  assert.equal(fs.readFileSync(path.join(vol, 'root.crt'), 'utf8'), '-----BEGIN CERTIFICATE-----\nwurzel\n');
  assert.equal(fs.statSync(path.join(vol, 'root.crt')).mode & 0o777, 0o644, 'the app (brickinv) cannot read it');
});
