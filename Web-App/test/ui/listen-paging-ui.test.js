/**
 * Page-wise loading of gallery, parts list and minifigures in jsdom:
 * which requests the UI makes, when it rebuilds and how it
 * appends follow-up pages. Filtering and sorting live on the server; the
 * UI only draws what it delivers.
 *
 * Counter-checks (05.11.2026, each on its own, bundle rebuilt):
 *   A  parts.js appendParts without the branch `last.color === g.color`
 *      → “parts list: a color group runs across the page boundary” red (two headings; re-measured 22.12.2026)
 *   B  collection.js gsort listener removed → “gallery: search, sorting …” red
 *   C  parts.js `with_sets` always set → “parts list: in_sets only in the table” red
 *   D  collection.js renderGallery with `list.filter(s => s.name.includes(q))`
 *      → “gallery: shows what the server delivers” red
 *   E  minifigs.js p.set('source', 'set') removed → “minifigures: source …” red
 *   F  parts.js setColorFilter without loadPartsData() → “parts list: color filter …” red
 *   G  minifigs.js loadMinifigsMore without appendFigs(batch) → “minifigures: follow-up page …” red
 *
 * Counter-checks (20.12.2026, intended):
 *   H  byKeyset() always false in collection.js → red: “gallery: first page by cursor …” (page=1)
 *   I  the follow-up page again with `page + 1` under a keyset sort → red: same place (no cursor c2)
 *   J  loadStats() back at the end of every loadGallery() → red: “gallery: the metrics follow …”
 *      (a stats request per search)
 *   K  loadGuard().start() without controller.abort() → red: “gallery: a newer search aborts …”
 *
 * Counter-checks (22.12.2026, measured):
 *   M  manualQuery() without setPartSearch() → red: “parts list: search loads both lists …” (no search_also)
 *
 * Counter-checks (26.12.2026, measured):
 *   L  setPartSearch() replaces the typed text by the translation again → red: “parts list: search loads both
 *      lists …” ('brick 2 x 4 tile' instead of 'Stein 2 x 4 Fliese'; an own German name was never found)
 *   Q  fetchManualParts() without the loop → red: “manual parts: a stock above the server's limit …”
 *
 * Counter-checks (planned, verify in test phase):
 *   N  partsParams() back to `page`/`page_size` → red: “parts list: pages after the cursor …”
 *   O  loadPartsPage() without `partsState.cursor = d.next_cursor` → red: “parts list: a color group runs …”
 *      (the second page never asked)
 *   P  figParams() back to `page` → red: “minifigures: source and page size …” and “… follow-up page …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab } = require('../helpers/ui');

/** @param {string} url */
const query = url => new URL(url, 'http://x').searchParams;
/** @param {string} nr @param {string} name */
const set = (nr, name) => ({ set_number: nr, name, quantity: 1 });
/** @param {string} nr @param {string} name */
const part = (nr, name, color = 'Red') => ({
  part_number: nr,
  part_name: name,
  color_id: 5,
  color_name: color,
  total_quantity: 1,
  image_url: `https://cdn.rebrickable.com/media/parts/${nr}.jpg`,
});
/** @param {import('../helpers/ui').UiCall[]} calls @param {string} path */
const callsTo = (calls, path) => calls.filter(a => a.url.includes(`/api${path}?`)).map(a => query(a.url));

