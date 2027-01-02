/**
 * A full trash on the real bundle in jsdom: it loads in pages to the last entry, says how many there are, and its
 * search asks the server, since most entries may not be loaded yet.
 *
 * Counter-checks (each alone, bundle rebuilt):
 *   A  trashPager without `arrived` drawing → red: “every page arrives and the count is the server's”
 *   B  requestTrash() without the search → red: “the search goes to the server”
 *   C  loadTrash() redraws with TRASH_PAGE_SIZE whatever was shown → red: “after a restore the list is as long
 *      as before”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

/** @param {number} id */
const entry = id => ({
  id,
  type: 'set',
  number: `${7000 + id}-1`,
  color_name: '',
  label: `Set ${id}`,
  count: 1,
  user_id: 1,
  deleted_at: '2026-12-01T10:00:00Z',
  purge_at: '2026-12-31T10:00:00Z',
});

test('a full trash', async t => {
  let all = Array.from({ length: 130 }, (_, i) => entry(i + 1));
  const o = await openUi({
    '/v2/trash': (/** @type {string} */ url) => {
      const q = new URL(url, 'http://x').searchParams;
      const found = all.filter(e => !q.get('search') || e.number.includes(q.get('search') ?? ''));
      const from = Number(q.get('cursor') || 0);
      const to = from + Number(q.get('page_size'));
      return {
        success: true,
        entries: found.slice(from, to),
        total: found.length,
        next_cursor: to < found.length ? String(to) : null,
      };
    },
    '/v2/trash/5/restore': () => {
      all = all.filter(e => e.id !== 5);
      return { success: true };
    },
  });
  const rows = () => o.d.querySelectorAll('#trash-list .pk-row').length;
  const count = () => o.d.getElementById('trash-count').textContent;
  try {
    await t.test("every page arrives and the count is the server's", async () => {
      o.d.querySelector('#tab-more [data-more-id="trash"]').click();
      assert.ok(await waitFor(() => rows() === 130), `${rows()} rows`);
      assert.equal(count(), '130 Einträge');
    });
    await t.test('after a restore the list is as long as before', async () => {
      const before = o.calls.length;
      o.d.querySelector('[data-click="restoreFromTrash"][data-arg="5"]').click();
      assert.ok(await waitFor(() => rows() === 129), `${rows()} rows`);
      const sizes = o.calls
        .slice(before)
        .filter(c => /\/v2\/trash\?/.test(c.url))
        .map(c => new URL(c.url, 'http://x').searchParams.get('page_size'));
      assert.deepEqual(sizes, ['130'], 'one request for what was shown');
    });
    await t.test('the search goes to the server', async () => {
      const field = o.d.getElementById('trash-search');
      field.value = '7100-1';
      field.dispatchEvent(new o.w.Event('input', { bubbles: true }));
      assert.ok(await waitFor(() => rows() === 1), `${rows()} rows`);
      assert.equal(count(), '1 Eintrag gefunden');
      field.value = 'nichts';
      field.dispatchEvent(new o.w.Event('input', { bubbles: true }));
      assert.ok(await waitFor(() => /Keine Treffer/.test(o.d.getElementById('trash-list').textContent)));
      assert.equal(o.d.getElementById('trash-search-row').hidden, false, 'the field stays to change the search');
    });
  } finally {
    o.w.close();
  }
});
