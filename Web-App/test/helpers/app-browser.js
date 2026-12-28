/**
 * The real app in real Chrome: server from dist/, an administrator account with
 * stock, Chrome via the DevTools protocol. For tests that measure layout
 * (font size, tap targets, visibility) — jsdom cannot do that.
 *
 * Without Chrome or test DB `startApp` returns null; the caller skips.
 */
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { portOf } = require('./server');

const ROOT = path.join(__dirname, '..', '..');
/** @param {number} ms */
const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Path to Chrome or null (the test skips). With REQUIRE_BROWSER=1 a missing
 * browser throws, like REQUIRE_DB=1 for the database: in CI a
 * green run without browser tests would otherwise be no proof.
 * Counter-check (04.11.2026): CHROME_BIN empty, REQUIRE_BROWSER=1 → telefon-browser
 * and anmeldefelder-leer-browser red; without the variable skipped.
 */
function chrome() {
  const candidates = [
    process.env.CHROME_BIN,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
  ];
  const bin = candidates.find(k => k && fs.existsSync(k)) ?? null;
  if (!bin && process.env.REQUIRE_BROWSER === '1')
    throw new Error(`REQUIRE_BROWSER=1, but no Chrome found (CHROME_BIN=${process.env.CHROME_BIN || 'empty-state'})`);
  return bin;
}

const freePort = () =>
  new Promise(r => {
    const s = net.createServer().listen(0, () => {
      const p = portOf(s);
      s.close(() => r(p));
    });
  });

/**
 * With `detached` the program gets its own process group, and the end
 * hits the whole group: Chrome's child processes otherwise inherit the output pipes
 * and keep the test process open after a SIGKILL.
 * @param {{ after: (fn: () => unknown) => void }} t
 * @param {string} bin
 * @param {string[]} args
 * @param {Omit<import('node:child_process').SpawnOptions, 'stdio'>} [opt]
 */
function start(t, bin, args, opt = {}) {
  const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opt });
  let log = '';
  p.stdout.on('data', d => {
    log += d;
  });
  p.stderr.on('data', d => {
    log += d;
  });
  /** @param {NodeJS.Signals} signal */
  const end = signal => {
    try {
      if (opt.detached && p.pid !== undefined) process.kill(-p.pid, signal);
      else p.kill(signal);
    } catch {
      /* already gone */
    }
  };
  t.after(async () => {
    end('SIGTERM');
    for (let i = 0; i < 40 && p.exitCode === null && p.signalCode === null; i++) await sleep(100);
    end('SIGKILL');
  });
  return { p, log: () => log };
}

/**
 * test-run.js --coverage sets both: the page then runs the measurement bundle (one classic script with
 * source map, the same file jsdom runs) instead of the delivered modules, so scripts/coverage.js maps
 * Chrome's counts like the jsdom ones. Tests that check the chunks themselves pass `bundle: 'delivered'`.
 */
const coverageDir = () => (process.env.NODE_V8_COVERAGE && process.env.TEST_BUNDLE ? process.env.NODE_V8_COVERAGE : '');
const isAppBundle = (/** @type {string} */ url) => /^\/js\/app\.bundle\.js$/.test(new URL(url).pathname);
/** The page's dictionary (not an area's): `de` for /locales/de.js, else null. @param {string} url */
const coreLocale = url => /^\/locales\/([a-z]{2})\.js$/.exec(new URL(url).pathname)?.[1] ?? null;
const isLocale = (/** @type {string} */ url) => new URL(url).pathname.startsWith('/locales/');
let coverageFiles = 0;
const PART_STYLES_AT_ONCE = `document.addEventListener('readystatechange', () => {
  if (document.readyState !== 'interactive') return;
  for (const t of document.querySelectorAll('template.part-styles'))
    for (const l of t.content.querySelectorAll('link[data-part]')) t.before(document.importNode(l, true));
}, { once: true });`;

/**
 * Writes Chrome's precise coverage as a V8 file next to Node's (NODE_V8_COVERAGE), the bundle's URL
 * replaced by its file, so report() treats it like a jsdom process. Via rename: compact() reads
 * every .json in the directory while tests still run.
 * @param {{ url: string, functions?: { ranges?: { endOffset: number }[] }[] }[]} result
 */
