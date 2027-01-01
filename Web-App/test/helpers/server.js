/**
 * A server for a test: the app from startup/app.ts (buildApp) with the middleware chain
 * and the routers of production, via the services of this test file. Only the
 * session store is provided; the session checks after it run for real.
 */

/** What express-session offers on a session. regenerate and destroy empty the same
 * object instead of setting a new one: so the test reads afterwards in `session` what the route wrote.
 * Behind it lies a real row in user_sessions (`row`): the database proves the account of every request
 * from the session id itself (prove_account, migration 0150), as in production. */
function asSession(/** @type {Record<string, any>} */ s, /** @type {SessionRow} */ row) {
  const clear = () => {
    for (const k of Object.keys(s)) delete s[k];
  };
  const methods = {
    regenerate: (/** @type {Function} [fertig] */ done) => {
      clear();
      row.renew().then(
        () => done?.(),
        (/** @type {unknown} */ e) => done?.(e),
      );
    },
    destroy: (/** @type {Function} [fertig] */ done) => {
      clear();
      row.drop().then(
        () => done?.(),
        (/** @type {unknown} */ e) => done?.(e),
      );
    },
    save: (/** @type {Function} [fertig] */ done) =>
      row.write(s).then(
        () => done?.(),
        (/** @type {unknown} */ e) => done?.(e),
      ),
    reload: (/** @type {Function} [fertig] */ done) => done?.(),
    touch: () => {},
  };
  for (const [k, f] of Object.entries(methods))
    if (typeof s[k] !== 'function') Object.defineProperty(s, k, { value: f, configurable: true, writable: true });
  return s;
}

/**
 * The request a test's own middleware sees: express's, with the session and account fields the app
 * attaches (types/augmentations.d.ts belongs to the app's program, not to the tests').
 * @typedef {import('express').Request & { session: Record<string, any>, sessionID?: string,
 *   apiUser?: { user_id: number, is_admin: boolean | number, username?: string } }} TestRequest
 */

/** @typedef {{ sid: () => string, write: (s: Record<string, any>) => Promise<void>, renew: () => Promise<void>, drop: () => Promise<void> }} SessionRow */

/** The posed session's row, written by the owner beside the app's pools: a test that breaks
 * those (a read error) still gets its session to the route.
 * @param {import('pg').Pool} pool @returns {SessionRow} */
function sessionRow(pool) {
  const crypto = require('node:crypto');
  const digest = (/** @type {string} */ sid) => crypto.createHash('sha256').update(sid).digest('hex');
  let sid = crypto.randomBytes(24).toString('base64url');
  // Without an account no row, as with saveUninitialized: false; a test without a database stays without one.
  let stored = false;
  const drop = async () => {
    if (stored) await pool.query('DELETE FROM user_sessions WHERE sid = $1', [digest(sid)]);
    stored = false;
  };
  return {
    sid: () => sid,
    write: async s => {
      if (!s.userId) return drop();
      stored = true;
      await pool.query(
        `INSERT INTO user_sessions (sid, sess, expire) VALUES ($1, $2, now() + interval '1 day')
         ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`,
        [digest(sid), JSON.stringify({ cookie: {}, ...s })],
      );
    },
    renew: async () => {
      await drop();
      sid = crypto.randomBytes(24).toString('base64url');
    },
    drop,
  };
}

/**
 * @param {(path: string) => any} _req  buildAndRequire() of the test file
 * @param {object} o
 * @param {object} [o.session]  is provided as `req.session`
 * @param {{ after: Function }} [o.t]  The test context. If present, the server closes
 *                                itself in the TEARDOWN — even if an assertion fails before.
 * @param {object} [o.config]  settings that differ from the test configuration, e.g. `operation: true`
 */
function testServer(_req, { session = {}, t, config = {} } = {}) {
  const { testAccess, testData, testServices, liveConfig } = require('./sources');
  const pool = testAccess().systemWebPool;
  const row = sessionRow(testData().pool);
  const posed = asSession(session, row);
  const app = _req('startup/app.js').buildApp({
    pool,
    config: { ...liveConfig(), ...config },
    sessionSecret: 'test-sitzungsgeheimnis-lang-genug',
    services: testServices(),
    // As express-session: the store holds what the session said at the end of the last request.
    sessionStorage: (/** @type {any} */ req, /** @type {any} */ _res, /** @type {Function} */ next) => {
      req.session = posed;
      Object.defineProperty(req, 'sessionID', { get: row.sid, configurable: true });
      row.write(posed).then(
        () => next(),
        (/** @type {unknown} */ e) => next(e),
      );
    },
  });
  const srv = app.listen(0);
  const close = () => new Promise(r => srv.close(r));
  if (t && typeof t.after === 'function') t.after(close);
  return { app, srv, base: `http://localhost:${portOf(srv)}`, close };
}

