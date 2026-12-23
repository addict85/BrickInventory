/**
 * The guest walks every shared view and opens every dialog the owner's page has for it (set, part,
 * figure, wanted set, the zoom), on a collection where each view shows something. Nowhere a control that
 * writes (generic/connection.js writes(): what offline would lock) or an owner's area ([data-owner-only])
 * shows, also not one the owner's code draws later; the page asks the server for nothing but the guest
 * routes, files and images, and the whole walk stays far inside the share's request budget.
 *
 * Counter-checks (measured 15.12.2026, each alone, bundle rebuilt, then reverted):
 *   A  in public/share.css without the rule for [data-owner-only] → red: “every view and dialog reads
 *      only” (the owner's areas show; their writing buttons alone read-only.js hides anyway)
 *   C  in public/js/guest-app.js startGuestApp() without enforceReadOnly() → red: “a writing control the
 *      owner's code draws later is hidden as well”
 *   D  in public/js/generic/guest-api.js the price history mapped to the owner's /v2/sets/…/price-history
 *      → red: “only guest routes …” (a request to the owner's route)
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');
const { asGuest } = require('../helpers/guest');

const ROOT = path.join(__dirname, '..', '..');

/** The rule of generic/connection.js as the page itself applies it, from the bundle's own module. */
function writesProbe() {
  const esbuild = require(path.join(ROOT, 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({
    stdin: {
      contents: "import { writes } from './generic/connection.js'; window.__writes = writes;",
      resolveDir: path.join(ROOT, 'public', 'js'),
      loader: 'js',
    },
    bundle: true,
    format: 'iife',
    write: false,
    logLevel: 'error',
  });
  return out.outputFiles[0].text;
}

/** Every control a user can see that writes, and every owner's area that shows. */
const OFFENDERS = `[...document.querySelectorAll('body *')].filter(e => e.checkVisibility()
  && (window.__writes(e) || e.matches('[data-owner-only]')))
  .map(e => (e.id ? '#' + e.id : e.tagName.toLowerCase()) + ' ' + (e.dataset.click || e.dataset.change || '') + ' ' + e.textContent.trim().slice(0, 40))`;

test('the guest reads every view and dialog, and writes nowhere', { concurrency: 1, timeout: 300_000 }, async t => {
  let owner = 0;
  const app = await startApp(t, {
    name: `gro_${process.pid}`,
    holding: async (db, uid) => {
      owner = uid;
      await patternCollection(db, uid);
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle, port } = app;
  await b.tab('Emulation.setUserAgentOverride', { userAgent: '', acceptLanguage: 'de-DE' });
  const origin = `http://127.0.0.1:${port}`;
  /** @type {string[]} */
  const requests = [];
  b.listener.push(d => {
    if (d.method !== 'Network.requestWillBeSent') return;
    const { method, url } = d.params.request;
    if (url.startsWith(origin)) requests.push(`${method} ${url.slice(origin.length)}`);
  });
  await asGuest(app, owner, {
    views: ['sets', 'parts', 'minifigs', 'wanted', 'finances'],
    prices: true,
    ready: `document.querySelectorAll('#gallery .sc').length === 4`,
  });
  // The probe's copy of the modules may not register a second Trusted Types policy; it renders nothing.
  await b.evaluate(`(() => { const f = trustedTypes.createPolicy;
    trustedTypes.createPolicy = (_n, rules) => rules;
    try { ${writesProbe()} } finally { trustedTypes.createPolicy = f; } return true; })()`);

  /** Opens the address, waits for `ready`, and lists what writes.
   * @param {string} hash
   * @param {string} ready
   */
  const view = async (hash, ready) => {
    await b.evaluate(`location.hash = '${hash}'; true`);
    await until(ready, hash);
    await settle();
    return b.evaluate(OFFENDERS);
  };
  /** Clicks `selector`, waits for the dialog to show its content, lists what writes, closes it.
   * @param {string} selector
   * @param {string} id
   * @param {string} ready
   */
  const dialog = async (selector, id, ready) => {
    await b.evaluate(`document.querySelector(${JSON.stringify(selector)}).click(); true`);
    await until(`document.getElementById('${id}').classList.contains('open') && (${ready})`, `${id} open`);
    await settle();
    const found = await b.evaluate(OFFENDERS);
    await b.evaluate(`document.querySelector('#${id} [data-dialog-close]').click(); true`);
    await until(`!document.getElementById('${id}').classList.contains('open')`, `${id} closed`);
    return found.map((/** @type {string} */ f) => `${id}: ${f}`);
  };

  await t.test('every view and dialog reads only', async () => {
    const found = [
      ...(await view('#/sammlung', `document.querySelectorAll('#gallery .sc').length === 4`)),
      ...(await dialog(
        '#gallery .sc[data-arg="10294-1"] .tile-open',
        'set-modal',
        `!!document.querySelector('#m-det dl') && !document.querySelector('#m-det .skeleton-row')`,
      )),
      ...(await view('#/teile', `document.querySelectorAll('#parts-main .part-card').length > 0`)),
      ...(await dialog(
        '#parts-main .part-card .tile-open',
        'setitem-modal',
        `!!document.querySelector('#setitem-body .sp-table')`,
      )),
      ...(await dialog(
        '#manual-parts-list .man-tile .tile-open',
        'setitem-modal',
        `!!document.querySelector('#setitem-body dl, #setitem-body .dr')`,
      )),
      ...(await view(
        '#/minifiguren',
        `document.querySelectorAll('#figs-list .tile-open, #manual-figs-list .man-tile').length > 1`,
      )),
      ...(await dialog(
        '#figs-list .tile-open',
        'setitem-modal',
        `!!document.querySelector('#setitem-body .sp-table')`,
      )),
      ...(await view('#/merkliste', `!!document.querySelector('#mk-list .mk-row')`)),
      ...(await dialog('#mk-list .mk-row', 'mk-detail-modal', `!document.querySelector('#mk-m-det .pending-value')`)),
      ...(await view('#/finanzen', `!!document.querySelector('#fin-tbl table')`)),
      ...(await dialog(
        '#fin-tbl tr[data-click="openModal"] .row-open',
        'set-modal',
        `!!document.querySelector('#m-det dl')`,
      )),
    ];
    assert.deepEqual(found, []);
  });

  await t.test('a writing control the owner’s code draws later is hidden as well', async () => {
    const shown = await b.evaluate(`new Promise(r => {
      const el = document.createElement('button');
      el.dataset.click = 'delSet';
      el.textContent = 'Löschen';
      document.getElementById('fin-tbl').append(el);
      requestAnimationFrame(() => requestAnimationFrame(() => r(el.checkVisibility())));
    })`);
    assert.equal(shown, false);
  });

  await t.test('only guest routes, files and images, far inside the budget', async () => {
    const api = requests.filter(r => /^\w+ \/api\/v2\/share\//.test(r));
    const other = requests.filter(
      r =>
        !/^GET \/api\/v2\/share\//.test(r) &&
        !/^POST \/api\/v2\/share\/(open|confirm)$/.test(r) &&
        // The installation's design, before anything else (js/theme-boot.js): no account behind it.
        r !== 'GET /api/v2/settings/theme' &&
        // Images of a foreign host come through the image proxy, as for the owner (under the share proof).
        !r.startsWith('GET /api/v2/img-proxy?') &&
        // The parts' stylesheets lie under css/ (scripts/split-styles.js).
        !/^GET \/(share|favicon\.svg|(js|css|locales|vendor|themes|assets|images|icons)\/|[\w.-]+\.css)/.test(r),
    );
    assert.deepEqual(other, []);
    const { GUEST_BUDGET } = require('../helpers/sources').buildAndRequire()('src/shares/guestBudget.js');
    assert.ok(api.length < GUEST_BUDGET / 4, `${api.length} API requests for one walk through everything`);
  });
});
