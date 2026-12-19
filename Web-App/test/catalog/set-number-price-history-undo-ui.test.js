/**
 * Findings of UI check 6 (03.11.2026), on the real bundle in jsdom: what the
 * UI makes of server responses and clicks.
 *
 * Counter-checks (measured 03.11.2026, each on its own):
 *   A  `if (await checkUnknown(num)) return;` removed in addSet() → red:
 *      “unknown set number” (creates immediately)
 *   B  filter on purchase days removed in priceChartSVG → red: “price history”
 *      (curve with 3 instead of 2 points)
 *   C  data-change="saveCurrency" removed on the currency field → red:
 *      “account: currency applies immediately”
 *   D  undo removed in the toast of deleteWantedItem → red: “delete pending item”
 *   (all eight measured: each exactly the named test red, the others green)
 *   E  COUNTRY_CURRENCY['de-CH'] set to EUR → red: “vouchers: currency of the issuing country”
 *   F  createAlert without the -1 addition → red: “create price alert in its view”
 *   G  hint column of the job row without the error box → red: “background jobs”
 *   H  fmtDate in English again 2-digit numeric → red: “date in English”
 *   I  (05.11.2026, UI check 17 M5) prompt before the currency change removed from
 *      saveCurrency → red: “account: currency applies immediately” (no
 *      dialog with „Marktpreise“)
 *   J  (12.11.2026, UX check 19 M3: schedule fields now in the
 *      settings) the check for HH:MM removed in saveJobTime → red:
 *      “background jobs” (aria-invalid missing)
 *   K  (15.12.2026) saveCurrency back on POST /settings instead of the account route PUT /settings
 *      → red: “account: currency applies immediately”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, view, waitFor, tick } = require('../helpers/ui');

/** @param {Element} el */
const text = el => (el?.textContent || '').replace(/\s+/g, ' ').trim();
const SET = {
  set_number: '21318-1',
  name: 'Tree House',
  theme: 'Ideas',
  year: 2019,
  quantity: 1,
  conditions: ['N'],
  avg_purchase_price: 199.99,
  last_purchase: '2026-06-01T10:00:00Z',
  added_at: '2026-11-01T10:00:00Z',
  instructions: /** @type {unknown[]} */ ([]),
};

test('unknown set number: ask first, then create', async () => {
  const { w, d, calls } = await openUi({
    '/v2/catalog/sets/99999-1': {
      $status: 404,
      success: false,
      code: 'set_not_in_catalog',
      error: 'Set nicht im Katalog',
    },
  });
  try {
    d.querySelector('button[data-click="openCapture"][data-arg="set"]').click();
    d.getElementById('add-num').value = '99999';
    d.getElementById('btn-add').click();
    await waitFor(() => !d.getElementById('add-unknown').hidden);
    assert.match(text(d.getElementById('add-unknown')), /99999-1 ist im Katalog \(noch\) unbekannt/);
    assert.equal(text(d.getElementById('btn-add')), 'Trotzdem anlegen');
    assert.equal(
      calls.some(a => a.url.includes('add-stream')),
      false,
      'created without a confirmation prompt',
    );
    d.getElementById('btn-add').click();
    await waitFor(() => calls.some(a => a.url.includes('add-stream')));
    assert.ok(
      calls.some(a => a.url.includes('add-stream')),
      'not created after the confirmation',
    );
  } finally {
    w.close();
  }
});

test('price history: purchase price as a point, not as the start of the curve', async () => {
  const pastEntries = [
    { recorded_at: '2026-06-01', avg_price: 199.99, is_purchase_price: true },
    { recorded_at: '2026-09-01', avg_price: 186 },
    { recorded_at: '2026-10-01', avg_price: 190 },
  ];
  const { w, d } = await openUi({
    '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] },
    '/v2/sets/21318-1': { success: true, set: SET },
    '/v2/sets/21318-1/price-history': {
      success: true,
      currency: 'EUR',
      history_new: pastEntries,
      history_used: [],
      by_condition: { N: { purchase_price: 199.99, market_price: 190 } },
      chart: {
        x: pastEntries.map(h => h.recorded_at),
        values: [
          { name: 'N', firstRealIndex: 0, values: pastEntries.map(h => ({ x: h.recorded_at, y: h.avg_price })) },
        ],
      },
    },
  });
  try {
    await waitFor(() => d.querySelector('#gallery [data-click="openModal"]'));
    d.querySelector('#gallery [data-click="openModal"]').click();
    await waitFor(() => d.querySelector('#set-modal svg.chart-price'), 4000);
    const line = d.querySelector('#set-modal svg.chart-price polyline');
    assert.equal(line.getAttribute('points').trim().split(/\s+/).length, 2, 'purchase price in the market curve');
    assert.equal(d.querySelectorAll('#set-modal .purchase-dot').length, 1);
  } finally {
    w.close();
  }
});