/**
 * Substitute path from the time before buildApp: own routers behind express.json(), without session
 * and administrator checks. Only for files not yet converted to testServer;
 * new tests use testServer.
 * @param {(path: string) => any} _req
 * @param {{ session?: object, apiAccount?: object, routes: Record<string, string>, t?: { after: Function } }} o
 */
function routerServer(_req, { session = {}, apiAccount, routes, t }) {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use((/** @type {any} */ req, /** @type {any} */ _res, /** @type {Function} */ next) => {
    req.session = session;
    if (apiAccount !== undefined) req.apiUser = apiAccount;
    next();
  });
  app.use(_req('src/http/rememberAccount.js').rememberRequest);
  for (const [path, mod] of Object.entries(routes)) app.use(path, require('./sources').routerFrom(_req, mod));
  const srv = app.listen(0);
  const close = () => new Promise(r => srv.close(r));
  if (t && typeof t.after === 'function') t.after(close);
  return { app, srv, base: `http://localhost:${portOf(srv)}`, close };
}

/** The port of a listening server (net, http, https): address() is an AddressInfo only afterwards.
 * @param {{ address(): string | import('node:net').AddressInfo | null }} srv @returns {number} */
function portOf(srv) {
  const a = srv.address();
  if (!a || typeof a === 'string') throw new Error('Server is not listening on a TCP port');
  return a.port;
}

/**
 * A free port for a server in another process. It lies below the range from which the system serves
 * listen(0) (from 32768 on Linux, 49152 on macOS): a port given back from that range can go to a parallel
 * test file before the child binds it, and then every request reaches that file's server.
 * @returns {Promise<number>}
 */
async function freePort() {
  const net = require('node:net');
  const { randomInt } = require('node:crypto');
  for (;;) {
    const port = randomInt(15_000, 32_000);
    const free = await new Promise(r => {
      const s = net.createServer().once('error', () => r(false));
      s.listen(port, () => s.close(() => r(true)));
    });
    if (free) return port;
  }
}

/**
 * dist/server.js as its own process. The free port can be taken by a parallel file before the
 * child binds it; the child then logs EADDRINUSE and stays up without a port, and every request
 * reaches the other file's server and database (401 credentials_invalid). So it waits for its
 * own listen line and on EADDRINUSE starts again on a new port.
 * @param {{ after: Function }} t @param {Record<string, string>} env
 */
async function realServer(t, env, port = freePort) {
  const path = require('node:path');
  const { spawn } = require('node:child_process');
  const { until } = require('./time');
  for (let attempt = 1; ; attempt++) {
    const at = await port();
    const p = spawn(process.execPath, [path.join(__dirname, '..', '..', 'dist', 'server.js')], {
      cwd: path.join(__dirname, '..', '..'),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env, PORT: String(at) },
    });
    let log = '';
    p.stdout.on('data', d => (log += d));
    p.stderr.on('data', d => (log += d));
    const gone = () => p.exitCode !== null || p.signalCode !== null;
    t.after(async () => {
      p.kill('SIGTERM');
      if (!(await until(gone, 4000))) p.kill('SIGKILL');
    });
    await until(() => gone() || /EADDRINUSE/.test(log) || log.includes(`localhost:${at}`), 60_000);
    if (!/EADDRINUSE/.test(log) || attempt >= 4) return { port: at, base: `http://127.0.0.1:${at}`, log: () => log };
    p.kill('SIGKILL');
  }
}

/** A session field as after a fresh administrator proof (requireAdminStepUp): for tests whose subject is
 * the step itself, not the proof in front of it. */
function adminProven() {
  return { adminRelease: { until: Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER } };
}

/** A server from testServer(). @typedef {ReturnType<typeof testServer>} TestServer */

module.exports = { testServer, routerServer, portOf, freePort, realServer, adminProven };