test('gallery: first page by cursor, the follow-up page after it is appended', async () => {
  const first = Array.from({ length: 60 }, (_, i) => set(`${1000 + i}-1`, `Set ${i}`));
  const { w, d, waitFor, calls } = await openUi({
    '/v2/sets': (/** @type {string} */ url) =>
      query(url).get('cursor') === 'c2'
        ? {
            success: true,
            sets: [set('9999-1', 'Folge-Set')],
            count: 1,
            total: 61,
            next_cursor: /** @type {string | null} */ (null),
          }
        : { success: true, sets: first, count: 60, total: 61, next_cursor: 'c2' },
  });
  try {
    const tile = () => d.querySelector('#gallery .sgrid > *');
    assert.ok(await waitFor(() => tile()));
    const firstTile = tile();
    assert.ok(await waitFor(() => /Folge-Set/.test(d.getElementById('gallery').textContent)));
    const [p1, p2] = callsTo(calls, '/v2/sets');
    assert.equal(p1.get('cursor'), '');
    assert.equal(p1.get('page'), null);
    assert.equal(p1.get('page_size'), '60');
    assert.equal(p2.get('cursor'), 'c2');
    assert.equal(p2.get('page'), null);
    assert.equal(tile(), firstTile, 'the first page was rebuilt instead of extended');
    assert.equal(d.querySelectorAll('#gallery .sgrid > *').length, 61);
    assert.equal(callsTo(calls, '/v2/sets').length, 2, 'no request after the last cursor');
    assert.ok(
      d.getElementById('gallery-sentinel') &&
        !d.getElementById('gallery').contains(d.getElementById('gallery-sentinel')),
      'the sentinel is next to #gallery',
    );
  } finally {
    w.close();
  }
});

test('gallery: a sort without keyset pages by number', async () => {
  const first = Array.from({ length: 60 }, (_, i) => set(`${1000 + i}-1`, `Set ${i}`));
  const { w, d, waitFor, calls } = await openUi({
    '/v2/sets': (/** @type {string} */ url) =>
      query(url).get('page') === '2'
        ? { success: true, sets: [set('9999-1', 'Folge-Set')], count: 1, total: 61 }
        : { success: true, sets: first, count: 60, total: 61 },
  });
  try {
    assert.ok(await waitFor(() => d.querySelector('#gallery .sgrid > *')));
    d.getElementById('gsort').value = 'name_asc';
    d.getElementById('gsort').dispatchEvent(new w.Event('change'));
    assert.ok(await waitFor(() => callsTo(calls, '/v2/sets').some(q => q.get('page') === '2')));
    const named = callsTo(calls, '/v2/sets').filter(q => q.get('sort') === 'name_asc');
    assert.deepEqual(
      named.map(q => [q.get('page'), q.get('cursor')]),
      [
        ['1', null],
        ['2', null],
      ],
    );
  } finally {
    w.close();
  }
});

test('gallery: the metrics follow the stock, not the search', async () => {
  const { w, d, waitFor, calls, settle } = await openUi({
    '/v2/sets': {
      success: true,
      sets: [set('10294-1', 'Titanic')],
      count: 1,
      total: 1,
      next_cursor: /** @type {string | null} */ (null),
    },
  });
  try {
    assert.ok(await waitFor(() => d.querySelector('#gallery .sgrid > *')));
    await settle();
    const stats = () => calls.filter(a => a.url.includes('/api/v2/stats')).length;
    const sets = () => callsTo(calls, '/v2/sets').length;
    const before = stats();
    assert.ok(before >= 1, 'the opened collection loads its metrics');
    const listed = sets();
    d.getElementById('gs').value = 'tita';
    d.getElementById('gs').dispatchEvent(new w.Event('input'));
    assert.ok(await waitFor(() => sets() > listed));
    await settle();
    assert.equal(stats(), before, 'the metrics follow the stock, not the search');
  } finally {
    w.close();
  }
});

test('gallery: a newer search aborts the older request', async () => {
  /** @type {AbortSignal[]} */
  const signals = [];
  const { w, d, waitFor } = await openUi({
    '/v2/sets': (/** @type {string} */ url, /** @type {{ signal?: AbortSignal }} */ o) => {
      if (query(url).get('search') === 'a') {
        if (o.signal) signals.push(o.signal);
        return new Promise(() => {});
      }
      return {
        success: true,
        sets: [set('10294-1', 'Titanic')],
        count: 1,
        total: 1,
        next_cursor: /** @type {string | null} */ (null),
      };
    },
  });
  try {
    assert.ok(await waitFor(() => d.querySelector('#gallery .sgrid > *')));
    d.getElementById('gs').value = 'a';
    d.getElementById('gs').dispatchEvent(new w.Event('input'));
    assert.ok(await waitFor(() => signals.length === 1), 'the request carries a signal');
    d.getElementById('gs').value = 'ab';
    d.getElementById('gs').dispatchEvent(new w.Event('input'));
    assert.ok(await waitFor(() => signals[0]?.aborted), 'a newer search aborts the older request');
  } finally {
    w.close();
  }
});

