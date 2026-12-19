/**
 * The add dialog shows the chosen set's image, as the app's scan dialog does: a picked suggestion
 * without a local copy loads through the server's image proxy (the browser never asks the CDN), a
 * fully typed number of a set with a local copy loads that file, and typing on hides the image.
 *
 * Counter-checks (measured 04.12.2026, each alone, bundle rebuilt):
 *   A  showPreview() in set-add.js uses item.image_url unchanged instead of fullUrl() → red:
 *      “a picked set loads through the proxy” (src is the CDN address)
 *   B  attachSetSuggest() in set-suggest.js without the onFound() call → red: “a typed number
 *      of a local set loads the local file” (no preview)
 *   C  resetUnknown() without hiding #add-preview → red: “typing on hides the image”
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { catalogSet } = require('../helpers/inventory');

const CDN = 'https://cdn.rebrickable.com/media/sets/88431-1.jpg';
const LOCAL = '/images/sets/88432-1.jpg';
/** @param {string} k @param {string} code @param {number} vk */
const key = (k, code, vk) => ({ key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
const DOWN = key('ArrowDown', 'ArrowDown', 40);
const ENTER = { ...key('Enter', 'Enter', 13), text: '\r' };

test('add dialog: image of the chosen set', { timeout: 180_000 }, async t => {
  const a = await startApp(t, {
    name: `preview_${process.pid}`,
    // Catalog rows from the CSV: a capture row ('api') shows only to the account that holds the set.
    holding: async db => {
      await catalogSet(db, '88431-1', {
        name: 'Preview Harbour',
        year: 2024,
        pieces: 300,
        image_url: CDN,
        provenance: 'csv',
      });
      await catalogSet(db, '88432-1', {
        name: 'Preview Lighthouse',
        year: 2024,
        pieces: 200,
        image_local: LOCAL,
        provenance: 'csv',
      });
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until } = a;
  /** Every image address the page asked for, so the CDN check sees requests the fallback replaced. */
  /** @type {string[]} */
  const images = [];
  b.listener.push(d => {
    if (d.method === 'Network.requestWillBeSent' && d.params.type === 'Image') images.push(d.params.request.url);
  });
  /** The request event can follow the src change by a moment. @param {string} path */
  const requested = async path => {
    for (let i = 0; i < 30 && !images.some(u => u.endsWith(path)); i++) await new Promise(r => setTimeout(r, 100));
    return images.some(u => u.endsWith(path));
  };
  const press = async (/** @type {Record<string, unknown>} */ k) => {
    await b.tab('Input.dispatchKeyEvent', { type: 'keyDown', ...k });
    await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined });
  };
  /** @param {string} src */
  const shown = src =>
    `!document.getElementById('add-preview').hidden && document.getElementById('add-preview-img').getAttribute('src') === ${JSON.stringify(src)}`;

  await b.evaluate(`document.querySelector('[data-click="openCapture"][data-arg="set"]').click(); true`);
  await until(`document.activeElement?.id === 'add-num'`, 'add dialog with the cursor in the number');
  assert.equal(await b.evaluate(`document.getElementById('add-preview').hidden`), true, 'no image before a choice');

  await t.test('a picked set loads through the proxy', async () => {
    await b.tab('Input.insertText', { text: 'Preview Harb' });
    await until(`!document.getElementById('add-num-list').hidden`, 'suggestions', 100);
    await press(DOWN);
    await press(ENTER);
    const proxy = `/api/v2/img-proxy?url=${encodeURIComponent(CDN)}`;
    await until(shown(proxy), 'a picked set loads through the proxy', 50);
    assert.ok(await requested(proxy), JSON.stringify(images));
    assert.ok(!images.some(u => u.includes('cdn.rebrickable.com/media')), 'the browser never asks the CDN');
    assert.equal(await b.evaluate(`document.getElementById('add-preview-img').alt`), 'Preview Harbour');
  });

  await t.test('a typed number of a local set loads the local file', async () => {
    await b.evaluate(`const f = document.getElementById('add-num'); f.value = ''; f.focus(); true`);
    await b.tab('Input.insertText', { text: '88432-1' });
    await until(shown(LOCAL), 'a typed number of a local set loads the local file', 50);
    assert.ok(await requested(LOCAL), JSON.stringify(images));
  });

  await t.test('typing on hides the image', async () => {
    await b.tab('Input.insertText', { text: '9' });
    await until(`document.getElementById('add-preview').hidden`, 'typing on hides the image', 20);
  });
});
