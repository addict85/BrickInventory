/**
 * Caddy writes an access log as JSON to stdout (Docker rotates it), but without the query string
 * and without credentials: a token in a header, a cookie or a query parameter must not land in a
 * log every operator reads. The real Caddyfile runs in a real Caddy (CADDY_BIN or `caddy` in the
 * path) in front of a small Node server; without Caddy it is skipped.
 *
 * Counter-checks (measured 01.12.2026 with Caddy v2.11.9 from `go install`, each alone):
 *   A  the `log { … }` block deleted → red: “a request lands in the access log” (no line)
 *   B  `request>uri regexp [?].* ?` deleted → red: “… without the query string”
 *   C  `request>headers>Authorization delete` deleted → red: “… without credentials”
 *      (Caddy itself only redacts the value; the line still says a header was there)
 *   D  `resp_headers>Set-Cookie delete` deleted → red: the same
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const https = require('node:https');
const { spawn, spawnSync } = require('node:child_process');
const { portOf } = require('./helpers/server');

const ROOT = path.join(__dirname, '..');
const CADDY = process.env.CADDY_BIN || (spawnSync('caddy', ['version']).status === 0 ? 'caddy' : null);
if (!CADDY && process.env.REQUIRE_CADDY === '1') throw new Error('REQUIRE_CADDY=1, but no Caddy (CADDY_BIN)');

const SECRET = 'geheim-7f3a9c';

test('Caddy logs requests without query string and credentials', {
  skip: !CADDY && 'no Caddy (CADDY_BIN)',
  timeout: 120_000,
}, async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caddy-log-'));
  const app = http.createServer((req, res) => {
    req.resume();
    res.setHeader('Set-Cookie', `sid=${SECRET}; HttpOnly`);
    res.end('ok');
  });
  await new Promise(r => app.listen(0, '127.0.0.1', () => r(null)));
  let caddy = null;
  t.after(() => {
    caddy?.kill('SIGKILL');
    app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const freePort = () =>
    new Promise(r => {
      const s = net.createServer().listen(0, '127.0.0.1', () => {
        const p = /** @type {import('node:net').AddressInfo} */ (s.address()).port;
        s.close(() => r(p));
      });
    });
  let port = 0;
  const request = (route, headers = {}) =>
    new Promise(done => {
      https
        .get(
          {
            host: '127.0.0.1',
            port,
            servername: 'nas.example.lan',
            rejectUnauthorized: false,
            path: route,
            headers: { host: 'nas.example.lan', ...headers },
          },
          res => {
            res.resume();
            res.on('end', () => done(res.statusCode));
          },
        )
        .on('error', () => done(null));
    });
  let stdout = '',
    stderr = '',
    ready = null;
  for (let attempt = 1; ready !== 200; attempt++) {
    port = await freePort();
    const redirect = await freePort();
    const file = fs
      .readFileSync(path.join(ROOT, 'Caddyfile'), 'utf8')
      .replace('https://{$BRICK_HOST} {', `https://{$BRICK_HOST}:${port} {`)
      .replace('http:// {', `http://:${redirect} {`)
      .replaceAll('app:3000', `127.0.0.1:${portOf(app)}`);
    fs.writeFileSync(path.join(tmp, 'Caddyfile'), file);
    stdout = '';
    stderr = '';
    caddy = spawn(CADDY, ['run', '--config', path.join(tmp, 'Caddyfile'), '--adapter', 'caddyfile'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        PATH: process.env.PATH,
        XDG_DATA_HOME: path.join(tmp, 'd'),
        XDG_CONFIG_HOME: path.join(tmp, 'c'),
        BRICK_HOST: 'nas.example.lan',
        BRICK_BASE_URL: 'https://nas.example.lan',
        BRICK_TLS_AUSSTELLER: 'internal',
        BRICK_TLS_OPTIONEN: 'sign_with_root',
      },
    });
    caddy.stdout.on('data', d => {
      stdout += d;
    });
    caddy.stderr.on('data', d => {
      stderr = (stderr + d).slice(-4000);
    });
    const until = Date.now() + 30_000;
    while (ready !== 200 && caddy.exitCode === null && Date.now() < until) {
      ready = await request('/api/v2/health');
      if (ready !== 200) await new Promise(r => setTimeout(r, 200));
    }
    if (ready === 200 || attempt >= 3 || !stderr.includes('address already in use')) break;
    caddy.kill('SIGKILL');
  }
  assert.equal(ready, 200, `Caddy does not answer (exit ${caddy.exitCode}): ${stderr.slice(-600)}`);

  assert.equal(
    await request(`/api/v2/sets?token=${SECRET}&q=1`, {
      authorization: `Bearer ${SECRET}`,
      cookie: `sid=${SECRET}`,
      referer: `https://nas.example.lan/sets?code=${SECRET}`,
    }),
    200,
  );
  const entry = async () => {
    const end = Date.now() + 10_000;
    while (Date.now() < end) {
      const line = stdout.split('\n').find(l => l.includes('/api/v2/sets'));
      if (line) return line;
      await new Promise(r => setTimeout(r, 50));
    }
    return null;
  };
  const line = await entry();

  await t.test('a request lands in the access log', () => {
    assert.ok(line, `no access log line on stdout:\n${stdout.slice(-1000)}`);
    const parsed = JSON.parse(line ?? '{}');
    assert.equal(parsed.status, 200);
    assert.equal(parsed.request?.method, 'GET');
  });

  await t.test('… without the query string', () => {
    assert.equal(JSON.parse(line ?? '{}').request?.uri, '/api/v2/sets?');
  });

  await t.test('… without credentials', () => {
    const parsed = JSON.parse(line ?? '{}');
    assert.ok(!String(line).includes(SECRET), String(line));
    for (const h of ['Authorization', 'Cookie', 'Referer'])
      assert.equal(parsed.request?.headers?.[h], undefined, `${h} is in the log`);
    assert.equal(parsed.resp_headers?.['Set-Cookie'], undefined, 'Set-Cookie is in the log');
  });
});