test('gallery: search, sorting and theme filter reload at the server', async () => {
  const { w, d, waitFor, calls } = await openUi({
    '/v2/sets': {
      success: true,
      sets: [set('10294-1', 'Titanic')],
      count: 1,
      total: 1,
      themes: ['Icons', '<b>Fett</b>'],
    },
  });
  try {
    assert.ok(await waitFor(() => d.querySelectorAll('#gtheme option').length === 3));
    assert.deepEqual(
      [...d.querySelectorAll('#gtheme option')].map(o => o.textContent),
      ['Alle Themen', 'Icons', '<b>Fett</b>'],
    );
    const n = () => callsTo(calls, '/v2/sets').length;
    const prior = n();
    d.getElementById('gs').value = 'tita';
    d.getElementById('gs').dispatchEvent(new w.Event('input'));
    assert.ok(await waitFor(() => n() > prior));
    assert.equal(callsTo(calls, '/v2/sets').at(-1)?.get('search'), 'tita');
    d.getElementById('gsort').value = 'name_asc';
    d.getElementById('gsort').dispatchEvent(new w.Event('change'));
    assert.ok(await waitFor(() => callsTo(calls, '/v2/sets').at(-1)?.get('sort') === 'name_asc'));
    d.getElementById('gtheme').value = 'Icons';
    d.getElementById('gtheme').dispatchEvent(new w.Event('change'));
    assert.ok(await waitFor(() => callsTo(calls, '/v2/sets').at(-1)?.get('theme') === 'Icons'));
    assert.equal(callsTo(calls, '/v2/sets').at(-1)?.get('sort'), 'name_asc');
  } finally {
    w.close();
  }
});

test('gallery: shows what the server delivers without filtering or sorting itself', async () => {
  const { w, d, waitFor } = await openUi({
    '/v2/sets': (/** @type {string} */ url) =>
      query(url).get('search')
        ? { success: true, sets: [set('2-1', 'Zebra'), set('1-1', 'Affe')], count: 2, total: 2 }
        : { success: true, sets: [set('3-1', 'Start')], count: 1, total: 1 },
  });
  try {
    d.getElementById('gs').value = 'xyz';
    d.getElementById('gs').dispatchEvent(new w.Event('input'));
    assert.ok(await waitFor(() => /Zebra/.test(d.getElementById('gallery').textContent)));
    const text = d.getElementById('gallery').textContent;
    assert.ok(text.indexOf('Zebra') < text.indexOf('Affe'), 'Order of the server');
  } finally {
    w.close();
  }
});

test('parts list: pages after the cursor with page_size, images as preview via the proxy', async () => {
  const { w, d, waitFor, calls } = await openUi({
    '/v2/parts': { success: true, parts: [part('3001', 'Stein 2 x 4')], total: 1, page: 1, page_size: 100 },
  });
  try {
    await switchTab(w, 'parts');
    assert.ok(await waitFor(() => d.querySelector('#parts-main .part-card img')));
    const [p] = callsTo(calls, '/v2/parts');
    assert.equal(p.get('cursor'), '', 'the first page opens the cursor');
    assert.equal(p.get('page'), null);
    assert.equal(p.get('page_size'), '100');
    assert.equal(p.get('with_sets'), null);
    const src = d.querySelector('#parts-main .part-card img').getAttribute('src');
    assert.match(src, /^\/api\/v2\/img-proxy\?.*thumb=1/);
    assert.equal(d.querySelector('#parts-main .part-card img').getAttribute('loading'), 'lazy');
  } finally {
    w.close();
  }
});

