/**
 * The wishlist filter in the web app — with the same sortings as the server.
 *
 * Step 1 runs in the real bundle (jsdom); 3–4 compare the selection with the
 * server table WANTED_SORTS (structure).
 *
 * Counter-checks:
 *   a) qty_desc added to the web app's selection → step 3 red.
 *   d) (10.11.2026) addScopeParam removed from wanted.js → step 1 red.
 *   f) (10.11.2026) sorting not set in wantedParams → step 1 red.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('./helpers/ui');

test('1. the web app sends all four filters to the server', async () => {
  const o = await openUi({
    '/v2/sets/household-members': {
      success: true,
      members: [
        { id: 1, username: 'anna', is_self: true, depth: 0 },
        { id: 7, username: 'ben', is_self: false, depth: 1 },
      ],
    },
    '/v2/wanted': { success: true, item: [] },
  });
  try {
    await switchTab(o.w, 'wanted');
    await o.settle();
    const put = (id, value) => {
      const f = o.d.getElementById(id);
      f.value = value;
      assert.equal(f.value, value, `${id} does not know ${value}`);
      f.dispatchEvent(new o.w.Event(f.tagName === 'INPUT' ? 'input' : 'change', { bubbles: true }));
    };
    put('scope-wanted', '7');
    put('mkcond', 'U');
    put('mksort', 'price_asc');
    put('mks', 'Burg');
    assert.ok(
      await waitFor(() => o.calls.some(a => /\/v2\/wanted\?.*search=Burg/.test(a.url)), 2000),
      'the search does not reload',
    );
    await o.settle();
    const p = new URL(o.calls.filter(a => /\/v2\/wanted\?/.test(a.url)).at(-1).url, 'http://x').searchParams;
    assert.deepEqual(
      [p.get('search'), p.get('condition'), p.get('sort'), p.get('accounts')],
      ['Burg', 'U', 'price_asc', '7'],
    );
  } finally {
    o.w.close();
  }
});
