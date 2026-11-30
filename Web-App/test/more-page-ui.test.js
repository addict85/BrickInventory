/**
 * The main navigation as in the Android app: Sammlung, Finanzen, Katalog, Merkliste, Mehr. Every page
 * that has no target of its own opens from "More", and while it is open "More" is the marked target.
 * Real bundle in jsdom.
 *
 * Counter-checks (measured 29.11.2026, each on its own, bundle rebuilt):
 *   A  the build list back in the bar (class ntab-sub removed in index.html) → red: “the bar names
 *      the five targets …”
 *   B  the MORE line in markGroup (navigation.js) removed → red: “every entry on More opens …”
 *      (“More” not marked)
 *   C  `more: 'mehr'` removed from PATHS (router.js) → red: “#/mehr opens …”
 *   D  the admin group without admin-only → red: “the server group only for admins”
 *   E  in openComparison the "-1" variant no longer added → red: “price comparison and import …”;
 *      in importInto `menu.open = true` removed → red: same (import menu closed)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, SIGNED_IN, switchTab, tick } = require('./helpers/ui');

const ACCOUNT = admin => ({
  '/v2/auth/me': { success: true, loggedIn: true, user: { ...SIGNED_IN['/v2/auth/me'].user, is_admin: admin } },
});
const VIEW_DATA = {
  ...Object.fromEntries(
    [
      '/v2/vouchers',
      '/v2/alerts',
      '/v2/storage/locations',
      '/v2/storage',
      '/v2/trash',
      '/v2/settings/tokens',
      '/v2/settings/tls',
      '/v2/settings/household',
      '/v2/auth/profile',
      '/v2/auth/second-factor',
      '/v2/auth/passkeys',
    ].map(p => [p, { success: true }]),
  ),
  '/v2/admin/job-status': { success: true, job: { running: false } },
  '/v2/catalog/sets': { success: true, sets: [{ set_number: '75192-1' }] },
  '/v2/catalog/sets/75192-1': {
    success: true,
    set: {
      set_number: '75192-1',
      price_comparison_url: 'https://prices.example/?q=LEGO%2075192%20Millennium%20Falcon',
    },
  },
  '/v2/admin/jobs': { success: true, jobs: {}, schedules: {}, db: { csvCache: {}, blMapping: {} } },
  '/v2/admin/job-queue': {
    success: true,
    jobs: [],
    summary: [],
    job_process: { running: true },
    image_demand: 0,
    pauses: [],
  },
};

/** The targets the bar shows: the others are opened through the collection switch or "More". */
const barTargets = d =>
  [...d.querySelectorAll('nav .ntab:not(.ntab-sub):not(.ntab-collection)')].map(n =>
    n.querySelector('.tab-label').textContent.trim(),
  );

test('the bar names the five targets of the Android app in its order', async () => {
  /** @type {[string, string[]][]} */
  const cases = [
    ['de', ['Sammlung', 'Finanzen', 'Katalog', 'Merkliste', 'Mehr']],
    ['en', ['Collection', 'Finance', 'Catalogue', 'Wishlist', 'More']],
  ];
  for (const [language, expected] of cases) {
    const o = await openUi({}, { language });
    try {
      await o.waitFor(() => o.d.documentElement.lang === language);
      assert.deepEqual(barTargets(o.d), expected, language);
    } finally {
      o.w.close();
    }
  }
});

test('every entry on More opens its page, and More stays marked', async () => {
  const o = await openUi({ ...VIEW_DATA, ...ACCOUNT(true) });
  try {
    await o.settle();
    await switchTab(o.w, 'more');
    assert.ok(o.d.getElementById('tab-more').classList.contains('active'), 'More does not open');
    const items = [...o.d.querySelectorAll('#tab-more .more-item[data-arg]')];
    assert.equal(items.length, 12, `${items.length} entries instead of twelve`);
    const more = o.d.querySelector('.ntab[data-tab="more"]');
    const error = [];
    for (const item of items) {
      await switchTab(o.w, 'more');
      item.click();
      await tick(50);
      await o.settle();
      const name = item.dataset.arg;
      const active = [...o.d.querySelectorAll('.tab.active')].map(t => t.id);
      if (active.join() !== `tab-${name}`) error.push(`${name}: open is ${active.join(', ') || 'nothing'}`);
      if (!more.classList.contains('group-active') || more.getAttribute('aria-current') !== 'page')
        error.push(`${name}: More not marked`);
    }
    assert.deepEqual(error, []);
    // Back in the collection, More gives the mark back.
    await switchTab(o.w, 'gallery');
    assert.equal(more.classList.contains('group-active'), false);
  } finally {
    o.w.close();
  }
});

test('#/mehr opens the page More', async () => {
  const o = await openUi();
  try {
    await o.settle();
    o.w.location.hash = '#/mehr';
    await o.waitFor(() => o.d.getElementById('tab-more').classList.contains('active'));
    assert.equal(o.d.querySelector('.ntab.active')?.dataset.tab, 'more');
  } finally {
    o.w.close();
  }
});

test('the server group only for admins', async () => {
  for (const admin of [false, true]) {
    const o = await openUi(ACCOUNT(admin));
    try {
      await o.settle();
      const group = o.d.getElementById('more-gr-admin').closest('section');
      assert.equal(group.style.display !== 'none', admin, `admin=${admin}`);
    } finally {
      o.w.close();
    }
  }
});

test('price comparison and import lead where the app leads', async () => {
  const o = await openUi(VIEW_DATA);
  try {
    await o.settle();
    const opened = [];
    o.w.open = url => opened.push(url);
    o.d.querySelector('#tab-more [data-arg="comparison"]').click();
    await o.settle();
    // The server's address, by number as printed on the box and by name through the catalog.
    for (const query of ['75192', 'Falcon']) {
      o.d.getElementById('comparison-query').value = query;
      o.d.getElementById('btn-comparison').click();
      await o.settle();
    }
    const want = 'https://prices.example/?q=LEGO%2075192%20Millennium%20Falcon';
    assert.deepEqual(opened, [want, want]);
    o.d.querySelector('#tab-more [data-arg="data"]').click();
    o.d.querySelector('#tab-data [data-click="importInto"][data-arg="parts"]').click();
    await o.settle();
    assert.ok(o.d.getElementById('tab-parts').classList.contains('active'), 'parts page not open');
    assert.equal(o.d.querySelector('#tab-parts details.import-menu').open, true, 'import menu closed');
  } finally {
    o.w.close();
  }
});
