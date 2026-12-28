/**
 * What the set dialog (views/gallery/set-detail.js) makes of the server's less common answers: an
 * error that is not 404, no connection (the collection's copy stands in), a refused or degraded save,
 * several purchases removed at once, a new copy without or with a real price, the price history, the
 * delete button and the backdrop.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  in openModal() `fromCache` always undefined → red: “without a connection the collection copy
 *      opens”
 *   B  detailFailed() treats every failure as 404 → red: “a server error is shown, not offered for adding”
 *   H  the else branch with marketFromTile() removed in set-detail.js → red: “without a connection …” (no price)
 *
 * Counter-checks (19.12.2026, intended):
 *   C  changeQuantity() ignores `degraded` → red: “a save without market price says the price follows”
 *   D  reportRemovedPurchase() always names the first purchase → red: “several removed purchases are
 *      counted”
 *   E  reportNewCopies() always says “estimated” → red: “a new copy without price says so”
 *   F  the `ph.success` branch of loadSetFollowups() replaced by the no-history text → red: “the price
 *      history draws a chart”
 *   G  btn-md closes without delSet() → red: “delete in the dialog closes it”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor, tick } = require('../helpers/ui');

const SN = '10497-1';
const set = (/** @type {number} */ quantity, o = {}) => ({
  set_number: SN,
  name: 'Galaxy Explorer',
  theme: 'Icons',
  year: 2022,
  pieces: 1254,
  minifigs: 4,
  quantity,
  conditions: ['N'],
  added_at: '2026-11-01T10:00:00Z',
  instructions: /** @type {unknown[]} */ ([]),
  ...o,
});
const acq = (/** @type {number} */ id, o = {}) => ({
  id,
  quantity: 1,
  purchase_price: 99.9,
  condition: 'N',
  created_at: '2026-11-01T10:00:00Z',
  owner_user_id: 1,
  price_estimated: false,
  currency: 'EUR',
  account_price: 99.9,
  ...o,
});

/**
 * @param {{ quantity?: number, put?: (body: any, st: { quantity: number }) => object,
 *   acqs?: (st: { quantity: number }) => object[], answers?: object }} [o]
 */
function server(o = {}) {
  const st = { quantity: o.quantity ?? 1, puts: /** @type {any[]} */ ([]) };
  const answers = {
    '/v2/sets': { success: true, sets: [set(st.quantity)], total: 1, themes: /** @type {unknown[]} */ ([]) },
    [`/v2/sets/${SN}`]: (/** @type {string} */ _u, /** @type {import('../helpers/ui').UiRequest} */ req) => {
      if (req.method === 'DELETE') return { success: true, trash: [9] };
      if (req.method !== 'PUT') return { success: true, set: set(st.quantity) };
      const body = JSON.parse(req.body);
      st.puts.push(body);
      const answer = o.put ? o.put(body, st) : { success: true };
      if (/** @type {any} */ (answer).success) st.quantity = body.quantity ?? st.quantity + body.quantity_delta;
      return { quantity: st.quantity, ...answer };
    },
    [`/v2/sets/${SN}/acquisitions`]: () => ({
      success: true,
      acquisitions: o.acqs ? o.acqs(st) : Array.from({ length: st.quantity }, (_, i) => acq(i + 1)),
    }),
    ...o.answers,
  };
  return { st, answers };
}

/** @param {import('../helpers/ui').Answers} answers */
async function openSet(answers) {
  const o = await openUi(answers);
  await waitFor(() => o.d.querySelector('#gallery [data-click="openModal"]'));
  o.d.querySelector('#gallery [data-click="openModal"]').click();
  return o;
}
const toasts = (/** @type {import('../helpers/ui').UiDocument} */ d) => d.getElementById('toasts').textContent;
const isOpen = (/** @type {import('../helpers/ui').UiDocument} */ d) =>
  d.getElementById('set-modal').classList.contains('open');