test('account: currency applies immediately, password has its own button', async () => {
  const { w, d, calls } = await openUi({
    '/v2/auth/profile': { success: true, user: { username: 'anna', email: 'anna@example.org', email_verified: true } },
  });
  try {
    await view(w, 'profile');
    const field = d.getElementById('s-cur');
    field.value = 'CHF';
    field.dispatchEvent(new w.Event('change', { bubbles: true }));
    // Before the change a prompt says that the market prices are reloaded.
    assert.ok(
      await waitFor(() => d.getElementById('confirm-modal').classList.contains('open')),
      'confirmation prompt before the currency change',
    );
    assert.match(d.getElementById('cd-msg').textContent, /Marktpreise/);
    d.getElementById('cd-confirm').click();
    await waitFor(() => calls.some(a => a.method === 'PUT' && a.url.endsWith('/v2/settings') && /CHF/.test(a.body)));
    await waitFor(() => !d.getElementById('confirm-modal').classList.contains('open'));
    assert.ok(
      calls.some(a => a.method === 'PUT' && a.url.endsWith('/v2/settings') && JSON.parse(a.body).currency === 'CHF'),
    );
    d.getElementById('pw-n').value = d.getElementById('pw-r').value = 'neu-Passwort-1';
    d.getElementById('btn-sav-pw').click();
    assert.ok(await waitFor(() => calls.some(a => a.url.endsWith('/v2/auth/change-password'))), 'no password request');
    assert.equal(
      calls.some(a => a.url.endsWith('/v2/auth/profile') && a.method === 'PUT'),
      false,
      'password saves the profile along with it',
    );
  } finally {
    w.close();
  }
});

test('delete pending item: undo creates it again', async () => {
  const { w, d, calls } = await openUi({
    '/v2/wanted': (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ o) =>
      o.method === 'POST'
        ? { success: true, item: { set_number: '10276-1', condition: 'N', user_id: 1, name: 'Colosseum' } }
        : { success: true, item: [{ set_number: '10276-1', condition: 'N', user_id: 1, name: 'Colosseum' }] },
  });
  try {
    await switchTab(w, 'wanted');
    await waitFor(() => d.querySelector('.mk-row .delbtn'));
    d.querySelector('.mk-row .delbtn').click();
    await waitFor(() => [...d.querySelectorAll('#toasts button')].some(b => /Rückgängig/.test(b.textContent)));
    [...d.querySelectorAll('#toasts button')].find(b => /Rückgängig/.test(b.textContent)).click();
    await waitFor(() => calls.some(a => a.method === 'POST' && a.url.endsWith('/v2/wanted')));
    const fresh = calls.find(a => a.method === 'POST' && a.url.endsWith('/v2/wanted'));
    assert.ok(fresh);
    assert.deepEqual(JSON.parse(fresh.body), { set_number: '10276-1', condition: 'N', owner_user_id: 1 });
  } finally {
    w.close();
  }
});

test('vouchers: currency of the issuing country, deviation named', async () => {
  const { w, d } = await openUi({
    '/v2/settings/raw': {
      success: true,
      settings: { currency: 'EUR', language: 'de', rebrickable_api_key: 'probe', voucher_country: 'de-CH' },
    },
    '/v2/vouchers': {
      success: true,
      vouchers: [{ id: 3, number: '6123456789012', pin: '', amount: 50, currency: 'EUR', has_pdf: false }],
    },
  });
  try {
    await view(w, 'vouchers');
    await waitFor(() => d.querySelector('.voucher-row'));
    assert.equal(d.getElementById('v-currency').value, 'CHF');
    assert.match(text(d.querySelector('.voucher-deviation')), /Andere Währung als das Ausgabeland \(CHF\)/);
    assert.match(text(d.getElementById('voucher-country-currency')), /CHF/);
  } finally {
    w.close();
  }
});

