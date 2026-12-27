/**
 * The catalog view (public/js/views/catalog/catalog.js) as a real module in jsdom: page blocks over the whole result,
 * the year filter, and a drag across the year bar that loads the target, not the way there.
 *
 * Counter-checks (seen red, each alone):
 *   A  catalog.js no longer sets year_from → red “catalog frontend …” (“request with year_from=2027”)
 *   B  the rest period `pagesState.loadTimer = setTimeout(loadNow, 150)` (catalog-pages.js) replaced by `loadNow()` → red
 *      “a drag across the bar …” (48 pages on one fast drag)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { moduleWindow } = require('../helpers/bundle');
const { sleep } = require('../helpers/time');

const HTML = fs.readFileSync(path.join(__dirname, '..', '..', 'dist', 'public', 'index.html'), 'utf8');

/** A catalog set per (year, k).
 * @param {string} nr
 * @param {number} year
 */
const set = (nr, year, parts = 100) => ({
  set_number: nr,
  name: `Set ${nr}`,
  year,
  theme_id: 1,
  theme_name: 'Star Wars',
  num_parts: parts,
  image_url: '',
  owned: false,
  owned_quantity: 0,
});

/**
 * The catalog module against a mini backend with the server's semantics.
 * @param {any[]} data @param {(w: any) => void} [before]
 */
function catalogWindow(data, before) {
  /** @type {string[]} */
  const requests = [];
  /** @param {string} url */
  const answer = url => {
    requests.push(url);
    const query = new URLSearchParams(url.split('?')[1] ?? '');
    if (url.startsWith('/v2/catalog/meta')) {
      /** @type {Record<string, number>} */
      const counts = {};
      for (const s of data) counts[s.year] = (counts[s.year] || 0) + 1;
      return {
        success: true,
        themes: [{ id: 1, name: 'Star Wars', set_count: data.length }],
        year_min: 2000,
        year_max: 2027,
        year_counts: Object.entries(counts).map(([y, n]) => ({ year: +y, n })),
      };
    }
    if (url.startsWith('/v2/catalog/sets?')) {
      let rows = data.slice();
      const from = query.get('year_from');
      const to = query.get('year_to');
      if (from) rows = rows.filter(s => s.year >= parseInt(from, 10));
      if (to) rows = rows.filter(s => s.year <= parseInt(to, 10));
      const limit = parseInt(query.get('limit') || '60', 10);
      const page = parseInt(query.get('page') || '1', 10);
      return {
        success: true,
        total: rows.length,
        page,
        pages: Math.max(1, Math.ceil(rows.length / limit)),
        sets: rows.slice((page - 1) * limit, page * limit),
      };
    }
    if (url.startsWith('/v2/catalog/year-distribution')) return { success: true, years: /** @type {unknown[]} */ ([]) };
    return { success: false, error: `unknown: ${url}` };
  };
  const w = moduleWindow(
    { catalog: 'views/catalog/catalog.js' },
    {
      html: HTML,
      fetch: answer,
      before: win => {
        win.console.warn = () => {};
        // jsdom has no IntersectionObserver and no scrollIntoView; the catalog loads by scroll position.
        win.IntersectionObserver = class {
          observe() {}
          unobserve() {}
          disconnect() {}
        };
        win.Element.prototype.scrollIntoView = () => {};
        // jsdom draws nothing, so no element has a box; the catalog loads only while its grid is drawn.
        win.Element.prototype.getClientRects = function () {
          return [this.getBoundingClientRect()];
        };
        before?.(win);
      },
    },
  );
  w.document.getElementById('app').hidden = false;
  return { w, requests };
}