test('without a connection the collection copy opens with the market price of its tile', async () => {
  let offline = false;
  const known = { ...set(1), tile_price: 120, tile_source: 'market', tile_pnl_pct: 20, avg_purchase_price: 100 };
  const { answers } = server({
    answers: {
      '/v2/sets': { success: true, sets: [known], total: 1, themes: [] },
      [`/v2/sets/${SN}/price-history`]: () => {
        throw new TypeError('Failed to fetch');
      },
    },
  });
  const real = /** @type {Function} */ (answers[`/v2/sets/${SN}`]);
  answers[`/v2/sets/${SN}`] = (/** @type {string} */ u, /** @type {any} */ r) => {
    if (offline) throw new TypeError('Failed to fetch');
    return real(u, r);
  };
  const o = await openUi(answers);
  try {
    await waitFor(() => o.d.querySelector('#gallery [data-click="openModal"]'));
    offline = true;
    o.d.querySelector('#gallery [data-click="openModal"]').click();
    assert.ok(await waitFor(() => /Offline|offline|Verbindung/.test(toasts(o.d))), toasts(o.d));
    assert.ok(isOpen(o.d), 'the dialog stays open');
    assert.equal(o.d.getElementById('m-tit').textContent, 'Galaxy Explorer');
    const market = () => o.d.getElementById('m-market-rows')?.textContent || '';
    assert.ok(await waitFor(() => /120/.test(market())), market());
  } finally {
    o.w.close();
  }
});

test('a server error is shown, not offered for adding', async () => {
  const { answers } = server({
    answers: {
      [`/v2/sets/${SN}`]: { $status: 500, success: false, error: 'Datenbank weg', code: 'internal' },
    },
  });
  const o = await openSet(answers);
  try {
    assert.ok(await waitFor(() => toasts(o.d).includes('Datenbank weg')), toasts(o.d));
    assert.equal(isOpen(o.d), false, 'the dialog closes again');
    assert.ok(
      ![...o.d.querySelectorAll('#toasts button')].some(b => /hinzufügen/i.test(b.textContent)),
      'no offer to add a set the server failed to read',
    );
  } finally {
    o.w.close();
  }
});

test('a refused save names the reason', async () => {
  const { answers, st } = server({
    put: () => ({ $status: 409, success: false, error: 'Bestand gesperrt', code: 'conflict' }),
  });
  const o = await openSet(answers);
  try {
    await waitFor(() => o.d.getElementById('m-quantity'));
    o.d.querySelector('#m-quantity [data-click="mQtyInc"]').click();
    assert.ok(await waitFor(() => toasts(o.d).includes('Bestand gesperrt')), toasts(o.d));
    assert.equal(st.quantity, 1);
  } finally {
    o.w.close();
  }
});

test('a save without market price says the price follows; a new copy without price says so', async () => {
  const { answers } = server({
    put: () => ({ success: true, degraded: ['purchase-price'] }),
    acqs: st =>
      Array.from({ length: st.quantity }, (_, i) => acq(i + 1, { purchase_price: null, account_price: null })),
  });
  const o = await openSet(answers);
  try {
    await waitFor(() => o.d.getElementById('m-quantity'));
    o.d.querySelector('#m-quantity [data-click="mQtyInc"]').click();
    o.d.querySelector('#m-quantity [data-click="mQtyInc"]').click();
    assert.ok(await waitFor(() => /nachgetragen/.test(toasts(o.d))), toasts(o.d));
    assert.ok(await waitFor(() => /ohne Kaufpreis/.test(toasts(o.d))), toasts(o.d));
    assert.match(toasts(o.d), /2 Exemplare/);
  } finally {
    o.w.close();
  }
});

test('a new copy with a real price only says saved', async () => {
  const { answers } = server();
  const o = await openSet(answers);
  try {
    await waitFor(() => o.d.getElementById('m-quantity'));
    o.d.querySelector('#m-quantity [data-click="mQtyInc"]').click();
    assert.ok(await waitFor(() => /Gespeichert/.test(toasts(o.d))), toasts(o.d));
    assert.doesNotMatch(toasts(o.d), /geschätzt/);
  } finally {
    o.w.close();
  }
});

