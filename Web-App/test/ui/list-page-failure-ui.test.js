/**
 * A page that fails while scrolling, in all four paged lists: the entries stay, the end of the list says so
 * and offers that page again; nothing asks on its own meanwhile. And the two lists of the figures tab appear
 * together, with one request each.
 *
 * Counter-checks (each alone):
 *   A  list-pager.js more() without the failure branch → red: all “… a failed page …”
 *   B  near() without `!st.failed` → red: all “… a failed page …” (asks again by itself)
 *   C  offerRetry() without the focus afterwards → red: all “… a failed page …”
 *   E  (02.01.2027) backOnline() without the lists' next page → red: “… loads by itself once the connection is back”
 *   F  (02.01.2027) offerRetry() moving the focus also then → red: the same test
 *   D  minifigs.js draws the set figures before the captured ones arrived → red: “figures: both lists …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab } = require('../helpers/ui');

/** @param {string} url */
const query = url => new URL(url, 'http://x').searchParams;
/** @template T @param {number} n @param {(i: number) => T} f */
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));

/** @type {{ tab: string, path: string, key: string, size: number, list: string, end: string,
 *   entry: (i: number) => Record<string, unknown> }[]} */
const LISTS = [
  {
    tab: 'gallery',
    path: '/v2/sets',
    key: 'sets',
    size: 60,
    list: 'gallery',
    end: 'gallery-sentinel',
    entry: i => ({ set_number: `${1000 + i}-1`, name: `Entry ${i};`, quantity: 1 }),
  },
  {
    tab: 'minifigs',
    path: '/v2/minifigs',
    key: 'figs',
    size: 60,
    list: 'figs-list',
    end: 'figs-sentinel',
    entry: i => ({ fig_number: `sw${1000 + i}`, fig_name: `Entry ${i};`, quantity: 1, source: 'set' }),
  },
  {
    tab: 'wanted',
    path: '/v2/wanted',
    key: 'item',
    size: 100,
    list: 'mk-list',
    end: 'mk-sentinel',
    entry: i => ({ id: i + 1, set_number: `${1000 + i}-1`, name: `Entry ${i};`, condition: 'N' }),
  },
  {
    tab: 'parts',
    path: '/v2/parts',
    key: 'parts',
    size: 100,
    list: 'parts-main',
    end: 'parts-sentinel',
    entry: i => ({
      part_number: `p${i}`,
      part_name: `Entry ${i};`,
      color_id: 5,
      color_name: 'Red',
      total_quantity: 1,
    }),
  },
];