function writeBrowserCoverage(result, dir = coverageDir(), bundle = process.env.TEST_BUNDLE ?? '') {
  const url = pathToFileURL(bundle).href;
  // Offsets only fit the file Chrome ran: a script of another length (the delivered bundle) is left out.
  const length = fs.readFileSync(bundle, 'utf8').length;
  const scripts = result
    .filter(s => /^https?:/.test(s.url) && isAppBundle(s.url))
    .filter(s => s.functions?.[0]?.ranges?.[0]?.endOffset === length)
    .map(s => ({ ...s, url }));
  if (!scripts.length) return '';
  const file = path.join(dir, `browser-${process.pid}-${Date.now()}-${++coverageFiles}.json`);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ result: scripts }));
  fs.renameSync(`${file}.tmp`, file);
  return file;
}

/**
 * A DevTools event; its params are the protocol's JSON, untyped here.
 * @typedef {{ method: string, params: any, sessionId?: string }} CdpEvent
 */
/** @param {string} wsUrl @param {{ isolated?: boolean }} [o] isolated: an own browser context (shared Chrome) */
async function cdp(wsUrl, o = {}) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, f) => {
    ws.onopen = r;
    ws.onerror = f;
  });
  let n = 0;
  const open = new Map();
  /** @type {CdpEvent[]} */
  const eventList = [];
  /** @type {((d: CdpEvent) => void)[]} */
  const listener = [];
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && open.has(d.id)) {
      const { r, f } = open.get(d.id);
      open.delete(d.id);
      d.error ? f(new Error(d.error.message)) : r(d.result);
    } else if (d.method) {
      eventList.push(d);
      for (const h of listener) h(d);
    }
  };
  /** A DevTools command; its reply is the protocol's JSON, untyped here.
   * @param {string} method @param {object} [params] @param {string} [sessionId] @returns {Promise<any>} */
  const sendIt = (method, params = {}, sessionId) =>
    new Promise((r, f) => {
      const id = ++n;
      open.set(id, { r, f });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  // In the shared Chrome every startApp gets a context of its own: cookies, storage, cache and service
  // workers of one test never meet the next one's, as with a fresh profile.
  const browserContextId = o.isolated ? (await sendIt('Target.createBrowserContext')).browserContextId : undefined;
  const { targetId } = await sendIt('Target.createTarget', {
    url: 'about:blank',
    ...(browserContextId ? { browserContextId, width: 1280, height: 900 } : {}),
  });
  const { sessionId } = await sendIt('Target.attachToTarget', { targetId, flatten: true });
  /** @param {string} m @param {object} [p] */
  const tab = (m, p) => sendIt(m, p, sessionId);
  /** @param {string} expression */
  const evaluate = async expression => {
    const r = await tab('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  // `send` reaches other targets too (a service worker), with their own session id.
  const close = async () => {
    if (browserContextId) await sendIt('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
    ws.close();
  };
  return { tab, evaluate, eventList, listener, sessionId, browserContextId, send: sendIt, close };
}

/**
 * Starts a headless Chrome and returns its DevTools address. `after` registers the clean-up (t.after for a
 * test, the runner's own list for the shared Chrome of test-run.js).
 * @param {string} bin @param {(fn: () => unknown) => void} after
 * @returns {Promise<{ wsUrl: string }>}
 */
async function launchChrome(bin, after) {
  const t = { after };
  // Chrome creates a Unix socket under TMPDIR (at most 107 characters); with a long
  // TMPDIR it would abort with “Socket path too long”, so profile and TMPDIR then go under /tmp.
  const basis = os.tmpdir().length > 60 && fs.existsSync('/tmp') ? '/tmp' : os.tmpdir();
  const profileData = fs.mkdtempSync(path.join(basis, 'app-browser-'));
  const browser = start(
    t,
    bin,
    [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileData}`,
      '--window-size=1280,900',
      'about:blank',
    ],
    { detached: true, env: { ...process.env, TMPDIR: basis } },
  );
  // Only delete after Chrome's end: t.after runs in registration order, and
  // a hook that throws skips the following ones — Chrome would then keep running.
  t.after(() => {
    try {
      fs.rmSync(profileData, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      /* the system cleans up tmp */
    }
  });
  // Up to 30 s because the start can take longer on the CI runner. If Chrome ends
  // before, the helper aborts right away and shows Chrome's own output.
  /** @type {string | undefined} */
  let wsUrl;
  for (let i = 0; i < 300 && !wsUrl && browser.p.exitCode === null && browser.p.signalCode === null; i++) {
    wsUrl = /DevTools listening on (ws:\/\/\S+)/.exec(browser.log())?.[1];
    if (!wsUrl) await sleep(100);
  }
  // The cause stands in Chrome's first FATAL line; it belongs at the start of the message.
  const cause = /^.*(?:FATAL|Socket path too long).*$/m.exec(browser.log())?.[0]?.trim();
  if (!wsUrl)
    throw new Error(
      `Chrome reports no DevTools access (end: ${browser.p.exitCode ?? browser.p.signalCode ?? 'running'})` +
        `${cause ? ` — ${cause}` : ''}:\n` +
        browser.log().slice(-1500),
    );
  return { wsUrl };
}

/**
 * @param {import('node:test').TestContext} t        test context (for t.after)
 * @param {object} [opt] options:
 * @param {string} [opt.name] account name
 * @param {(db: import('./db').TestDb, uid: number) => Promise<unknown>} [opt.holding] creates test data
 * @param {boolean} [opt.phone] true: 390 × 844, mobile
 * @param {boolean} [opt.movement] true: prefers-reduced-motion no-preference (otherwise reduce)
 * @param {string} [opt.language] language of the account (default de)
 * @param {string | null} [opt.currency] account currency; default 'EUR' (the scenes carry EUR prices), null for the installation default
 * @param {string} [opt.locale] locale of the browser (default de-DE)
 * @param {boolean} [opt.allDesigns] true: load all design stylesheets. The page only loads the active one; whoever sets data-theme
 *        themselves would otherwise see the others without styling.
 * @param {{ pattern: string, contains: string, response?: unknown, delay?: number }[]} [opt.intercept] requests
 *        whose URL matches the CDP pattern and contains `contains` get
 *        `response` as JSON (without `response` the real one), `delay` ms later
 * @param {'delivered'} [opt.bundle] the delivered modules even when measuring coverage (tests of the chunks)
 * @param {boolean} [opt.ownBrowser] true: a Chrome of its own even when test-run.js shares one
 * @param {boolean} [opt.serviceWorker] true: requests pass the page's service worker (/sw.js). Otherwise they
 *        bypass it: CDP's Fetch interception and offline emulation on the page never see what the worker
 *        fetches, and its offline copy of the lists would answer instead of the network.
 */
async function startApp(t, opt = {}) {
  const bin = chrome();
  if (!bin) return { reason: /** @type {const} */ ('no Chrome found') };
  const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
  process.env.DATABASE_URL = URL_DB;
  const _req = require('./sources').buildAndRequire();
  const db = require('./sources').testData();
  const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));
  try {
    await db.initSchema();
  } catch (e) {
    if (process.env.REQUIRE_DB === '1') throw new Error(`REQUIRE_DB=1, but the test DB is not reachable: ${String(e)}`);
    return { reason: /** @type {const} */ ('test DB not reachable') };
  }
  const c = await db.pool.connect();
  try {
    await _req('db/migrate.js').runMigrations(c);
  } finally {
    c.release();
  }
  const NAME = opt.name || `app_${process.pid}`,
    PASS = 'app-Passwort-1';
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified, is_admin)
    VALUES ($1, $2, $3, true, true, true) RETURNING id`,
      [NAME, `${NAME}@example.org`, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'language', $2)`, [
    uid,
    opt.language || 'de',
  ]);
  // The scenes of these tests carry EUR prices; `currency: null` leaves the installation default (CHF).
  const currency = opt.currency === undefined ? 'EUR' : opt.currency;
  if (currency)
    await db.run(`INSERT INTO user_settings (user_id, key, value) VALUES ($1, 'currency', $2)`, [uid, currency]);
  // Without this value the setup wizard would open above an empty collection and
  // every test would have to wait for it first; whoever checks it deletes the value in `bestand`.
  await db.run(`INSERT INTO global_settings (key, value) VALUES ('einrichtung_erledigt', '1')
                ON CONFLICT (key) DO UPDATE SET value = '1'`);
  if (opt.holding) await opt.holding(db, uid);
  // Administrators without a code generator would only get as far as setting it up; login
  // happens with a recovery code in the code field.
  const admin = (await db.get('SELECT is_admin FROM users WHERE id = $1', [uid])).is_admin;
  const [restore = '', ...furtherCodes] = admin ? await require('./admin').adminWithFactor(_req, uid) : [];
  for (const k of ['rb_csv_last_sync', 'rb_part_categories_last_sync', 'rb_catalog_extras_last_sync'])
    await db.run(
      `INSERT INTO run_state (key, value) VALUES ($1, to_char(NOW(), 'YYYY-MM-DD'))
                  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [k],
    );
  t.after(async () => {
    await db
      .run(`DELETE FROM users WHERE id = $1 OR username LIKE $2`, [uid, `${NAME.replace(/_/g, '\\_')}\\_%`])
      .catch(() => {});
    await db.pool.end().catch(() => {});
  });

  // The port is only free until a parallel test takes it: then the server reports EADDRINUSE and stays without
  // a port, the test would see the other's server. So once more with a new port.
  let port = 0;
  /** @type {ReturnType<typeof start>} */
  let server;
  for (let attempt = 0; attempt < 4; attempt++) {
    port = await freePort();
    server = start(t, process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
      cwd: ROOT,
      env: {
        ...process.env,
        DATABASE_URL: URL_DB,
        SESSION_SECRET: 'app-test-geheimnis-lang-genug-1234',
        PORT: String(port),
        TRUST_PROXY: 'false',
      },
    });
    for (let i = 0; i < 240 && !/localhost:\d+|Startup complete|EADDRINUSE/.test(server.log()); i++) await sleep(250);
    if (!/EADDRINUSE/.test(server.log())) break;
    server.p.kill('SIGKILL');
  }
  for (
    let i = 0;
    i < 40 && (await fetch(`http://127.0.0.1:${port}/api/v2/`).catch(() => /** @type {null} */ (null))) === null;
    i++
  )
    await sleep(250);

  const measure = opt.bundle === 'delivered' ? '' : coverageDir();
  /** @type {null | (() => Promise<{ result: Parameters<typeof writeBrowserCoverage>[0] }>)} */
  let takeCoverage = null;
  // Registered before Chrome's start: t.after runs in registration order, Chrome's end comes next.
  // A test that already failed (Chrome gone) should report its own cause, not this one.
  t.after(async () => {
    if (!takeCoverage) return;
    const taken = await takeCoverage().catch(e => console.error(`[coverage] no browser coverage: ${e.message}`));
    if (taken) writeBrowserCoverage(taken.result, measure);
  });
  // test-run.js starts one Chrome for all browser files (TEST_CHROME_WS); alone a file starts its own.
  const shared = !opt.ownBrowser && process.env.TEST_CHROME_WS ? process.env.TEST_CHROME_WS : '';
  const wsUrl = shared || (await launchChrome(bin, fn => t.after(fn))).wsUrl;
  const b = await cdp(wsUrl, { isolated: !!shared });
  t.after(() => b.close());
  await b.tab('Runtime.enable');
  await b.tab('Page.enable');
  // Every 401 from the start: if the UI later throws back to the login,
  // the test thereby names the request that ended the session.
  /** @type {string[]} */
  const rejected = [];
  await b.tab('Network.enable');
  if (!opt.serviceWorker) await b.tab('Network.setBypassServiceWorker', { bypass: true });
  // Running fetch/XHR requests for settle(); images do not count, they depend on the CDN.
  const running = new Set();
  b.listener.push(d => {
    if (d.method === 'Network.responseReceived' && d.params.response.status === 401)
      rejected.push(d.params.response.url.replace(/^https?:\/\/[^/]+/, ''));
    if (d.method === 'Network.requestWillBeSent' && ['Fetch', 'XHR'].includes(d.params.type))
      running.add(d.params.requestId);
    if (d.method === 'Network.loadingFinished' || d.method === 'Network.loadingFailed')
      running.delete(d.params.requestId);
  });
  const intercept = opt.intercept ?? [];
  const bundleBody = measure ? fs.readFileSync(process.env.TEST_BUNDLE ?? '').toString('base64') : '';
  if (measure) {
    await b.tab('Profiler.enable');
    await b.tab('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
    takeCoverage = () => b.tab('Profiler.takePreciseCoverage');
    // Its eager views never pass the part loader that adds their stylesheets (part-styles.js): every
    // part's sheet joins the page before the scripts run, where the loader would have put it.
    await b.tab('Page.addScriptToEvaluateOnNewDocument', { source: PART_STYLES_AT_ONCE });
  }
  if (intercept.length || measure) {
    await b.tab('Fetch.enable', {
      patterns: [
        ...intercept.map(a => ({ urlPattern: a.pattern, requestStage: 'Request' })),
        ...(measure
          ? [
              { urlPattern: '*/js/app.bundle.js*', requestStage: 'Request' },
              { urlPattern: '*/locales/*', requestStage: 'Request' },
            ]
          : []),
      ],
    });
    b.listener.push(d => {
      if (d.method !== 'Fetch.requestPaused') return;
      if (measure && isAppBundle(d.params.request.url)) {
        b.tab('Fetch.fulfillRequest', {
          requestId: d.params.requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'text/javascript; charset=utf-8' }],
          body: bundleBody,
        }).catch(() => {});
        return;
      }
      // The measurement bundle loads its views eagerly, past the part that fetches the rest of the split
      // dictionary (i18n.js restOfLanguage): it gets the whole source dictionary, as in jsdom.
      const lang = measure ? coreLocale(d.params.request.url) : null;
      if (lang) {
        b.tab('Fetch.fulfillRequest', {
          requestId: d.params.requestId,
          responseCode: 200,
          responseHeaders: [{ name: 'Content-Type', value: 'text/javascript; charset=utf-8' }],
          body: fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'locales', `${lang}.js`)).toString('base64'),
        }).catch(() => {});
        return;
      }
      if (
        measure &&
        isLocale(d.params.request.url) &&
        !intercept.some(x => d.params.request.url.includes(x.contains))
      ) {
        b.tab('Fetch.continueRequest', { requestId: d.params.requestId }).catch(() => {});
        return;
      }
      // Requests a test pauses with its own Fetch.enable are that test's to answer.
      if (!intercept.length) return;
      const a = intercept.find(x => d.params.request.url.includes(x.contains));
      if (!a) {
        b.tab('Fetch.continueRequest', { requestId: d.params.requestId }).catch(() => {});
        return;
      }
      // Without a response only delay: the real response, but later.
      if (!a.response) {
        setTimeout(
          () => b.tab('Fetch.continueRequest', { requestId: d.params.requestId }).catch(() => {}),
          a.delay || 0,
        );
        return;
      }
      setTimeout(
        () =>
          b
            .tab('Fetch.fulfillRequest', {
              requestId: d.params.requestId,
              responseCode: 200,
              responseHeaders: [{ name: 'Content-Type', value: 'application/json' }],
              body: Buffer.from(JSON.stringify(a.response)).toString('base64'),
            })
            .catch(() => {}),
        a.delay || 0,
      );
    });
  }
  if (opt.phone)
    await b.tab('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const locale = opt.locale || 'de-DE';
  await b.tab('Emulation.setLocaleOverride', { locale });
  // The override changes what scripts see, not the header the server picks the page's language from.
  await b.tab('Network.enable');
  await b.tab('Network.setExtraHTTPHeaders', { headers: { 'Accept-Language': locale } });
  // What is measured is the final state, not a transition.
  await b.tab('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: opt.movement ? 'no-preference' : 'reduce' }],
  });

  /** @param {string} expr @param {string} was */
  const until = async (expr, was, attempts = 100) => {
    for (let i = 0; i < attempts; i++) {
      if (await b.evaluate(expr).catch(() => false)) return;
      await sleep(100);
    }
    const condition = await b.evaluate(`document.body.innerText.slice(0, 300)`).catch(e => e.message);
    const s401 = rejected.length ? `\n401 auf: ${rejected.join(', ')}` : '';
    // Exceptions of the page (say Trusted Types): without them a CI run only shows the timeout.
    const exceptions = b.eventList
      .filter(e => e.method === 'Runtime.exceptionThrown')
      .slice(-5)
      .map(e => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text);
    const sFrom = exceptions.length ? `\nAusnahmen der Seite:\n${exceptions.join('\n')}` : '';
    throw new Error(`Timeout: ${was} — ${condition}${s401}${sFrom}\nServer:\n${server.log().slice(-3000)}`);
  };
  await b.tab('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  await until(`typeof document.getElementById('btn-login')?.onclick === 'function'`, 'Anmeldemaske');
  await b.evaluate(`document.getElementById('lu').value = ${JSON.stringify(NAME)};
    document.getElementById('lp').value = ${JSON.stringify(PASS)};
    document.getElementById('lc').value = ${JSON.stringify(restore)};
    document.getElementById('btn-login').click(); true`);
  // 30 s as at Chrome start: login computes bcrypt with 12 rounds and
  // writes the session; on a busy runner that took over 10 s.
  await until(
    `document.getElementById('app')?.hidden === false || getComputedStyle(document.getElementById('app')).display !== 'none'`,
    'loggedIn',
    300,
  );
  // On the phone the name only stands in the menu; that is why the account badge itself is checked.
  await until(
    `(document.getElementById('ubadge')?.textContent || '').includes(${JSON.stringify(NAME)})`,
    'Account name in the account badge',
  );
  // The start is only decided once the collection has loaded; before that
  // its build could overtake a tab switch of the test.
  await until(
    `(() => {
    if (document.querySelector('.ntab[data-tab="settings"]')?.classList.contains('active')) return true;
    const g = document.getElementById('gallery');
    return !!g && g.children.length > 0 && !g.querySelector('.skeleton-grid'); })()`,
    'Start abgeschlossen',
  );
  if (opt.allDesigns)
    await b.evaluate(`(() => { const v = document.getElementById('theme-styles');
      return Promise.all([...v.content.querySelectorAll('link')].map(l => new Promise(r => {
        l.onload = l.onerror = r; v.before(document.adoptNode(l)); }))).then(() => true); })()`);
  /** Until no request runs anymore (twice in a row) and two frames are drawn. */
  const settle = async (ms = 10_000) => {
    const end = Date.now() + ms;
    for (let still = 0; still < 2 && Date.now() < end; await sleep(50)) still = running.size ? 0 : still + 1;
    await b.evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  };
  /** Opens a view by its address and waits until its page joined (views on demand); `path` as in the address,
   * German or English. @param {string} view @param {string} path */
  const openView = async (view, path) => {
    await b.evaluate(`location.hash = ${JSON.stringify(`#/${path}`)}; true`);
    await until(`!!document.querySelector('#tab-${view} > *')`, `page ${view}`);
  };
  /** The interface language, chosen in the profile like a user does (the field comes with the profile's page).
   * @param {string} lang */
  const setLanguage = async lang => {
    const back = await b.evaluate('location.hash');
    await openView('profile', 'konto');
    await until(`!!document.getElementById('lang-select')`, 'language field');
    await b.evaluate(`(() => { const s = document.getElementById('lang-select'); s.value = '${lang}';
      s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await until(`document.documentElement.lang === '${lang}'`, `language ${lang}`);
    await b.evaluate(`location.hash = ${JSON.stringify(back || '#/sammlung')}; true`);
    await settle();
  };
  return {
    reason: /** @type {undefined} */ (undefined),
    b,
    until,
    sleep,
    settle,
    openView,
    setLanguage,
    port,
    uid,
    db,
    rejected,
    furtherCodes,
  };
}

/** A started app (startApp without a skip reason). @typedef {Extract<Awaited<ReturnType<typeof startApp>>, { b: unknown }>} App */

module.exports = { startApp, sleep, chrome, launchChrome, cdp };