test('create price alert in its view', async () => {
  const { w, d, calls } = await openUi({ '/v2/alerts': { success: true, alerts: [] } });
  try {
    await view(w, 'alerts');
    d.getElementById('alert-new-set').value = '10294';
    d.getElementById('alert-new-price').value = '599,90';
    d.getElementById('alert-new-button').click();
    await waitFor(() => calls.some(a => a.method === 'PUT' && a.url.includes('/alert')));
    const callFn = calls.find(a => a.method === 'PUT' && a.url.includes('/alert'));
    assert.ok(callFn);
    assert.match(callFn.url, /\/v2\/sets\/10294-1\/alert$/);
    assert.deepEqual(JSON.parse(callFn.body), { direction: 'below', threshold: 599.9, condition: 'N' });
  } finally {
    w.close();
  }
});

test('background jobs: labeled columns, error in the row, time in 24 h', async () => {
  const { w, d, calls } = await openUi({
    '/v2/admin/job-status': { success: true, job: { running: false } },
    '/v2/admin/jobs': {
      success: true,
      jobs: { csvImport: { status: 'done', label: 'CSV' } },
      schedules: { csvImport: { type: 'daily', time: '03:00' } },
      db: { csv_cache: { parts: 5 }, bl_mapping: {} },
    },
    '/v2/admin/job-queue': {
      success: true,
      summary: [{ type: 'exchange_rates', status: 'error', count: 1 }],
      job_process: { running: true },
      pauses: [],
      image_demand: 0,
      jobs: [
        {
          id: '9',
          type: 'exchange_rates',
          status: 'error',
          error_message: 'ENOTFOUND ecb',
          attempts: 6,
          max_attempts: 6,
        },
      ],
    },
  });
  try {
    await switchTab(w, 'monitor');
    await waitFor(() => d.querySelector('#jobs-card table') && d.querySelector('#monitor-content table'));
    const headers = [...d.querySelectorAll('#jobs-card .mon-kinds th')].map(text);
    assert.deepEqual(headers, ['Art', 'Offen', 'Läuft', 'Aufgegeben', 'Nächster Lauf', 'Aktionen']);
    assert.ok(d.querySelector('#jobs-card tbody tr .error-box'), 'error not in the row of its job');
    assert.equal(d.querySelectorAll('#tab-monitor h1, #tab-monitor h2').length, 5);
    assert.match(text(d.querySelector('#monitor-content .mon-plan')), /03:00/);
    await switchTab(w, 'settings');
    await waitFor(() => d.querySelector('#settings-schedules input.mon-time'));
    const time = d.querySelector('#settings-schedules input.mon-time');
    assert.equal(time.type, 'text');
    time.value = '3:5';
    time.dispatchEvent(new w.Event('change', { bubbles: true }));
    await tick(30);
    assert.equal(time.getAttribute('aria-invalid'), 'true');
    time.value = '4:30';
    time.dispatchEvent(new w.Event('change', { bubbles: true }));
    await waitFor(() => calls.some(a => a.url.endsWith('/v2/admin/job-schedule')));
    assert.equal(
      JSON.parse(
        /** @type {import('../helpers/ui').UiCall} */ (calls.find(a => a.url.endsWith('/v2/admin/job-schedule'))).body,
      ).time,
      '04:30',
    );
  } finally {
    w.close();
  }
});

test('date in English with month names', async () => {
  const { w, d } = await openUi(
    { '/v2/sets': { success: true, sets: [SET], total: 1, themes: [] } },
    { language: 'en' },
  );
  try {
    await waitFor(() => d.querySelector('#gallery .tile-date'));
    assert.match(text(d.querySelector('#gallery .tile-date')), /\b(1 Jun 2026|Jun 1, 2026)\b/);
  } finally {
    w.close();
  }
});