for (const l of LISTS)
  test(`${l.tab}: a failed page keeps the list and is offered again`, async () => {
    let failing = true;
    let asked = 0;
    /** @type {((e: { isIntersecting: boolean }[]) => void)[]} */
    const near = [];
    const before = (/** @type {any} */ win) => {
      win.IntersectionObserver = class {
        constructor(/** @type {(e: { isIntersecting: boolean }[]) => void} */ cb) {
          near.push(cb);
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    };
    const { w, d, waitFor } = await openUi(
      {
        [l.path]: (/** @type {string} */ url) => {
          if (query(url).get('cursor') !== 'c2')
            return { success: true, [l.key]: many(l.size, l.entry), total: l.size + 1, next_cursor: 'c2' };
          asked++;
          return failing
            ? { success: false, status: 500, error: 'boom' }
            : { success: true, [l.key]: [l.entry(l.size)], total: l.size + 1, next_cursor: null };
        },
      },
      { before },
    );
    try {
      if (l.tab !== 'gallery') await switchTab(w, l.tab);
      const list = () => d.getElementById(l.list);
      const button = () => d.querySelector(`#${l.end} [role="alert"] button`);
      assert.ok(await waitFor(() => button()), 'the end of the list offers the page again');
      const first = [...list().querySelectorAll('*')]
        .filter((/** @type {Element} */ e) => /\bEntry 0;/.test(e.textContent))
        .at(-1);
      assert.ok(first, 'the entries stay');
      for (let i = 0; i < 5; i++) {
        for (const cb of near) cb([{ isIntersecting: true }]);
        await new Promise(r => setTimeout(r, 30));
      }
      assert.equal(asked, 1, 'a failed page is not asked for again on its own');

      button().click();
      assert.ok(await waitFor(() => asked === 2 && button() && !button().disabled));
      assert.equal(d.activeElement, button(), 'still failing: the focus stays on the offer');
      failing = false;
      button().click();
      assert.ok(await waitFor(() => new RegExp(`Entry ${l.size};`).test(list().textContent)));
      assert.ok(await waitFor(() => list().contains(d.activeElement)), 'the focus goes on into the list');
      assert.ok(!d.querySelector(`#${l.end} [role="alert"]`), 'the message is gone');
      assert.ok(first.isConnected, 'the entries were not rebuilt');
      assert.equal(asked, 3);
    } finally {
      w.close();
    }
  });

test('the failed page loads by itself once the connection is back, and leaves the focus alone', async () => {
  const [l] = LISTS;
  assert.ok(l);
  let offline = true;
  const { w, d, waitFor } = await openUi({
    [l.path]: (/** @type {string} */ url) => {
      if (query(url).get('cursor') !== 'c2')
        return { success: true, [l.key]: many(l.size, l.entry), total: l.size + 1, next_cursor: 'c2' };
      if (offline) throw new TypeError('Failed to fetch');
      return { success: true, [l.key]: [l.entry(l.size)], total: l.size + 1, next_cursor: null };
    },
  });
  try {
    const button = () => d.querySelector(`#${l.end} [role="alert"] button`);
    // jsdom has no IntersectionObserver: the scroll asks.
    assert.ok(
      await waitFor(() => {
        w.dispatchEvent(new w.Event('scroll'));
        return button();
      }),
      'the end of the list offers the page again',
    );
    assert.match(d.getElementById(l.end).textContent, /lädt von selbst/);
    w.dispatchEvent(new w.Event('offline'));
    const search = d.getElementById('gs');
    search.disabled = false;
    search.focus();
    offline = false;
    w.dispatchEvent(new w.Event('online'));
    assert.ok(await waitFor(() => new RegExp(`Entry ${l.size};`).test(d.getElementById(l.list).textContent)));
    await new Promise(r => setTimeout(r, 50));
    assert.equal(d.activeElement, search, 'the focus stays where the user is');
  } finally {
    w.close();
  }
});

test('figures: both lists appear together, with one request each', async () => {
  /** @type {(v?: unknown) => void} */
  let release = () => {};
  const held = new Promise(r => (release = r));
  const { w, d, waitFor, calls } = await openUi({
    '/v2/minifigs/manual': async () => {
      await held;
      return { success: true, figs: [{ fig_number: 'cap1', fig_name: 'Captured', quantity: 1, condition: 'N' }] };
    },
    '/v2/minifigs': { success: true, figs: [LISTS[1]?.entry(0)], total: 1, next_cursor: null },
  });
  try {
    await switchTab(w, 'minifigs');
    const asked = (/** @type {string} */ path) =>
      calls.filter(c => c.url.split('?')[0]?.endsWith(`/api${path}`)).length;
    assert.ok(await waitFor(() => asked('/v2/minifigs') === 1 && asked('/v2/minifigs/manual') === 1));
    await new Promise(r => setTimeout(r, 100));
    assert.ok(!/Entry 0;/.test(d.getElementById('figs-list').textContent), 'the list below waits for the one above');
    release();
    assert.ok(await waitFor(() => /Entry 0;/.test(d.getElementById('figs-list').textContent)));
    assert.match(d.getElementById('manual-figs-list').textContent, /Captured/);
    d.getElementById('fig-search').value = 'x';
    d.getElementById('fig-search').dispatchEvent(new w.Event('input', { bubbles: true }));
    assert.ok(await waitFor(() => asked('/v2/minifigs') === 2));
    await new Promise(r => setTimeout(r, 100));
    assert.deepEqual([asked('/v2/minifigs'), asked('/v2/minifigs/manual')], [2, 2]);
  } finally {
    w.close();
  }
});
