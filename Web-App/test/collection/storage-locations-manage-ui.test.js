/**
 * Managing storage locations (views/locations/storage-locations.js) in jsdom: a new location needs a
 * name, Enter creates it like the button, a duplicate is refused at the field, the star sets and
 * clears the default, and a free location is deleted after a question.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  createLocation() without the empty-name check → red: “a new location needs a name, Enter
 *      creates it” (POST with an empty name)
 *   B  locationKeydown(_id, ev) again (the field has no data-arg, the event comes first) → red: same
 *      test
 *   C  responseError() in createLocation() without storage_duplicate → red: “a duplicate is refused at
 *      the field”
 *   D  toggleLocationDefault() always sends the id → red: “the star sets and clears the default”
 *   E  deleteLocation() does not reload after deleting → red: “a free location is deleted after a
 *      question”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, view, waitFor } = require('../helpers/ui');

/** A server that keeps its locations and the default. */
function server(o = {}) {
  const st = {
    locations: [{ id: 1, name: 'Regal A' }],
    preset: /** @type {{ id: number, name: string } | null | undefined} */ (null),
    next: 2,
  };
  return {
    st,
    answers: {
      '/v2/storage/locations': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ req) => {
        if (req.method !== 'POST') return { success: true, locations: st.locations, preset: st.preset };
        const { name } = JSON.parse(req.body);
        if (st.locations.some(l => l.name === name))
          return { $status: 409, success: false, code: 'storage_duplicate', error: 'Den Lagerort gibt es schon.' };
        st.locations.push({ id: st.next++, name });
        return { success: true, location: { id: st.next - 1, name } };
      },
      '/v2/storage': { success: true, locations: /** @type {unknown[]} */ ([]) },
      '/v2/storage/default': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ req) => {
        const { id } = JSON.parse(req.body);
        st.preset = id == null ? null : st.locations.find(l => l.id === id);
        return { success: true, preset: st.preset };
      },
      '/v2/storage/locations/1': () => {
        st.locations = st.locations.filter(l => l.id !== 1);
        return { success: true, locations: /** @type {unknown[]} */ ([]) };
      },
      ...o,
    },
  };
}

/** @param {Record<string, unknown>} answers */
async function locations(answers) {
  const o = await openUi(answers);
  await view(o.w, 'locations');
  assert.ok(await o.waitFor(() => o.d.querySelector('#storage-list [data-click="deleteLocation"]')), 'list shown');
  return o;
}

const names = (/** @type {import('../helpers/ui').UiDocument} */ d) =>
  [...d.querySelectorAll('#storage-list [data-change="renameLocation"]')].map(i => i.value);

test('a new location needs a name, Enter creates it', async () => {
  const { st, answers } = server();
  const { w, d, calls } = await locations(answers);
  try {
    d.querySelector('[data-click="createLocation"]').click();
    assert.equal(d.getElementById('storage-new').getAttribute('aria-invalid'), 'true', 'name missing');
    assert.ok(!calls.some(c => c.method === 'POST'), 'nothing sent');
    const field = d.getElementById('storage-new');
    field.value = ' Kiste B ';
    field.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    assert.ok(await waitFor(() => names(d).includes('Kiste B')), names(d).join());
    assert.equal(st.locations.length, 2);
    assert.equal(field.value, '', 'field emptied');
  } finally {
    w.close();
  }
});

test('a duplicate is refused at the field', async () => {
  const { answers } = server();
  const { w, d } = await locations(answers);
  try {
    d.getElementById('storage-new').value = 'Regal A';
    d.querySelector('[data-click="createLocation"]').click();
    assert.ok(await waitFor(() => d.getElementById('storage-new').getAttribute('aria-invalid') === 'true'));
    assert.match(d.getElementById('tab-locations').textContent, /Den Lagerort gibt es schon\./);
  } finally {
    w.close();
  }
});

test('the star sets and clears the default', async () => {
  const { answers } = server();
  const { w, d, calls } = await locations(answers);
  try {
    const star = () => d.querySelector('#storage-list [data-click="toggleLocationDefault"]');
    assert.equal(star().getAttribute('aria-pressed'), 'false');
    star().click();
    assert.ok(await waitFor(() => star().getAttribute('aria-pressed') === 'true'), 'now the default');
    assert.ok(d.querySelector('#storage-list .location-preset'), 'marked as the preset');
    star().click();
    assert.ok(await waitFor(() => star().getAttribute('aria-pressed') === 'false'), 'cleared again');
    const sent = calls.filter(c => c.url.endsWith('/v2/storage/default')).map(c => JSON.parse(c.body));
    assert.deepEqual(sent, [{ id: 1 }, { id: null }]);
  } finally {
    w.close();
  }
});

test('a free location is deleted after a question', async () => {
  const { answers } = server();
  const { w, d, calls } = await locations(answers);
  try {
    d.querySelector('#storage-list [data-click="deleteLocation"]').click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')), 'asks first');
    assert.match(d.getElementById('cd-msg').textContent, /Regal A/);
    assert.ok(!calls.some(c => c.method === 'DELETE'), 'not before the answer');
    d.getElementById('cd-confirm').click();
    assert.ok(
      await waitFor(() => d.getElementById('storage-list').textContent.includes('Noch keine')),
      d.getElementById('storage-list').textContent,
    );
  } finally {
    w.close();
  }
});
