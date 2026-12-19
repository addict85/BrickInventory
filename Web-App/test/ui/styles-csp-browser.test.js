/**
 * The app runs under `style-src 'self'` without a single CSP violation, and
 * the runtime values (data-width & co., js/core/styles.js) still arrive. Measured in
 * Chrome on the real server: log in, open every tab, meanwhile record every
 * `securitypolicyviolation`.
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 *
 * Counter-checks (measured on 08.12.2026):
 *   A  in index.html a `style="display:none"` again instead of hidden → red:
 *      „no CSP violations“ (style-src-attr)
 *   B  (11.12.2026) applyStyles() removed from setHtml() in js/generic/dom.js (the former prototype wrapper in
 *      js/core/styles.js is gone) → red: “every runtime value is applied”
 * Counter-check (measured on 29.10.2026):
 *   D  form-action, base-uri and object-src removed from the CSP in server.ts
 *      → red: “form-action, base-uri and object-src take effect”
 *
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const URL_DB = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
process.env.DATABASE_URL = URL_DB;
const ROOT = path.join(__dirname, '..', '..');
const { buildAndRequire, testData } = require('../helpers/sources');
const _req = buildAndRequire();
const { dataOrSkip } = require('../helpers/db');
const db = testData();
const { catalogSet, holdsSet } = require('../helpers/inventory');
const bcrypt = require(path.join(ROOT, 'node_modules', 'bcryptjs'));

const NAME = `stile_${process.pid}`,
  PASS = 'stile-Passwort-1';

const { chrome, sleep } = require('../helpers/app-browser');
const { portOf } = require('../helpers/server');

const freePort = () =>
  new Promise(r => {
    const s = net.createServer().listen(0, () => {
      const p = portOf(s);
      s.close(() => r(p));
    });
  });

/** A process that is surely gone again at the end of the test.
 * @param {import('node:test').TestContext} t
 * @param {string} bin
 * @param {string[]} args
 * @param {Omit<import('node:child_process').SpawnOptions, 'stdio'>} opt
 */
function start(t, bin, args, opt) {
  const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opt });
  let log = '';
  p.stdout.on('data', d => {
    log += d;
  });
  p.stderr.on('data', d => {
    log += d;
  });
  t.after(async () => {
    p.kill('SIGTERM');
    for (let i = 0; i < 40 && p.exitCode === null && p.signalCode === null; i++) await sleep(100);
    if (p.exitCode === null && p.signalCode === null) p.kill('SIGKILL');
  });
  return { p, log: () => log };
}

/** Smallest CDP client: one tab, commands with a response, events as a list.
 * @param {string} wsUrl
 */
