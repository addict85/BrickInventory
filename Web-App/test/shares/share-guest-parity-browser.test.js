/**
 * The guest's page is the owner's, minus what writes: per view and in the set dialog, the guest sees
 * exactly the controls the owner sees that read (search, filters, sorting, view switch, tiles, rows,
 * sections, links), in the same order; a view the share leaves out has no place in the bar nor in the
 * collection's switch.
 *
 * Counter-checks (measured 15.12.2026, each alone, bundle rebuilt, then reverted):
 *   A  in public/js/generic/read-only.js every select hidden as well → red: “the same reading controls …”
 *      (theme, sorting and the parts' filters missing on the guest's page)
 *   B  in views/shell/nav.html the wanted list's tab without data-share-view → red: “a view the share
 *      leaves out …” (Merkliste in the bar)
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

/** generic/connection.js writes() as the page applies it, from the bundle's own module. */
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
const PROBE = `(() => { const f = trustedTypes.createPolicy; trustedTypes.createPolicy = (_n, rules) => rules;
  try { ${writesProbe()} } finally { trustedTypes.createPolicy = f; } return true; })()`;

/**
 * The reading controls a user sees inside `root`, in document order: by id, else by action and
 * arguments, else by tag and text. The owner's writing controls and areas are not the guest's to have.
 * @param {string} root
 */
const controls =
  root => `[...document.querySelectorAll('${root} :is(button, a[href], input, select, summary, [data-click])')]
  .filter(e => e.checkVisibility() && !window.__writes(e) && !e.closest('[data-owner-only]'))
  .map(e => e.id ? '#' + e.id
    : e.dataset.click ? e.dataset.click + '(' + [e.dataset.arg, e.dataset.arg2, e.dataset.arg3].filter(x => x !== undefined).join(',') + ')'
    : e.tagName.toLowerCase() + ':' + e.textContent.trim().slice(0, 30))`;

/** A wanted row's key ends with its account; a guest's rows name none. @param {string[]} keys */
const sameAccount = keys => keys.map(k => k.replace(/^(openWantedDetail\(.*\|)\d*\)$/, '$1)'));

/** The owner's own in the set dialog, which reads but leads to writing: where things are kept, the price
 * alert, the dialog that edits purchases, and the description of an instruction to upload. */
const OWNER_DATA = new Set([
  'viewFromDialog(locations)',
  '#m-storage',
  '#m-alert-cond',
  'viewFromDialog(alerts)',
  'openAcqModal(10294-1)',
  '#instr-desc',
]);

const VIEWS = [
  ['#/sammlung', 'tab-gallery', `document.querySelectorAll('#gallery .sc').length === 4`],
  ['#/teile', 'tab-parts', `document.querySelectorAll('#parts-main .part-card').length > 0`],
  ['#/minifiguren', 'tab-minifigs', `document.querySelectorAll('#figs-list .tile-open').length > 0`],
  ['#/merkliste', 'tab-wanted', `!!document.querySelector('#mk-list .mk-row')`],
  ['#/finanzen', 'tab-finance', `!!document.querySelector('#fin-tbl table')`],
];

test("the guest's controls are the owner's that read", { concurrency: 1, timeout: 300_000 }, async t => {
  let owner = 0;
  const app = await startApp(t, {
    name: `gpa_${process.pid}`,
    holding: async (db, uid) => {
      owner = uid;
      await patternCollection(db, uid);
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await b.tab('Emulation.setUserAgentOverride', { userAgent: '', acceptLanguage: 'de-DE' });

  /** Every view's and the set dialog's controls on the page at hand. */
  const walk = async () => {
    await b.evaluate(PROBE);
    /** @type {Record<string, string[]>} */
    const seen = {};
    for (const [hash, tab, ready] of VIEWS) {
      await b.evaluate(`location.hash = '${hash}'; true`);
      await until(ready, hash);
      await settle();
      seen[tab] = sameAccount(await b.evaluate(controls(`#${tab}`)));
    }
    await b.evaluate(`location.hash = '#/sammlung'; true`);
    await until(VIEWS[0][2], 'sets again');
    await b.evaluate(`document.querySelector('#gallery .sc[data-arg="10294-1"] .tile-open').click(); true`);
    await until(
      `document.getElementById('set-modal').classList.contains('open') && !!document.querySelector('#m-det dl') && !document.querySelector('#m-det .skeleton-row')`,
      'set dialog',
    );
    await settle();
    seen['set-modal'] = (await b.evaluate(controls('#set-modal'))).filter(
      (/** @type {string} */ c) => !OWNER_DATA.has(c),
    );
    await b.evaluate(`document.querySelector('#set-modal [data-dialog-close]').click(); true`);
    return seen;
  };

  const ownerControls = await walk();

  await t.test('the same reading controls per view and in the set dialog', async () => {
    await asGuest(app, owner, {
      views: ['sets', 'parts', 'minifigs', 'wanted', 'finances'],
      prices: true,
      ready: VIEWS[0][2],
    });
    const guestControls = await walk();
    for (const area of Object.keys(ownerControls)) {
      assert.ok(ownerControls[area].length > 3, `${area}: only ${ownerControls[area].length} controls`);
      assert.deepEqual(guestControls[area], ownerControls[area], area);
    }
  });

  await t.test('a view the share leaves out has no place in the bar nor in the switch', async () => {
    await asGuest(app, owner, {
      views: ['sets', 'finances'],
      ready: VIEWS[0][2],
    });
    /** @param {string} sel */
    const visible = sel =>
      `[...document.querySelectorAll('${sel}')].filter(e => e.checkVisibility()).map(e => e.textContent.trim())`;
    assert.deepEqual(await b.evaluate(visible('nav .ntab')), ['Sammlung', 'Finanzen']);
    assert.deepEqual(await b.evaluate(visible('#tab-gallery .collection-choice button')), ['Sets']);
    // The owner has no instructions: that tile only shows from one on, for the owner and the guest alike.
    assert.deepEqual(await b.evaluate(visible('#tab-gallery .bstat-l')), ['Sets']);
  });
});
