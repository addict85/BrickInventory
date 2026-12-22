/**
 * The set image in the detail is a real button, operable once there is an image, on the real bundle in jsdom.
 *
 * Counter-checks (measured 15.11.2026, each on its own, bundle rebuilt):
 *   A  zoomStatus() without the branch for the button → red: “set image in the detail …” (button stays
 *      disabled with an image)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

test('set image in the detail: a real button, operable with an image', async () => {
  const IMAGE = '/images/sets/10300-1.jpg';
  const { w, d } = await openUi({
    '/v2/sets': {
      success: true,
      total: 1,
      themes: [],
      sets: [{ set_number: '10300-1', name: 'Back to the Future', year: 2022, quantity: 1, image_local: IMAGE }],
    },
    '/v2/sets/10300-1': {
      success: true,
      set: { set_number: '10300-1', name: 'Back to the Future', year: 2022, quantity: 1, image_local: IMAGE },
    },
    '/v2/sets/10300-1/acquisitions': { success: true, acquisitions: [] },
  });
  try {
    const image = d.getElementById('m-img');
    const button = image.parentElement;
    assert.equal(button.tagName, 'BUTTON');
    assert.equal(button.getAttribute('aria-label'), 'Bild vergrössern');
    assert.equal(image.getAttribute('alt'), '', 'the image carries no second name');
    assert.equal(button.disabled, true, 'disabled without an image');
    await switchTab(w, 'gallery');
    await waitFor(() => d.querySelector('#gallery [data-click="openModal"]'));
    d.querySelector('#gallery [data-click="openModal"]').click();
    await waitFor(() => /10300-1\.jpg/.test(image.getAttribute('src') || ''));
    assert.equal(button.disabled, false, 'usable with an image');
    assert.equal(button.hasAttribute('aria-hidden'), false);
    button.click();
    await waitFor(() => d.getElementById('lightbox-img').getAttribute('src'));
    assert.equal(d.getElementById('lightbox-img').getAttribute('src'), IMAGE);
  } finally {
    w.close();
  }
});
