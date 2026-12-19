/**
 * The detail of a part captured by hand (views/parts/manual-detail.js), opened from outside its tab
 * (as a finance row does) in jsdom: the entry is looked up unfiltered, the price history draws its
 * chart, a colour the list no longer knows stays selectable, a colour change without an image says so
 * and reopens on the new colour, the quantity steppers save and reload the purchases, a figure nobody
 * captured opens nothing, and a click beside the dialog closes it.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  openManDetail() without the unfiltered lookup for parts → red: “opened from outside …”
 *   D  manQtyChange() adds the string delta ("1" + 1) → red: “the steppers …” (11 instead of 2)
 *
 * Counter-checks (19.12.2026, intended):
 *   B  fillColorChoices() without adding back the unknown colour → red: same test
 *   C  savePartColor() always says saved → red: “opened from outside its tab …”
 *   E  openManDetail() opens the dialog without an item → red: “a figure nobody captured …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const part = (/** @type {number} */ color, o = {}) => ({
  part_number: '3001',
  part_name: 'Brick 2 x 4',
  color_id: color,
  color_name: color === 4 ? 'Red' : 'White',
  quantity: 1,
  user_id: 1,
  version: 'v1',
  ...o,
});
const HISTORY = {
  success: true,
  currency: 'EUR',
  history_new: /** @type {unknown[]} */ ([]),
  history_used: /** @type {unknown[]} */ ([]),
  chart: {
    x: ['2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z'],
    values: [
      {
        name: 'N',
        firstRealIndex: 0,
        values: [
          { x: '2026-10-01T00:00:00Z', y: 0.2 },
          { x: '2026-11-01T00:00:00Z', y: 0.25 },
        ],
      },
    ],
  },
};

/** @param {import('../helpers/ui').Ui} o @param {string} type @param {string} id @param {string} color */
function open(o, type, id, color) {
  const button = o.d.createElement('button');
  Object.assign(button.dataset, { click: 'openManDetail', arg: type, arg2: id, arg3: color });
  o.d.body.append(button);
  button.click();
  button.remove();
}
const modal = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('man-detail-modal');

test('opened from outside its tab: looked up unfiltered, chart, unknown colour, colour change', async () => {
  let colored = false;
  const o = await openUi({
    '/v2/parts/manual': () => ({
      success: true,
      parts: [colored ? part(1) : part(4)],
      total: 1,
      page: 1,
      page_size: 0,
    }),
    '/v2/parts/3001/4/acquisitions': { success: true, acquisitions: [] },
    '/v2/parts/3001/1/acquisitions': { success: true, acquisitions: [] },
    '/v2/parts/3001/4/price-history': HISTORY,
    '/v2/parts/brick-colors': { success: true, colors: [{ id: 1, name: 'White', hex: 'FFFFFF' }] },
    '/v2/parts/3001/4/color': () => {
      colored = true;
      return { success: true, image: /** @type {null} */ (null), combined: false, moved: 1, united: 0 };
    },
  });
  try {
    open(o, 'part', '3001', '4');
    assert.ok(await waitFor(() => modal(o.d).classList.contains('open')), 'the detail opens');
    assert.equal(o.d.getElementById('man-detail-tit').textContent, 'Brick 2 x 4');
    assert.ok(await waitFor(() => o.d.querySelector('#man-chart-content svg')), 'the chart is drawn');
    const select = o.d.getElementById('man-color-choice');
    assert.ok(await waitFor(() => select.options.length === 2), 'the list arrived');
    assert.equal(select.options[0].value, '4', 'the unknown colour stays in the list, first');
    assert.ok(select.options[0].hasAttribute('selected'), 'and marked as the current one');
    select.value = '1';
    select.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => /kein Bild bekannt/.test(o.d.getElementById('toasts').textContent)));
    const put = o.calls.find(c => c.method === 'PUT' && c.url.includes('/v2/parts/3001/4/color'));
    assert.match(put?.url ?? '', /owner=1/);
    assert.deepEqual(JSON.parse(put?.body), { color_id: 1, color_name: 'White', color_hex: 'FFFFFF' });
    assert.ok(await waitFor(() => o.d.getElementById('man-detail-sub').textContent.includes('Weiss')), 'reopened');
  } finally {
    o.w.close();
  }
});

test('the steppers save and reload the purchases; the backdrop closes', async () => {
  const o = await openUi({
    '/v2/parts/manual': { success: true, parts: [part(4, { quantity: 1 })], total: 1, page: 1, page_size: 0 },
    '/v2/parts/3001/4/acquisitions': { success: true, acquisitions: [] },
  });
  try {
    open(o, 'part', '3001', '4');
    assert.ok(await waitFor(() => o.d.getElementById('man-det-qty')), 'quantity field');
    const reloads = () => o.calls.filter(c => c.url.endsWith('/v2/parts/3001/4/acquisitions')).length;
    const before = reloads();
    o.d.querySelector('#man-detail-body [data-click="manQtyChange"][data-arg="1"]').click();
    assert.equal(o.d.getElementById('man-det-qty').value, '2');
    assert.ok(await waitFor(() => reloads() > before), 'the purchases are reloaded');
    o.d.querySelector('#man-detail-body [data-click="manQtyChange"][data-arg="-1"]').click();
    o.d.querySelector('#man-detail-body [data-click="manQtyChange"][data-arg="-1"]').click();
    assert.equal(o.d.getElementById('man-det-qty').value, '1', 'never below one');
    modal(o.d).dispatchEvent(new o.w.MouseEvent('click', { bubbles: true }));
    assert.equal(modal(o.d).classList.contains('open'), false);
  } finally {
    o.w.close();
  }
});

test('a figure nobody captured opens nothing', async () => {
  const o = await openUi({});
  try {
    open(o, 'fig', 'fig-404', '0');
    assert.ok(await waitFor(() => o.calls.some(c => c.url.includes('/v2/minifigs/manual'))), 'looked up');
    await new Promise(r => setTimeout(r, 50));
    assert.equal(modal(o.d).classList.contains('open'), false);
  } finally {
    o.w.close();
  }
});