test('catalog frontend: page blocks over the whole result, year filter', async () => {
  const data = [];
  for (let y = 2000; y <= 2026; y++) for (let k = 0; k < 3; k++) data.push(set(`${y}${k}-1`, y));
  for (let k = 0; k < 4; k++) data.push(set(`900${k}-1`, 2027, 500));
  const { w, requests } = catalogWindow(data);
  const lastSetsReq = () => requests.filter(u => u.includes('/catalog/sets?')).pop() ?? '';
  const blocks = () => w.document.querySelectorAll('#catalog-grid .cat-page').length;
  const tiles = () => w.document.querySelectorAll('#catalog-grid .sc:not(.cat-page-ph)').length;
  const placeholders = () => w.document.querySelectorAll('#catalog-grid .cat-page-ph').length;
  /** @param {string} id @param {string} value */
  const choose = async (id, value) => {
    const el = w.document.getElementById(id);
    el.value = value;
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
    await sleep(300);
  };

  w.__modules.catalog.initCatalog();
  await sleep(300);
  assert.doesNotMatch(lastSetsReq(), /[?&]year_(from|to)=/, 'the first request filters by year');
  assert.equal(blocks(), 2, '85 sets are two page blocks');
  // jsdom has no layout: every block counts as visible, so everything is loaded.
  assert.equal(tiles(), 85);
  assert.equal(placeholders(), 0);

  // A loaded page is not fetched again on the next scroll step.
  const before = requests.length;
  w.dispatchEvent(new w.Event('scroll'));
  await sleep(300);
  assert.equal(requests.length, before, 'a loaded page was fetched again');

  const from = w.document.getElementById('cat-year-from');
  if (![...from.options].some(o => o.value === '2027')) from.add(new w.Option('2027', '2027'));
  await choose('cat-year-from', '2027');
  assert.match(lastSetsReq(), /year_from=2027/);
  assert.equal(tiles(), 4, 'only the four sets of 2027');
  assert.equal(blocks(), 1);
  await choose('cat-year-from', '');
  assert.doesNotMatch(lastSetsReq(), /[?&]year_(from|to)=/, 'without a filter everything again');
  w.close();
});

const BLOCK_HEIGHT = 900;
const PAGES = 50;

/** Drags across the whole bar in `steps` scroll events, `stepMs` apart; returns the pages fetched on the way.
 * @param {number} steps
 * @param {number} stepMs
 */
async function drag(steps, stepMs) {
  const data = [];
  for (let i = 0; i < PAGES * 60; i++) data.push(set(`${i}-1`, 2000 + (i % 27)));
  let scrollY = 0;
  const { w, requests } = catalogWindow(data, win => {
    Object.defineProperty(win, 'scrollY', { get: () => scrollY, configurable: true });
    Object.defineProperty(win, 'innerHeight', { get: () => 800, configurable: true });
    // Real block positions instead of jsdom's zeros, otherwise every block counts as visible.
    win.Element.prototype.getBoundingClientRect = function () {
      const n = parseInt(this.dataset?.page ?? '', 10);
      if (!n) return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
      const top = (n - 1) * BLOCK_HEIGHT - scrollY;
      return { top, bottom: top + BLOCK_HEIGHT, left: 0, right: 0, width: 0, height: BLOCK_HEIGHT };
    };
  });
  const pages = () => requests.filter(u => u.includes('/catalog/sets?')).map(u => /[?&]page=(\d+)/.exec(u)?.[1]);
  w.__modules.catalog.initCatalog();
  await sleep(300);
  const setup = pages().length;
  for (let i = 0; i < steps; i++) {
    scrollY = Math.round((i / (steps - 1)) * (PAGES * BLOCK_HEIGHT - 800));
    w.dispatchEvent(new w.Event('scroll'));
    await sleep(stepMs);
  }
  await sleep(400);
  const fetched = pages().slice(setup).map(Number);
  w.close();
  return { setup, fetched };
}

test('catalog: a drag across the bar loads the target, not the way there', async () => {
  const fast = await drag(40, 15);
  // Slower than the rest period: every step may load what it shows.
  const slow = await drag(30, 200);
  assert.ok(fast.setup >= 1, 'the setup fetched no page — the bench runs empty');
  assert.ok(slow.fetched.length >= 20, `the slow drag fetched only ${slow.fetched.length} pages`);
  assert.ok(fast.fetched.length <= 10, `one fast drag fetched ${fast.fetched.length} pages: ${fast.fetched}`);
  assert.ok(fast.fetched.includes(PAGES), `the target page ${PAGES} never arrived: ${fast.fetched}`);
});