test('several removed purchases are counted', async () => {
  const { answers, st } = server({
    quantity: 3,
    put: () => ({ success: true, dropped: [acq(2), acq(3)], trash: 7 }),
  });
  const o = await openSet(answers);
  try {
    await waitFor(() => o.d.getElementById('m-quantity'));
    o.d.getElementById('m-qty').value = '1';
    o.d.getElementById('m-qty').dispatchEvent(new o.w.Event('change', { bubbles: true }));
    o.d.querySelector('#set-modal [data-dialog-close]').click();
    assert.ok(await waitFor(() => st.puts.length === 1), 'saved on closing');
    assert.ok(await waitFor(() => /2 Käufe|2 Kauf/.test(toasts(o.d))), toasts(o.d));
    const undo = [...o.d.querySelectorAll('#toasts button')].find(b => b.textContent.includes('Rückgängig'));
    assert.ok(undo, 'undo offered');
  } finally {
    o.w.close();
  }
});

test('minus stops at one copy', async () => {
  const { answers, st } = server();
  const o = await openSet(answers);
  try {
    await waitFor(() => o.d.getElementById('m-quantity'));
    o.d.querySelector('#m-quantity [data-click="mQtyDec"]').click();
    await tick(500);
    assert.equal(o.d.getElementById('m-qty').value, '1');
    assert.equal(st.puts.length, 0, 'nothing to save');
  } finally {
    o.w.close();
  }
});

test('the price history draws a chart, a missing one says so', async () => {
  const history = {
    success: true,
    currency: 'EUR',
    history_new: [
      { recorded_at: '2026-10-01T00:00:00Z', avg_price: 120, qty_avg_price: 118 },
      { recorded_at: '2026-11-01T00:00:00Z', avg_price: 130, qty_avg_price: 128 },
    ],
    history_used: /** @type {unknown[]} */ ([]),
    chart: {
      x: ['2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z'],
      values: [
        {
          name: 'N',
          firstRealIndex: 0,
          values: [
            { x: '2026-10-01T00:00:00Z', y: 120 },
            { x: '2026-11-01T00:00:00Z', y: 130 },
          ],
        },
      ],
    },
  };
  for (const [answer, check] of /** @type {const} */ ([
    [history, (/** @type {Element} */ el) => !!el.querySelector('svg')],
    [
      { $status: 404, success: false, error: 'keine', code: 'not_found' },
      (/** @type {Element} */ el) => /Verlaufsdaten/.test(el.textContent || ''),
    ],
  ])) {
    const { answers } = server({ answers: { [`/v2/sets/${SN}/price-history`]: answer } });
    const o = await openSet(answers);
    try {
      const el = () => o.d.getElementById('m-sparkline-content');
      assert.ok(await waitFor(() => el() && check(el())), el()?.innerHTML);
    } finally {
      o.w.close();
    }
  }
});

test('delete in the dialog closes it; the backdrop closes too', async () => {
  const { answers } = server();
  const o = await openSet(answers);
  try {
    await waitFor(() => o.d.getElementById('m-quantity'));
    o.d.getElementById('btn-md').click();
    assert.ok(await waitFor(() => o.calls.some(c => c.method === 'DELETE' && c.url.includes(`/v2/sets/${SN}`))));
    assert.ok(await waitFor(() => !isOpen(o.d)), 'the dialog closes after deleting');
    o.d.querySelector('#gallery [data-click="openModal"]').click();
    assert.ok(await waitFor(() => o.d.getElementById('m-quantity') && isOpen(o.d)));
    const backdrop = o.d.getElementById('set-modal');
    backdrop.dispatchEvent(new o.w.MouseEvent('click', { bubbles: true }));
    assert.equal(isOpen(o.d), false, 'a click beside the dialog closes it');
  } finally {
    o.w.close();
  }
});