test('parts list: a color group runs across the page boundary', async () => {
  const page1 = [...Array.from({ length: 99 }, (_, i) => part(`a${i}`, `Blau ${i}`, 'Blue')), part('r1', 'Rot 1')];
  const { w, d, waitFor } = await openUi({
    '/v2/parts': (/** @type {string} */ url) =>
      query(url).get('cursor') === 'c2'
        ? {
            success: true,
            parts: [part('r2', 'Rot 2'), part('g1', 'Grün 1', 'Green')],
            total: 102,
            page_size: 100,
            next_cursor: null,
          }
        : { success: true, parts: page1, total: 102, page_size: 100, next_cursor: 'c2' },
  });
  try {
    await switchTab(w, 'parts');
    assert.ok(await waitFor(() => /Grün 1/.test(d.getElementById('parts-main').textContent)));
    const heads = [...d.querySelectorAll('#parts-main .group-hd')];
    assert.equal(heads.length, 3, 'Blue, red, green — red only once');
    const red = [];
    for (let el = heads[1]?.nextElementSibling; el && el !== heads[2]; el = el.nextElementSibling) red.push(el);
    assert.equal(red.filter(el => el.matches('.part-card')).length, 2);
    assert.equal(heads[1]?.querySelector('.group-sub')?.textContent, '2 Sorten');
  } finally {
    w.close();
  }
});

test('parts list: search loads both lists, spare part and view changes rebuild', async () => {
  const { w, d, waitFor, calls } = await openUi({
    '/v2/parts': { success: true, parts: [part('3001', 'Stein')], total: 1, page: 1, page_size: 100 },
  });
  try {
    await switchTab(w, 'parts');
    assert.ok(await waitFor(() => callsTo(calls, '/v2/parts').length === 1));
    const manualCalls = () => calls.filter(a => a.url.includes('/api/v2/parts/manual'));
    const m0 = manualCalls().length;
    // The card shows the catalog's names in German, and own names are German already: both are searched.
    d.getElementById('parts-search').value = 'Stein 2 x 4 Fliese';
    d.getElementById('parts-search').dispatchEvent(new w.Event('input'));
    assert.ok(await waitFor(() => callsTo(calls, '/v2/parts').length === 2 && manualCalls().length > m0));
    for (const p of [callsTo(calls, '/v2/parts').at(-1), query(manualCalls().at(-1)?.url ?? '')])
      assert.deepEqual([p?.get('search'), p?.get('search_also')], ['Stein 2 x 4 Fliese', 'brick 2 x 4 tile']);
    d.getElementById('parts-spare').value = '1';
    d.getElementById('parts-spare').dispatchEvent(new w.Event('change'));
    assert.ok(await waitFor(() => callsTo(calls, '/v2/parts').length === 3));
    assert.equal(callsTo(calls, '/v2/parts').at(-1)?.get('spare'), '1');
    d.getElementById('parts-view').value = 'table';
    d.getElementById('parts-view').dispatchEvent(new w.Event('change'));
    assert.ok(await waitFor(() => callsTo(calls, '/v2/parts').length === 4));
    assert.equal(callsTo(calls, '/v2/parts').at(-1)?.get('with_sets'), '1', 'in_sets only in the table');
    assert.ok(await waitFor(() => d.querySelector('#parts-main table')));
    assert.ok(
      d.getElementById('parts-sentinel') &&
        !d.getElementById('parts-main').contains(d.getElementById('parts-sentinel')),
      'the sentinel is next to #parts-main and survives the rebuild',
    );
  } finally {
    w.close();
  }
});

