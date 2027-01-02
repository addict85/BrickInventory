/**
 * The administration's settings tab (views/admin/server-admin.js) in jsdom: a source's credentials
 * save with their daily limit, emptied fields say "removed" instead of "saved", single values save
 * on change and confirm at the field, clearing the cache names what is lost before it asks, and a
 * check of a stored credential shows its result next to the button.
 *
 * Counter-checks (12.12.2026, each alone, bundle rebuilt):
 *   A  saveApiCredential() no longer sends the limit (PUT api-limits) → red: “a source saves its
 *      credentials with the daily limit”
 *   B  the `empty` text left out of saveApiCredential() → red: “emptied fields say removed”
 *   C  saveCacheTtl() without reportAtField() → red: “single values save on change and confirm at the
 *      field”
 *   D  clearCache() without the numbers (always the text without a number) → red: “clearing prices
 *      names what is lost, then asks”
 *   E  checkSettingsSource() shows the result without the reason → red: “checking a source shows the
 *      reason of a refusal”
 *   F  savePriceService() without setting the choice back → red: “Brick Owl: the key saves alone …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

/** @param {object} answers */
async function settings(answers) {
  const o = await openUi({
    '/v2/settings': { success: true },
    '/v2/admin/api-limits': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ req) =>
      req.method === 'PUT'
        ? { success: true }
        : { success: true, limits: { rebrickable: 25000, bricklink: 4000, brickset: 100, brickowl: 5000 } },
    ...answers,
  });
  await switchTab(o.w, 'settings');
  assert.ok(await o.waitFor(() => o.d.getElementById('lim-bl')?.value === '4000'), 'the limits arrived');
  return o;
}

/** @param {import('../helpers/ui').UiCall[]} calls @param {string} path */
const posts = (calls, path) =>
  calls.filter(c => c.method !== 'GET' && c.url.endsWith(path)).map(c => JSON.parse(c.body));
/** @param {Document} d @param {string} id */
const status = (d, id) =>
  d.getElementById(id)?.closest('[data-feedback]')?.querySelector('.field-status')?.textContent ??
  d.getElementById(id)?.nextElementSibling?.textContent;

test('a source saves its credentials with the daily limit', async () => {
  const { w, d, calls } = await settings({});
  try {
    d.getElementById('bl-ck').value = 'ck';
    d.getElementById('bl-cs').value = 'cs';
    d.getElementById('bl-tok').value = 'tok';
    d.getElementById('bl-ts').value = 'ts';
    d.getElementById('lim-bl').value = '3000';
    d.getElementById('btn-sav-bl').click();
    assert.ok(await waitFor(() => posts(calls, '/v2/admin/api-limits').length === 1), 'limit sent');
    assert.deepEqual(posts(calls, '/v2/settings')[0], {
      bricklink_consumer_key: 'ck',
      bricklink_consumer_secret: 'cs',
      bricklink_token: 'tok',
      bricklink_token_secret: 'ts',
    });
    assert.deepEqual(posts(calls, '/v2/admin/api-limits')[0], { bricklink: 3000 });
    assert.ok(await waitFor(() => status(d, 'btn-sav-bl') === 'Gespeichert ✓'), status(d, 'btn-sav-bl'));
  } finally {
    w.close();
  }
});

test('emptied fields say removed', async () => {
  const { w, d } = await settings({});
  try {
    d.getElementById('rb-key').value = '';
    d.getElementById('btn-sav-rb').click();
    assert.ok(
      await waitFor(() => status(d, 'btn-sav-rb') === 'Zugang entfernt — die Felder sind leer.'),
      status(d, 'btn-sav-rb'),
    );
  } finally {
    w.close();
  }
});

