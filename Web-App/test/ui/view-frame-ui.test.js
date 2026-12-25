/**
 * One frame for every view (generic/page-head.js, components/view-frame.js), in jsdom: each page carries
 * the same head (title with its icon slot, subtitle), each list that cannot load shows the error state
 * with «Erneut versuchen», the button loads again, and an empty answer shows the empty state.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  drawPageHeads() dropped from prepare() in generic/templates.js → red: “every page has the same head”
 * Counter-checks (planned, verify in test phase):
 *   B  alerts.js back to `if (!d?.success) return;` → red: “a list that cannot load …” (alerts: no error state)
 *   C  loadAlertOverview missing from registerActions() in alerts.js → red: “… the button loads again”
 *      (alerts stays in its error state)
 *   D  renderShares() in shares.js back to a plain <p class="text-mut"> → red: “an empty answer shows the
 *      empty state” (shares)
 *   E  frameFailed() returning false for a 500 → red: “a list that cannot load …” (every view)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, view } = require('../helpers/ui');

const FAILED = { $status: 500, success: false, error: 'Datenbank weg', code: 'internal' };

/** View → how it opens, its list, and the request that fills the list with its empty answer. */
const LISTS = {
  gallery: {
    open: 'tab',
    list: '#gallery',
    path: '/v2/sets',
    empty: { success: true, sets: /** @type {unknown[]} */ ([]), count: 0, total: 0 },
  },
  parts: {
    open: 'tab',
    list: '#parts-main',
    path: '/v2/parts',
    empty: { success: true, parts: /** @type {unknown[]} */ ([]), total: 0 },
  },
  minifigs: {
    open: 'tab',
    list: '#figs-list',
    path: '/v2/minifigs',
    empty: { success: true, figs: /** @type {unknown[]} */ ([]), total: 0 },
  },
  wanted: {
    open: 'tab',
    list: '#mk-list',
    path: '/v2/wanted',
    empty: { success: true, item: /** @type {unknown[]} */ ([]) },
  },
  catalog: {
    open: 'tab',
    list: '#catalog-grid',
    path: '/v2/catalog/sets',
    empty: { success: true, sets: /** @type {unknown[]} */ ([]), total: 0 },
  },
  alerts: {
    open: 'view',
    list: '#alerts-list',
    path: '/v2/alerts',
    empty: { success: true, alerts: /** @type {unknown[]} */ ([]) },
  },
  locations: {
    open: 'view',
    list: '#storage-list',
    path: '/v2/storage/locations',
    empty: { success: true, locations: /** @type {unknown[]} */ ([]) },
  },
  trash: {
    open: 'view',
    list: '#trash-list',
    path: '/v2/trash',
    empty: { success: true, entries: /** @type {unknown[]} */ ([]) },
  },
  shares: {
    open: 'view',
    list: '#shares-list',
    path: '/v2/shares',
    empty: { success: true, shares: /** @type {unknown[]} */ ([]), mail_ready: true },
  },
  vouchers: {
    open: 'view',
    list: '#vouchers-list',
    path: '/v2/vouchers',
    empty: { success: true, vouchers: /** @type {unknown[]} */ ([]) },
  },
};
/** Pages with a head and no list of their own here. */
const HEADS = ['finance', 'partslist', 'more', 'profile', 'household', 'data', 'comparison', 'app'];
const TABS = new Set(['gallery', 'parts', 'minifigs', 'wanted', 'catalog', 'finance', 'partslist', 'more']);

/** @param {import('../helpers/ui').UiWindow} w @param {string} name */
async function open(w, name) {
  if (TABS.has(name)) await switchTab(w, name);
  else await view(w, name);
}

test('every page has the same head', async () => {
  const o = await openUi({});
  try {
    for (const name of [...Object.keys(LISTS), ...HEADS]) {
      await open(o.w, name);
      const tab = `#tab-${name}`;
      assert.ok(await o.waitFor(() => o.d.querySelector(`${tab} .ph h1.ptitle`)), `${name}: a head`);
      const head = o.d.querySelector(`${tab} .ph`);
      assert.ok(head.querySelector('h1.ptitle > .ptitle-icon'), `${name}: the title's icon slot`);
      assert.ok(head.querySelector('h1.ptitle').textContent.trim(), `${name}: the title says something`);
      assert.ok(head.querySelector('.ptitle-sub')?.textContent.trim(), `${name}: a subtitle`);
      assert.equal(o.d.querySelectorAll(`${tab} [data-page-head]`).length, 0, `${name}: the head was drawn`);
    }
  } finally {
    o.w.close();
  }
});

test('a list that cannot load shows the error state, and the button loads again', async () => {
  let fail = true;
  /** @type {Record<string, unknown>} */
  const answers = {};
  for (const l of Object.values(LISTS)) answers[l.path] = () => (fail ? FAILED : l.empty);
  const o = await openUi(answers);
  try {
    for (const [name, l] of Object.entries(LISTS)) {
      fail = true;
      await open(o.w, name);
      assert.ok(
        await o.waitFor(() => o.d.querySelector(`${l.list} .error-state[role="alert"] [data-click]`)),
        `${name}: no error state in ${l.list}`,
      );
      fail = false;
      /** @type {HTMLElement} */ (o.d.querySelector(`${l.list} .error-state [data-click]`)).click();
      assert.ok(
        await o.waitFor(() => !o.d.querySelector(`${l.list} .error-state`)),
        `${name}: «try again» did not load again`,
      );
    }
  } finally {
    o.w.close();
  }
});

test('an empty answer shows the empty state', async () => {
  /** @type {Record<string, unknown>} */
  const answers = {};
  for (const l of Object.values(LISTS)) answers[l.path] = l.empty;
  const o = await openUi(answers);
  try {
    for (const [name, l] of Object.entries(LISTS)) {
      await open(o.w, name);
      // The parts and minifigures share one empty state for both of their lists, beside the list.
      const where = name === 'parts' ? '#tab-parts' : name === 'minifigs' ? '#tab-minifigs' : l.list;
      assert.ok(
        await o.waitFor(() => o.d.querySelector(`${where} .empty-state:not(.error-state)`)),
        `${name}: no empty state in ${where}`,
      );
    }
  } finally {
    o.w.close();
  }
});
