/**
 * The globally set theme (global_settings.app_theme) must also apply BEFORE
 * login — on the login and startup screen.
 *
 * Counter-checks (measured 08.11.2026, each reverted):
 *   A  theme-boot.js: `sync();` removed → red “without a server value the cache
 *      applies immediately …” (no fetch)
 *   B  theme-boot.js: early `return;` removed in the branch `served` → red
 *      “a server-set value applies …” (fetch despite a server value)
 *   C  konto.js: applyTheme() returns null instead of __bimApplyTheme →
 *      red “applyTheme runs via the boot helper”
 *   D  routes/api/settingsGlobal.ts: forgetTheme() removed in the admin save
 *      → red “the server sets data-theme itself …” (brick instead of noppe)
 *   Deleted „GET /api/settings/theme ist ohne Login erreichbar“: covered by
 *   design-per-account-db.test.js; route put behind requireLogin → red there
 *   „ohne Anmeldung: die Vorgabe“.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');
const BOOT = fs.readFileSync(path.join(PUB, 'js', 'theme-boot.js'), 'utf8');

/** theme-boot.js in an empty window: server value in the <html>, cache, response of the server. */
function bootWindow({ server = '', cached = '', response = {} } = {}) {
  const jsdom = require(path.join(ROOT, 'node_modules', 'jsdom'));
  const attr = server ? ` data-theme="${server}"` : '';
  const dom = new jsdom.JSDOM(`<!doctype html><html${attr}><head></head><body></body></html>`, {
    runScripts: 'outside-only',
    url: 'http://localhost/',
  });
  const w = dom.window;
  /** @type {string[]} */
  const fetches = [];
  /** @type {Promise<unknown>} */
  let last = Promise.resolve();
  w.fetch = (/** @type {string} */ url) => {
    fetches.push(String(url));
    last = Promise.resolve({ ok: true, json: async () => response });
    return last;
  };
  if (cached) w.localStorage.setItem('bim_theme', cached);
  w.eval(BOOT);
  const responseFound = async () => {
    await last;
    for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  };
  return { w, fetches, responseFound, theme: () => w.document.documentElement.getAttribute('data-theme') };
}

// „GET /api/v2/settings/theme ist ohne Login erreichbar" stood here as an order in the
// source text; executed, design-per-account-db.test.js checks it („ohne Anmeldung: die Vorgabe").

test('without a server value the cache applies immediately, then the sync with the server', async () => {
  const b = bootWindow({ cached: 'brick', response: { success: true, theme: 'hochglanz' } });
  assert.equal(b.theme(), 'brick', 'The last known value must apply before any response');
  assert.deepEqual(b.fetches, ['/api/v2/settings/theme'], 'The boot script does not reconcile with the server');
  await b.responseFound();
  assert.equal(b.theme(), 'hochglanz', 'The server value is not applied');
  assert.equal(b.w.localStorage.getItem('bim_theme'), 'hochglanz', 'The server value does not land in the cache');
});

test('a server-set value applies, without sync and without a jump', async () => {
  const b = bootWindow({ server: 'noppe', cached: 'brick', response: { success: true, theme: 'hochglanz' } });
  await b.responseFound();
  assert.equal(b.theme(), 'noppe');
  assert.deepEqual(b.fetches, [], 'If the value is already in the HTML, every request is superfluous');
  assert.equal(b.w.localStorage.getItem('bim_theme'), 'noppe', 'The cache does not follow the server value');
});

test('applyTheme runs via the boot helper (cache stays current)', async t => {
  // After login showApp() sets the theme from the settings; without
  // the boot helper the cache would stay at the old theme.
  const { openUi, SIGNED_IN, waitFor } = require('./helpers/ui');
  const { w } = await openUi(
    {
      '/v2/settings/raw': {
        success: true,
        settings: { ...SIGNED_IN['/v2/settings/raw'].settings, app_theme: 'brick' },
      },
    },
    {
      before: win => {
        win.eval(BOOT);
      },
    },
  );
  t.after(() => w.close());
  await waitFor(() => w.document.documentElement.getAttribute('data-theme') === 'brick');
  assert.equal(
    w.document.documentElement.getAttribute('data-theme'),
    'brick',
    'applyTheme() does not set the design of the settings',
  );
  assert.equal(
    w.localStorage.getItem('bim_theme'),
    'brick',
    'applyTheme() does not update the cache — on the next load the old design flashes up',
  );
});

test('the server sets data-theme itself, and a design change applies immediately', async t => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://tester:test@localhost/cattest';
  process.env.SESSION_SECRET ??= 'test-secret-lang-genug-fuer-die-pruefung';
  const _req = require('./helpers/sources').buildAndRequire();
  const db = await require('./helpers/db').dataOrSkip(t, _req);
  if (!db) return;
  const { setGlobalSetting } = _req('src/settings/settings.js');
  const { forgetTheme } = _req('src/profile/indexHtml.js');
  const sendStartPage = (...a) =>
    _req('src/profile/http/startPage.js').sendStartPage(require('./helpers/sources').testServices().profile, ...a);
  const name = `theme_admin_${process.pid}`;
  await db.run('DELETE FROM users WHERE username = $1', [name]);
  const admin = (
    await db.get(
      `INSERT INTO users (username, password_hash, is_active, is_admin) VALUES ($1, 'x', true, true) RETURNING id`,
      [name],
    )
  ).id;
  await require('./helpers/admin').adminWithFactor(_req, admin);
  const prior = (await db.get(`SELECT value FROM global_settings WHERE key = 'app_theme'`))?.value ?? null;
  t.after(async () => {
    await db.run('DELETE FROM users WHERE id = $1', [admin]).catch(() => {});
    if (prior === null) await db.run(`DELETE FROM global_settings WHERE key = 'app_theme'`);
    else await setGlobalSetting('app_theme', prior);
    forgetTheme();
    await db.pool.end().catch(() => {});
  });
  await setGlobalSetting('app_theme', 'brick');
  forgetTheme();

  const startPage = async () => {
    let sent = '';
    await sendStartPage({
      type: () => ({
        send: b => {
          sent = b;
        },
      }),
      sendFile: () => {
        sent = 'DATEI';
      },
    });
    return /<html[^>]*\sdata-theme="([^"]+)"/.exec(sent)?.[1];
  };
  assert.equal(await startPage(), 'brick', 'The start page does not carry the design in the <html> tag');

  // Saved via the route: without discarding the cache the old theme would come
  // until expiry (THEME_TTL_MS).
  const { base } = require('./helpers/server').testServer(_req, {
    session: { userId: admin, username: name, isAdmin: true },
    t,
  });
  const r = await fetch(base + '/api/v2/settings/admin/theme', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ theme: 'noppe' }),
  });
  assert.equal(r.status, 200, await r.text());
  assert.equal(await startPage(), 'noppe', 'After saving the server still serves the old design');
});

/**
 * A theme whose tab bar may wrap makes the tabs narrower
 * UNCONDITIONALLY — not behind a media query.
 *
 * ── Counter-check (carried out, result in the commit) ──────────────────────────
 *   The two lines in themes/brick.css wrapped in @media again → red.
 */
