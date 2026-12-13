/**
 * Addresses in the interface's language: the English interface writes English paths and filter
 * names, the German one German, and every old German path (bookmarks, links in mails) still opens
 * its view, as does an English link in the German interface. Real bundle in jsdom.
 *
 * Counter-checks (each alone, bundle rebuilt):
 *   A  address() back to PATHS[view] → red: “English: a German bookmark opens and reads English”
 *   B  readAddress() without PARAMS_DE → red: “German: an English link opens and reads German”
 *      (the search stays empty)
 *   C  the popstate handler keeping location.hash instead of localized() → red: “English: a German
 *      link in the page reads English after the click”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

test('English: a German bookmark opens and reads English', async () => {
  const { w, d } = await openUi({}, { language: 'en', url: 'http://localhost/#/merkliste?suche=falcon' });
  try {
    assert.ok(await waitFor(() => d.getElementById('tab-wanted')?.classList.contains('active')), 'wishlist open');
    assert.equal(d.getElementById('mks').value, 'falcon');
    assert.ok(await waitFor(() => w.location.hash === '#/wishlist?search=falcon'), w.location.hash);
  } finally {
    w.close();
  }
});

test('German: an English link opens and reads German', async () => {
  const { w, d } = await openUi({}, { url: 'http://localhost/#/wishlist?search=falcon' });
  try {
    assert.ok(await waitFor(() => d.getElementById('tab-wanted')?.classList.contains('active')), 'Merkliste open');
    assert.equal(d.getElementById('mks').value, 'falcon');
    assert.ok(await waitFor(() => w.location.hash === '#/merkliste?suche=falcon'), w.location.hash);
  } finally {
    w.close();
  }
});

test('English: a German link in the page reads English after the click', async () => {
  const { w, d } = await openUi({}, { language: 'en' });
  try {
    await waitFor(() => d.getElementById('tab-gallery')?.classList.contains('active'));
    w.location.hash = '#/papierkorb';
    assert.ok(await waitFor(() => d.getElementById('tab-trash')?.classList.contains('active')), 'trash open');
    assert.ok(await waitFor(() => w.location.hash === '#/trash'), w.location.hash);
  } finally {
    w.close();
  }
});
