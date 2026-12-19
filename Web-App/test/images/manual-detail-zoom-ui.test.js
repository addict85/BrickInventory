/**
 * Parts and figures captured by hand zoom like every other image: a click (or Enter) on the image of
 * their detail opens the lightbox with the full resolution through the same image path, an own
 * upload's preview loses its `_thumb`, and an entry without an image offers no zoom.
 *
 * Counter-checks (13.12.2026, each alone, bundle rebuilt):
 *   A  data-click="openImageLightboxFromEl" removed from #man-detail-img → red: “part …” and
 *      “figure …” (the lightbox stays closed)
 *   B  fullUrl() (images.js) without the `_thumb` replacement → red: “part …” (the lightbox loads
 *      the preview)
 *   C  `imgEl.hidden = !imgSrc` → `imgEl.hidden = false` → red: “without an image …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab } = require('../helpers/ui');

const FIG_CDN = 'https://cdn.rebrickable.com/media/sets/fig-000900.jpg';
/** @param {string} url */
const proxy = url => `/api/v2/img-proxy?url=${encodeURIComponent(url)}`;

const answers = {
  '/v2/parts/manual': {
    success: true,
    parts: [
      {
        part_number: '3002',
        part_name: 'Stein 2 x 3',
        color_id: 5,
        color_name: 'Red',
        quantity: 2,
        user_id: 1,
        image_local: '/images/parts/3002-5_thumb.jpg',
      },
      { part_number: '3003', part_name: 'Stein 2 x 2', color_id: 5, color_name: 'Red', quantity: 1, user_id: 1 },
    ],
  },
  '/v2/minifigs/manual': {
    success: true,
    figs: [{ fig_number: 'fig-000900', fig_name: 'Hand Figure', quantity: 1, user_id: 1, image_url: FIG_CDN }],
  },
  '/v2/parts/3002/5/acquisitions': { success: true, acquisitions: /** @type {unknown[]} */ ([]) },
  '/v2/parts/3003/5/acquisitions': { success: true, acquisitions: /** @type {unknown[]} */ ([]) },
  '/v2/minifigs/fig-000900/acquisitions': { success: true, acquisitions: /** @type {unknown[]} */ ([]) },
};

/** Opens the detail of a manual entry from its tile. @param {Document} d @param {Function} waitFor
 * @param {string} kind
 * @param {string} number
 */
async function openDetail(d, waitFor, kind, number) {
  const tile = `.man-tile[data-arg="${kind}"][data-arg2="${number}"]`;
  assert.ok(await waitFor(() => d.querySelector(tile)), `${number} listed`);
  /** @type {HTMLElement} */ (d.querySelector(tile)).click();
  assert.ok(await waitFor(() => d.getElementById('man-detail-modal').classList.contains('open')), 'detail open');
  return d.getElementById('man-detail-img');
}

test('part captured by hand: the detail image zooms to the full resolution of the own upload', async t => {
  const { w, d, waitFor } = await openUi(answers);
  t.after(() => w.close());
  await switchTab(w, 'parts');
  const img = await openDetail(d, waitFor, 'part', '3002');
  assert.equal(img.hidden, false);
  assert.equal(img.getAttribute('role'), 'button');
  assert.equal(img.getAttribute('aria-label'), 'Bild vergrössern');
  img.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.ok(await waitFor(() => d.getElementById('img-lightbox').classList.contains('open')), 'lightbox open');
  assert.equal(d.getElementById('lightbox-img').getAttribute('src'), '/images/parts/3002-5.jpg');
  assert.match(d.getElementById('lightbox-img').getAttribute('alt'), /Stein 2 x 3/);
});

test('figure captured by hand: a click zooms through the image proxy', async t => {
  const { w, d, waitFor } = await openUi(answers);
  t.after(() => w.close());
  await switchTab(w, 'minifigs');
  const img = await openDetail(d, waitFor, 'fig', 'fig-000900');
  img.click();
  assert.ok(await waitFor(() => d.getElementById('img-lightbox').classList.contains('open')), 'lightbox open');
  assert.equal(d.getElementById('lightbox-img').getAttribute('src'), proxy(FIG_CDN));
});

test('without an image there is nothing to zoom', async t => {
  const { w, d, waitFor } = await openUi(answers);
  t.after(() => w.close());
  await switchTab(w, 'parts');
  await openDetail(d, waitFor, 'part', '3002');
  d.getElementById('man-detail-modal').classList.remove('open');
  const img = await openDetail(d, waitFor, 'part', '3003');
  assert.ok(await waitFor(() => d.getElementById('man-detail-tit').textContent === 'Stein 2 x 2'));
  assert.equal(img.hidden, true, 'a hidden image is no tab stop and no click target');
});