test('single values save on change and confirm at the field', async () => {
  const { w, d, calls } = await settings({
    '/v2/admin/cache-ttl': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ req) =>
      req.method === 'POST' ? { success: true, ttl: '168' } : { success: true, ttl: '24' },
    '/v2/admin/default-condition': { success: true, condition: 'U' },
  });
  try {
    /** @param {string} id @param {string} value */
    const change = (id, value) => {
      d.getElementById(id).value = value;
      d.getElementById(id).dispatchEvent(new w.Event('change', { bubbles: true }));
    };
    change('mon-cache-ttl', '168');
    change('mon-default-currency', 'CHF');
    change('mon-default-condition', 'U');
    assert.ok(await waitFor(() => posts(calls, '/v2/admin/default-condition').length === 1), 'condition sent');
    assert.deepEqual(posts(calls, '/v2/admin/cache-ttl')[0], { ttl: '168' });
    assert.deepEqual(posts(calls, '/v2/settings')[0], { default_currency: 'CHF' });
    assert.deepEqual(posts(calls, '/v2/admin/default-condition')[0], { condition: 'U' });
    for (const id of ['mon-cache-ttl', 'mon-default-currency', 'mon-default-condition'])
      assert.ok(await waitFor(() => status(d, id) === 'Gespeichert ✓'), `${id}: ${status(d, id)}`);
  } finally {
    w.close();
  }
});

test('clearing prices names what is lost, then asks', async () => {
  const { w, d, calls } = await settings({
    '/v2/admin/cache-stats': {
      success: true,
      db_pool: {},
      prices: 812,
      subsets: 3,
      catalog: 40,
      price_stale: 0,
      rate_limits: null,
    },
    '/v2/admin/cache-clear': { success: true, message: 'ok' },
  });
  try {
    d.getElementById('btn-clr-prices').click();
    assert.ok(await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')), 'asks first');
    assert.match(d.getElementById('cd-msg').textContent, /Löscht 812 gespeicherte Marktpreise/);
    assert.ok(!calls.some(c => c.url.endsWith('/v2/admin/cache-clear')), 'not before the answer');
    d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => d.getElementById('toasts').textContent.includes('Gespeicherte Preise gelöscht')));
    assert.deepEqual(posts(calls, '/v2/admin/cache-clear')[0], {}, 'only the prices');
  } finally {
    w.close();
  }
});

test('checking a source shows the reason of a refusal', async () => {
  const { w, d } = await settings({
    '/v2/settings/test-source': {
      $status: 400,
      success: false,
      code: 'source_rejected',
      error: 'Brickset lehnt den Schlüssel ab',
    },
  });
  try {
    d.querySelector('[data-click="checkSettingsSource"][data-arg="brickset"]').click();
    const box = d.getElementById('check-brickset');
    assert.ok(await waitFor(() => box.classList.contains('source-error')), box.className);
    assert.equal(box.textContent, 'Brickset lehnt den Schlüssel ab');
  } finally {
    w.close();
  }
});

test('Brick Owl: the key saves alone, and a refused choice of the service springs back', async () => {
  const {
    w,
    d,
    calls,
    waitFor: wait,
  } = await settings({
    '/v2/settings': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ req) =>
      req.method === 'POST' && String(req.body).includes('price_service')
        ? { $status: 400, success: false, error: 'Für Brick Owl fehlt der API-Schlüssel.', code: 'invalid' }
        : { success: true },
  });
  try {
    const choice = d.getElementById('mon-price-service');
    assert.equal(choice.value, 'bricklink', 'an installation without a choice uses BrickLink');
    choice.value = 'brickowl';
    choice.dispatchEvent(new w.Event('change', { bubbles: true }));
    assert.ok(await wait(() => choice.value === 'bricklink'), 'the refused choice stayed');
    d.getElementById('bo-key').value = 'geheim';
    d.getElementById('btn-sav-bo').click();
    assert.ok(await wait(() => status(d, 'btn-sav-bo') === 'Gespeichert ✓'), status(d, 'btn-sav-bo'));
    assert.deepEqual(posts(calls, '/v2/settings'), [{ price_service: 'brickowl' }, { brickowl_api_key: 'geheim' }]);
    assert.ok(await wait(() => posts(calls, '/v2/admin/api-limits').length === 1), 'limit sent');
    assert.deepEqual(posts(calls, '/v2/admin/api-limits')[0], { brickowl: 5000 });
  } finally {
    w.close();
  }
});