test("manual parts: a stock above the server's limit is loaded to its end", async () => {
  const own = (/** @type {number} */ i) => ({ ...part(`m${i}`, `Own ${i}`), quantity: 1, conditions: ['N'] });
  const { w, d, waitFor, calls } = await openUi({
    '/v2/parts/manual': (/** @type {string} */ url) =>
      query(url).get('page') === '2'
        ? { success: true, parts: [own(500)], total: 501, page: 2, page_size: 500 }
        : { success: true, parts: Array.from({ length: 500 }, (_, i) => own(i)), total: 501, page: 1, page_size: 500 },
  });
  try {
    await switchTab(w, 'parts');
    assert.ok(
      await waitFor(() => /501/.test(d.getElementById('manual-parts-n').textContent)),
      'the last part is missing',
    );
    assert.equal(calls.filter(c => c.url.includes('/v2/parts/manual')).length, 2);
  } finally {
    w.close();
  }
});

test('parts list: color filter rebuilds at the server', async () => {
  const { w, d, waitFor, calls } = await openUi({
    '/v2/parts': { success: true, parts: [part('3001', 'Stein')], total: 1, page: 1, page_size: 100 },
    '/v2/parts/colors': { success: true, colors: [{ color_name: 'Red', unique_parts: 1 }] },
  });
  try {
    await switchTab(w, 'parts');
    assert.ok(await waitFor(() => [...d.querySelectorAll('#parts-color option')].some(o => o.value === 'Red')));
    const n = callsTo(calls, '/v2/parts').length;
    d.getElementById('parts-color').value = 'Red';
    d.getElementById('parts-color').dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => callsTo(calls, '/v2/parts').length > n));
    assert.equal(callsTo(calls, '/v2/parts').at(-1)?.get('color'), 'Red');
  } finally {
    w.close();
  }
});

test('minifigures: source and page size go to the server, the search reloads', async () => {
  const { w, d, waitFor, calls } = await openUi({
    '/v2/minifigs': {
      success: true,
      figs: [{ fig_number: 'sw0001', name: 'Luke', quantity: 1, source: 'set' }],
      total: 1,
    },
  });
  try {
    await switchTab(w, 'minifigs');
    assert.ok(await waitFor(() => callsTo(calls, '/v2/minifigs').length >= 1));
    const [p] = callsTo(calls, '/v2/minifigs');
    assert.equal(p.get('source'), 'set');
    assert.equal(p.get('cursor'), '');
    assert.equal(p.get('page'), null);
    assert.equal(p.get('page_size'), '60');
    const n = callsTo(calls, '/v2/minifigs').length;
    d.getElementById('fig-search').value = 'luke';
    d.getElementById('fig-search').dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.ok(await waitFor(() => callsTo(calls, '/v2/minifigs').length > n));
    assert.equal(callsTo(calls, '/v2/minifigs').at(-1)?.get('search'), 'luke');
  } finally {
    w.close();
  }
});

test('minifigures: the follow-up page is appended, not rebuilt', async () => {
  /** @param {string} nr @param {string} name */
  const fig = (nr, name) => ({ fig_number: nr, name, quantity: 1, source: 'set' });
  const first = Array.from({ length: 60 }, (_, i) => fig(`sw${1000 + i}`, `Figur ${i}`));
  const { w, d, waitFor } = await openUi({
    '/v2/minifigs': (/** @type {string} */ url) =>
      query(url).get('cursor') === 'f2'
        ? { success: true, figs: [fig('sw9999', 'Folge-Figur')], total: 61, next_cursor: null }
        : { success: true, figs: first, total: 61, next_cursor: 'f2' },
  });
  try {
    await switchTab(w, 'minifigs');
    assert.ok(await waitFor(() => /sw1000/.test(d.getElementById('figs-list').textContent)));
    const firstNode = d.querySelector(
      '#figs-list :is(.parts-grid, .man-grid, .figs-grid, .sgrid) > *, #figs-list .dt tbody tr',
    );
    assert.ok(await waitFor(() => /sw9999/.test(d.getElementById('figs-list').textContent)));
    assert.ok(firstNode && d.getElementById('figs-list').contains(firstNode), 'the first page was rebuilt');
    assert.ok(
      !d.getElementById('figs-list').contains(d.getElementById('figs-sentinel')),
      'the sentinel is next to the list',
    );
  } finally {
    w.close();
  }
});
