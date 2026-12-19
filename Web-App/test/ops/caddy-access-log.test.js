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
 *   E  `header_up X-Request-Id {http.request.uuid}` deleted → red: “… request identifier”
 *   F  `default_sni {$BRICK_HOST}` deleted → red: “without SNI …”
 *   G  the port-80 block serves `respond 200` instead of redir → red: “port 80 only redirects …”
 * Counter-checks for the base headers (08.12.2026; not measured locally, no Caddy binary in that
 * environment — the CI runs this file with REQUIRE_CADDY=1):
 *   H  the `header { ?… }` lines deleted → red: “Caddy's own answers carry the base headers”
 *   I  `?X-Frame-Options` without `?` → red: “… the app's own values stay”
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
const { portOf } = require('../helpers/server');
const { until } = require('../helpers/time');

const ROOT = path.join(__dirname, '..', '..');
const CADDY = process.env.CADDY_BIN || (spawnSync('caddy', ['version']).status === 0 ? 'caddy' : null);
if (!CADDY && process.env.REQUIRE_CADDY === '1') throw new Error('REQUIRE_CADDY=1, but no Caddy (CADDY_BIN)');

const SECRET = 'geheim-7f3a9c';

test('Caddy logs requests without query string and credentials, and fronts the app', {
  skip: !CADDY && 'no Caddy (CADDY_BIN)',
  timeout: 120_000,
}, async t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caddy-log-'));
  /** @type {(string | string[])[]} */
  const requestIds = [];
  const app = http.createServer((req, res) => {
    requestIds.push(req.headers['x-request-id']);
    req.resume();
    if (req.url === '/framed') res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Set-Cookie', `sid=${SECRET}; HttpOnly`);
    res.end('ok');
  });
  await new Promise(r => app.listen(0, '127.0.0.1', () => r(null)));
  /** @type {import('node:child_process').ChildProcess | null} */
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
  /** @param {string} route */
  const request = (route, headers = {}, servername = 'nas.example.lan') =>
    new Promise(done => {
      https
        .get(
          {
            host: '127.0.0.1',
            port,
            servername,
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
    ready = null,
    redirect = 0;
  for (let attempt = 1; ready !== 200; attempt++) {
    port = await freePort();
    redirect = await freePort();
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
        BRICK_TLS_ISSUER: 'internal',
        BRICK_TLS_OPTIONS: 'sign_with_root',
      },
    });
    caddy.stdout.on('data', d => {
      stdout += d;
    });
    caddy.stderr.on('data', d => {
      stderr = (stderr + d).slice(-4000);
    });
    // Under load Caddy with its own CA starts slowly; if it ends before, its stderr is in the message.
    await until(async () => {
      ready = await request('/api/v2/health');
      return ready === 200 || caddy.exitCode !== null;
    }, 30_000);
    if (ready === 200 || attempt >= 3 || !stderr.includes('address already in use')) break;
    caddy.kill('SIGKILL');
  }
  assert.equal(ready, 200, `Caddy does not answer (exit ${caddy.exitCode}): ${stderr.slice(-600)}`);

  assert.equal(
    await request(`/api/v2/sets?token=${SECRET}&q=1`, {
      authorization: `Bearer ${SECRET}`,
      cookie: `sid=${SECRET}`,
      referer: `https://nas.example.lan/sets?code=${SECRET}`,
      'x-request-id': 'chosen-by-the-client',
    }),
    200,
  );
  const entry = () => stdout.split('\n').find(l => l.includes('/api/v2/sets')) ?? null;
  await until(entry, 10_000);
  const line = entry();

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

  await t.test('the app gets the request identifier of Caddy', () => {
    assert.match(String(requestIds.at(-1)), /^[0-9a-f-]{36}$/);
  });

  await t.test('without SNI the certificate of the host answers', async () => {
    assert.equal(await request('/api/v2/health', {}, ''), 200);
  });

  /** @param {string} route */
  const headersOf = route =>
    new Promise(done => {
      https
        .get(
          {
            host: '127.0.0.1',
            port,
            servername: 'nas.example.lan',
            rejectUnauthorized: false,
            path: route,
            // Without it Caddy matches no site and answers an empty 200 of its own.
            headers: { host: 'nas.example.lan' },
          },
          res => {
            res.resume();
            done({ status: res.statusCode, headers: res.headers });
          },
        )
        .on('error', e => done({ status: String(e), headers: {} }));
    });

  await t.test("Caddy's own answers carry the base headers", async () => {
    const r = await headersOf('/metrics');
    assert.equal(r.status, 404);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['x-frame-options'], 'SAMEORIGIN');
    assert.equal(r.headers['referrer-policy'], 'same-origin');
    assert.equal(r.headers.server, undefined);
  });

  await t.test("… the app's own values stay", async () => {
    const r = await headersOf('/framed');
    assert.equal(r.headers['x-frame-options'], 'DENY');
  });

  await t.test('port 80 only redirects, also for the root certificate', async () => {
    for (const p of ['/api/v2/health', '/ca.crt']) {
      const r = await new Promise(done =>
        http
          .get({ host: '127.0.0.1', port: redirect, path: p, headers: { host: 'nas.example.lan' } }, res => {
            res.resume();
            done({ status: res.statusCode, location: res.headers.location });
          })
          .on('error', e => done({ status: String(e) })),
      );
      assert.deepEqual(r, { status: 308, location: `https://nas.example.lan${p}` });
    }
  });
});