async function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, f) => {
    ws.onopen = r;
    ws.onerror = f;
  });
  let n = 0;
  const open = new Map();
  /** @type {unknown[]} */
  const eventList = [];
  ws.onmessage = m => {
    const d = JSON.parse(m.data);
    if (d.id && open.has(d.id)) {
      const { r, f } = open.get(d.id);
      open.delete(d.id);
      d.error ? f(new Error(d.error.message)) : r(d.result);
    } else if (d.method) eventList.push(d);
  };
  /** @param {string} method @param {object} [params] @param {string} [sessionId] @returns {Promise<any>} */
  const sendIt = (method, params = {}, sessionId) =>
    new Promise((r, f) => {
      const id = ++n;
      open.set(id, { r, f });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const { targetId } = await sendIt('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await sendIt('Target.attachToTarget', { targetId, flatten: true });
  /** @param {string} m
   * @param {object} [p]
   */
  const tab = (m, p) => sendIt(m, p, sessionId);
  /** @param {string} expression */
  const evaluate = async expression => {
    const r = await tab('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { tab, evaluate, eventList, close: () => ws.close() };
}

test('styles under style-src without unsafe-inline', { concurrency: 1, timeout: 180_000 }, async t => {
  const bin = chrome();
  if (!bin) {
    t.skip('no Chrome found');
    return;
  }
  if (!(await dataOrSkip(t, _req))) return;
  await db.run('DELETE FROM users WHERE username = $1', [NAME]);
  const uid = (
    await db.get(
      `INSERT INTO users (username, email, password_hash, is_active, email_verified, is_admin)
    VALUES ($1, $2, $3, true, true, true) RETURNING id`,
      [NAME, `${NAME}@example.org`, await bcrypt.hash(PASS, 4)],
    )
  ).id;
  await holdsSet(db, uid, '10300-1', 1, { price: 199 });
  // With a theme the tile carries data-fan: a runtime value that js/core/styles.js must turn into a style.
  await catalogSet(db, '10300-1', { theme: 'Back to the Future' });
  const [restore] = await require('../helpers/admin').adminWithFactor(_req, uid);
  // With today's stamps the start does not download the Rebrickable catalog.
  for (const k of ['rb_csv_last_sync', 'rb_part_categories_last_sync', 'rb_catalog_extras_last_sync'])
    await db.run(
      `INSERT INTO run_state (key, value) VALUES ($1, to_char(NOW(), 'YYYY-MM-DD'))
                  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [k],
    );
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [uid]).catch(() => {});
    await db.pool.end().catch(() => {});
  });

  const port = await freePort();
  const server = start(t, process.execPath, [path.join(ROOT, 'dist', 'server.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      DATABASE_URL: URL_DB,
      SESSION_SECRET: 'stile-test-geheimnis-lang-genug-1234',
      PORT: String(port),
      TRUST_PROXY: 'false',
    },
  });
  for (let i = 0; i < 240 && !/localhost:\d+|Startup complete/.test(server.log()); i++) await sleep(250);
  for (
    let i = 0;
    i < 40 && (await fetch(`http://127.0.0.1:${port}/api/v2/`).catch(() => /** @type {null} */ (null))) === null;
    i++
  )
    await sleep(250);
  const csp = (await fetch(`http://127.0.0.1:${port}/`)).headers.get('content-security-policy') || '';
  // Inline only the one block of the start skeleton, via its hash — no 'unsafe-inline'.
  assert.match(csp, /style-src 'self'( 'sha256-[A-Za-z0-9+/]+=*')?(;|$)/, `The CSP allows inline styles: ${csp}`);

  const profileData = fs.mkdtempSync(path.join(os.tmpdir(), 'stile-'));
  // Chrome still writes into the profile when exiting; an error here would skip the
  // remaining cleanup steps and leave Chrome running.
  t.after(() => {
    try {
      fs.rmSync(profileData, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      /* the system cleans up tmp */
    }
  });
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
    {},
  );
  let wsUrl = null;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    wsUrl = /DevTools listening on (ws:\/\/\S+)/.exec(browser.log())?.[1];
    await sleep(100);
  }
  assert.ok(wsUrl, 'Chrome meldet keinen DevTools-Zugang');
  const b = await cdp(wsUrl);
  t.after(() => b.close());

  await b.tab('Runtime.enable');
  await b.tab('Page.enable');
  await b.tab('Page.addScriptToEvaluateOnNewDocument', {
    source: `
    window.__verstoesse = [];
    document.addEventListener('securitypolicyviolation', e =>
      window.__verstoesse.push(e.violatedDirective + ' ' + (e.sample || '') + ' @' + e.sourceFile + ':' + e.lineNumber));`,
  });
  await b.tab('Page.navigate', { url: `http://127.0.0.1:${port}/` });
  /** @param {string} expr @param {string} was */
  const until = async (expr, was) => {
    for (let i = 0; i < 100; i++) {
      if (await b.evaluate(expr).catch(() => false)) return;
      await sleep(100);
    }
    const condition = await b
      .evaluate(`JSON.stringify({ v: window.__verstoesse,
      lerr: document.getElementById('lerr')?.textContent, text: document.body.innerText.slice(0, 300) })`)
      .catch(e => e.message);
    assert.fail(`timeout: ${was} — ${condition}`);
  };
  // Only click once the bundle has wired up the button — under load the
  // form already stands there before the script at the end of the page has run.
  await until(`typeof document.getElementById('btn-login')?.onclick === 'function'`, 'Anmeldemaske');
  await b.evaluate(`document.getElementById('lu').value = ${JSON.stringify(NAME)};
    document.getElementById('lp').value = ${JSON.stringify(PASS)};
    document.getElementById('lc').value = ${JSON.stringify(restore)};
    document.getElementById('btn-login').click(); true`);
  await until(`/${NAME} \\(Administrator\\)/.test(document.body.innerText)`, 'angemeldet als Verwalter');
  const tabs = await b.evaluate(`[...document.querySelectorAll('.ntab[data-tab]')].map(x => x.dataset.tab)`);
  assert.ok(tabs.length >= 8, `nur ${tabs.length} Reiter`);
  for (const r of tabs) {
    await b.evaluate(`document.querySelector('.ntab[data-tab="${r}"]').click(); true`);
    await sleep(700);
  }
  // The set view builds the most markup at runtime.
  await b.evaluate(`document.querySelector('.ntab[data-tab="gallery"]').click(); true`);
  await until(`!!document.querySelector('[data-click="openModal"]')`, 'Set-Karte');
  await b.evaluate(`document.querySelector('[data-click="openModal"]').click(); true`);
  await until(`document.getElementById('m-tit').textContent.length > 0`, 'Set-Ansicht offen');
  await sleep(800);
  const s = await b.evaluate(`({
    violations: window.__verstoesse,
    remaining: [...document.querySelectorAll('[data-width],[data-width-px],[data-height-px],[data-color-hex],[data-fan]')]
      .map(e => e.outerHTML.slice(0, 80)).slice(0, 5),
    styleSet: document.querySelectorAll('[style]').length,
  })`);

  await t.test('no CSP violations', () => assert.deepEqual(s.violations, []));
  await t.test('every runtime value is applied', () => {
    assert.deepEqual(s.remaining, []);
    assert.ok(s.styleSet > 0, 'no element with a runtime value');
  });

  // Last, because a form going outside without form-action would leave the page.
  await t.test('form-action, base-uri and object-src take effect', async () => {
    assert.match(csp, /form-action 'self'/);
    // A form of the app (submit via Enter) and a download stay without a violation.
    await b.evaluate(`document.querySelector('form[data-submit="btn-gen-qr"]')?.requestSubmit(); true`);
    await b.evaluate(`document.getElementById('btn-cfg-export')?.click(); true`);
    await sleep(800);
    assert.deepEqual(await b.evaluate('window.__verstoesse'), [], 'form or download of the app violates the CSP');
    const verletzt = await b.evaluate(`new Promise(done => {
      const seen = new Set();
      document.addEventListener('securitypolicyviolation', e => seen.add(e.effectiveDirective));
      const basis = document.createElement('base'); basis.href = 'https://fremd.invalid/';
      document.head.appendChild(basis);
      // Trusted Types allow only own paths as script URLs; object-src 'none' blocks those too.
      const obj = document.createElement('object'); obj.data = '/locales/de.js';
      document.body.appendChild(obj);
      const f = document.createElement('form'); f.action = 'https://fremd.invalid/'; f.method = 'post';
      document.body.appendChild(f); f.submit();
      setTimeout(() => done([...seen].sort()), 1500);
    })`);
    assert.deepEqual(verletzt, ['base-uri', 'form-action', 'object-src']);
  });
});
