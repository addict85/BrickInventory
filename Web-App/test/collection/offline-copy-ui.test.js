/**
 * A list the service worker answered from its copy (X-Offline-Copy: 1) is shown, but the page counts as
 * offline: the band says why, and the writing controls are locked and point at it. Signing in again drops
 * the copy. Real bundle in jsdom; the worker's side is in test/session/offline-start-db.test.js.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  in api-raw.js the x-offline-copy branch removed → red: “a list from the copy shows, writes locked”
 *      (receiveResponse() keeps the page online)
 * Counter-checks (measured 26.12.2026, each alone):
 *   C  in api.js inCache() without workerKeeps() → red: “a list the worker keeps is not stored a second time”
 *   D  in api.js WORKER_LISTS also with '/v2/finance/pnl' → red: same test (“… stays with the tab”)
 * Counter-checks (planned, verify in test phase):
 *   B  in session.js clearOfflineData() not called in enterAfterLogin() → red: “signing in drops the copy”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

/** The bundle from main.js, plus apiRaw on window.__offline: the test asks once the page has settled. */
function buildBundle() {
  const esbuild = require(path.join(ROOT, 'node_modules', 'esbuild'));
  const target = path.join(os.tmpdir(), `offline-copy-${process.pid}.js`);
  esbuild.buildSync({
    stdin: {
      contents:
        "import './main.js';\nimport { apiRaw } from './generic/api-raw.js';\nimport { api } from './generic/api.js';\nwindow.__offline = { apiRaw, api };\n",
      resolveDir: path.join(ROOT, 'public', 'js'),
      loader: 'js',
      sourcefile: 'offline-copy-entry.js',
    },
    bundle: true,
    loader: { '.html': 'text' },
    format: 'iife',
    charset: 'utf8',
    outfile: target,
    logLevel: 'error',
  });
  return target;
}

const BUNDLE_FILE = buildBundle();
process.env.TEST_BUNDLE = BUNDLE_FILE;
const { openUi, waitFor } = require('../helpers/ui');
test.after(() => fs.rmSync(BUNDLE_FILE, { force: true }));

test('a list from the copy shows, writes locked', async () => {
  const o = await openUi();
  try {
    await o.settle();
    const band = o.d.getElementById('offline-band');
    assert.equal(band.hidden, true, 'online at the start');
    // From here the worker answers from its copy: the network is gone.
    o.w.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: (/** @type {string} */ n) => (n.toLowerCase() === 'x-offline-copy' ? '1' : 'application/json') },
      json: async () => ({
        success: true,
        total: 0,
        themes: /** @type {unknown[]} */ ([]),
        sets: /** @type {unknown[]} */ ([]),
      }),
    });
    const res = await o.w.__offline.apiRaw('GET', '/v2/sets');
    assert.equal(res.ok, true, 'the copy is readable');
    assert.ok(await waitFor(() => !band.hidden), 'the offline band says why');
    assert.match(band.textContent, /gesperrt/);
    // A <button> is locked by `disabled`; aria-disabled is only for elements without it (connection.js).
    const add = /** @type {HTMLButtonElement} */ (
      o.d.querySelector('#tab-gallery [data-click="openCapture"][data-arg="set"]')
    );
    assert.equal(add.disabled, true, 'adding is locked');
    assert.ok((add.getAttribute('aria-describedby') || '').split(/\s+/).includes('offline-band'), 'the lock names why');
  } finally {
    o.w.close();
  }
});

test('a list the worker keeps is not stored a second time', async () => {
  for (const controlled of [false, true]) {
    const o = await openUi(
      { '/v2/finance/pnl': { success: true } },
      {
        before: w =>
          Object.defineProperty(w.navigator, 'serviceWorker', {
            configurable: true,
            value: { controller: controlled ? {} : null, addEventListener() {}, register: async () => ({}) },
          }),
      },
    );
    try {
      await o.settle();
      const stored = () => Object.keys(o.w.sessionStorage).filter(k => /^bim_api:\/v2\/sets\?/.test(k));
      const asked = () => o.calls.some(c => /\/api\/v2\/sets\?/.test(c.url));
      assert.ok(await waitFor(asked), 'the gallery loads');
      if (!controlled) assert.ok(await waitFor(() => stored().length > 0), 'without a worker the tab keeps the list');
      else assert.deepEqual(stored(), [], 'the list is stored beside the worker’s copy');
      await o.w.__offline.api('GET', '/v2/finance/pnl');
      assert.ok(
        await waitFor(() => Object.keys(o.w.sessionStorage).includes('bim_api:/v2/finance/pnl')),
        'a figure the worker does not keep stays with the tab',
      );
    } finally {
      o.w.close();
    }
  }
});

test('signing in drops the copy', async () => {
  /** @type {string[]} */
  const dropped = [];
  const o = await openUi(
    {},
    {
      loggedIn: false,
      before: w => {
        w.caches = { delete: async (/** @type {string} */ name) => dropped.push(name) > 0 };
      },
    },
  );
  try {
    await waitFor(() => typeof o.d.getElementById('btn-login')?.onclick === 'function');
    o.d.getElementById('lu').value = 'anna';
    o.d.getElementById('lp').value = 'Geheim-Passwort-1';
    o.d.getElementById('btn-login').click();
    assert.ok(await waitFor(() => dropped.includes('bim-data')), `dropped: ${dropped.join(', ') || 'nothing'}`);
  } finally {
    o.w.close();
  }
});
