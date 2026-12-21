/**
 * The import/export page reads a BrickLink wanted list (XML) itself: choosing a file there opens the
 * same preview as the import menus of the collection pages. Real bundle in jsdom.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  the label with #wanted-xml-data removed from index.html → red (“no XML field on the page”)
 *   B  its data-change="wantedXmlSelected" removed → red (“the file starts no preview”)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, viewMounted, waitFor } = require('../helpers/ui');

const REPORT = {
  success: true,
  preview: true,
  parsed: 1,
  items: /** @type {unknown[]} */ ([]),
  created: 0,
  topped_up: 0,
  failed: 0,
};

test('the import/export page reads a BrickLink wanted list', async () => {
  const { w, d } = await openUi();
  const requests = [];
  const before = w.fetch;
  w.fetch = (/** @type {string} */ url, /** @type {import('../helpers/ui').UiRequest} */ opt) => {
    if (!String(url).includes('/wanted-list/import/xml')) return before(url, opt);
    requests.push(String(url));
    return Promise.resolve({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => REPORT,
    });
  };
  try {
    await viewMounted(w, 'data');
    const field = d.querySelector('#tab-data input[type=file]#wanted-xml-data');
    assert.ok(field, 'no XML field on the page');
    assert.match(field.closest('label')?.textContent ?? '', /BrickLink-Wanted-Liste \(XML\) einlesen/);
    Object.defineProperty(field, 'files', { configurable: true, value: [new w.File(['<INVENTORY/>'], 'liste.xml')] });
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => requests.length === 1), 'the file starts no preview');
    assert.ok(d.getElementById('wanted-xml-modal').classList.contains('open'), 'the preview dialog stays closed');
  } finally {
    w.close();
  }
});
