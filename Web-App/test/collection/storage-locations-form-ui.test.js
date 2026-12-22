/**
 * The storage location form, real bundle in jsdom: occupied locations cannot be deleted (with reason), renaming reports
 * success, an empty name an error, and from ten characters before the limit the field counts along.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  in lagerorte `used ? ' disabled'` removed → red: “storage locations”
 *   B  in the counter listener (formular) return immediately → red: “storage locations”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, view } = require('../helpers/ui');

test('storage locations', async () => {
  const o = await openUi(
    {
      '/v2/storage/locations': {
        success: true,
        locations: [
          { id: 1, name: 'Regal A' },
          { id: 2, name: 'Kiste B' },
        ],
        preset: null,
      },
      '/v2/storage': { success: true, locations: [{ location: 'Regal A', sets: 2, parts: 0, minifigs: 0 }] },
    },
    { browserLanguage: 'de-DE' },
  );
  try {
    await view(o.w, 'locations');
    await waitFor(() => o.d.querySelectorAll('#storage-list [data-click="deleteLocation"]').length === 2);
    const [regal, crate] = o.d.querySelectorAll('#storage-list [data-click="deleteLocation"]');
    assert.equal(regal.disabled, true, 'occupied location deletable');
    assert.match(regal.getAttribute('title'), /2 Sets/);
    assert.equal(crate.disabled, false);

    const name = o.d.querySelector('#storage-list [data-change="renameLocation"][data-arg="2"]');
    name.value = 'Kiste C';
    name.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => /Kiste C/.test(o.d.getElementById('toasts').textContent)), 'no success message');
    const again = o.d.querySelector('#storage-list [data-change="renameLocation"][data-arg="2"]');
    again.value = '  ';
    again.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(
      await waitFor(
        () => again.getAttribute('aria-invalid') === 'true' && !o.d.getElementById('location-2-error')?.hidden,
      ),
      'empty name without an error at the field',
    );

    const fresh = o.d.getElementById('storage-new');
    fresh.value = 'x'.repeat(55);
    fresh.dispatchEvent(new o.w.Event('input', { bubbles: true }));
    const counter = fresh.nextElementSibling;
    assert.ok(counter?.classList.contains('char-counter') && !counter.hidden, 'no counter');
    assert.match(counter.textContent, /55.*60/);
  } finally {
    o.w.close();
  }
});
