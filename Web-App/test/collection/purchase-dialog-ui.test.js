/**
 * The purchase price dialog of a set (public/js/components/purchase-dialogs.js) on the real bundle in jsdom:
 * moving a row to another household member, deleting rows, and the reloads that keep the dialog true to
 * the server after a quantity, a rejected date or a read error.
 *
 * Counter-checks (measured 12.12.2026, each alone, reverted afterwards):
 *   A  in afterOwnerChange() closeAcqModal() removed → red: “moving a row to another member reports what came
 *      along and closes the dialog”
 *   B  in acqDelete() the `!ad.acquisitions?.length` close removed → red: “deleting the last row closes the
 *      dialog, deleting one of two redraws it”
 *   C  in loadAcqModal() the early end on a read error removed → red: “a read error is shown in the dialog …”
 *      (02.01.2027; also red with showError() alone: “Loading…” stays)
 *   H  (02.01.2027) backOnline() without the open dialogs → red: “without connection …”
 *   D  in acqSave() the reload after a rejected date removed → red: “a rejected date is reset to the stored
 *      value”
 *   E  in afterOwnerChange() the reload after a refusal removed → red: “a refused move is reported and the
 *      dialog shows the stored owner again”
 *   F  in acqSave() `field === 'qty'` dropped from the reload condition → red: “the row keeps the old price”
 *   H  in acqDelete() the `deletedWithUndo` line removed → red: “deleting the last row takes the set along …”;
 *      purchaseDeleteText() always `acq.delete_text` → red: the same (the question names no set); closeWithSet()
 *      without `acquisition.sn = null` and closeModal() → red: the same (the set's dialog opens again); the emits
 *      of acqDelete() after the early return → red: the same (no new list)
 *   G  showError() without the details argument → red: “a server error names its code only behind Details”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, waitFor } = require('../helpers/ui');

const SN = '10294-1';
const ROW = { id: 7, quantity: 1, condition: 'N', purchase_price: 129.99, created_at: '2026-06-01T10:00:00Z' };
const MEMBERS = {
  success: true,
  members: [
    { depth: 0, id: 1, username: 'anna', is_self: true },
    { depth: 1, id: 2, username: 'ben', is_self: false },
  ],
};
/** @param {{ quantity: number }[]} rows */
const list = rows => ({
  success: true,
  acquisitions: rows,
  totals: { quantity: rows.reduce((n, r) => n + r.quantity, 0), amount: 0 },
});

/**
 * The dialog opened over the given answers; `rows()` is what the server currently holds.
 * @param {{ rows?: () => { quantity: number }[], put?: (body: any) => object, del?: () => object, members?: object, read?: () => object }} o
 */
async function dialog({ rows, put, del, members = { success: true, members: [] }, read }) {
  /** @type {{ method: any; body: any; }[]} */
  const sent = [];
  const o = await openUi(
    {
      [`/v2/sets/${SN}/acquisitions`]: () => (read ? read() : list(rows())),
      [`/v2/sets/${SN}/acquisitions/7`]: (
        /** @type {string} */ _url,
        /** @type {import('../helpers/ui').UiRequest} */ opt,
      ) => {
        sent.push({ method: opt.method, body: opt.body ? JSON.parse(opt.body) : null });
        return opt.method === 'DELETE' ? del() : put(JSON.parse(opt.body));
      },
      '/v2/sets/household-members': members,
    },
    { language: 'en' },
  );
  const button = o.d.createElement('button');
  button.dataset.click = 'openAcqModal';
  button.dataset.arg = SN;
  o.d.body.append(button);
  button.click();
  const toasts = () => [...o.d.querySelectorAll('#toasts .toast')].map(t => t.textContent.trim()).join(' | ');
  const open = () => o.d.getElementById('acq-modal').classList.contains('open');
  return { ...o, sent, toasts, open };
}

test('moving a row to another member reports what came along and closes the dialog', async () => {
  const o = await dialog({
    rows: () => [ROW],
    members: MEMBERS,
    put: () => ({ success: true, parts: 3, minifigs: 1, source_emptied: false }),
  });
  try {
    assert.ok(await waitFor(() => o.d.querySelector('select[data-arg3="owner"]')), 'no owner choice with two members');
    const owner = o.d.querySelector('select[data-arg3="owner"]');
    assert.equal(owner.value, '1', 'the row belongs to the viewer');
    owner.value = '2';
    owner.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => o.sent.length === 1));
    assert.deepEqual(o.sent[0].body, { owner_user_id: 2 });
    assert.ok(await waitFor(() => /Purchase price moved — 3 parts and 1 minifig/.test(o.toasts())), o.toasts());
    assert.equal(o.open(), false, 'the dialog closes after the move');
  } finally {
    o.w.close();
  }
});

test('a refused move is reported and the dialog shows the stored owner again', async () => {
  let reads = 0;
  const o = await dialog({
    rows: () => {
      reads++;
      return [ROW];
    },
    members: MEMBERS,
    put: () => ({ $status: 409, success: false, error: 'Not your row', code: 'conflict' }),
  });
  try {
    assert.ok(await waitFor(() => o.d.querySelector('select[data-arg3="owner"]')));
    const owner = o.d.querySelector('select[data-arg3="owner"]');
    owner.value = '2';
    owner.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => /Not your row/.test(o.toasts())), o.toasts());
    assert.ok(await waitFor(() => reads === 2), 'the dialog is read again');
    assert.equal(o.d.querySelector('select[data-arg3="owner"]').value, '1');
    assert.equal(o.open(), true);
  } finally {
    o.w.close();
  }
});

test('deleting the last row closes the dialog, deleting one of two redraws it', async () => {
  const second = { ...ROW, id: 8, purchase_price: 99 };
  let rows = [ROW, second];
  const o = await dialog({
    rows: () => rows,
    del: () => {
      rows = rows.filter(r => r.id !== 7);
      return { success: true, new_quantity: rows.length };
    },
  });
  try {
    assert.ok(await waitFor(() => o.d.getElementById('acq-row-7')));
    o.d.querySelector('[data-click="acqDelete"][data-arg2="7"]').click();
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal')?.classList.contains('open')), 'no question');
    o.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => !o.d.getElementById('acq-row-7')), 'the deleted row stays');
    assert.ok(o.d.getElementById('acq-row-8'), 'the other row is gone');
    assert.equal(o.open(), true, 'one row left: the dialog stays');
    assert.equal(o.sent[0].method, 'DELETE');
  } finally {
    o.w.close();
  }
  rows = [ROW];
  const last = await dialog({
    rows: () => rows,
    del: () => {
      rows = [];
      return { success: true, new_quantity: 0 };
    },
  });
  try {
    assert.ok(await waitFor(() => last.d.getElementById('acq-row-7')));
    last.d.querySelector('[data-click="acqDelete"][data-arg2="7"]').click();
    assert.ok(await waitFor(() => last.d.getElementById('confirm-modal')?.classList.contains('open')));
    last.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => !last.open()), 'the empty dialog stays open');
  } finally {
    last.w.close();
  }
});

test('deleting the last row takes the set along: the question says so, undo is offered, the list reloads', async () => {
  let rows = [ROW];
  const o = await dialog({
    rows: () => rows,
    del: () => {
      rows = [];
      return { success: true, new_quantity: 0, trash: [41] };
    },
  });
  try {
    assert.ok(await waitFor(() => o.d.getElementById('acq-row-7')));
    o.d.querySelector('[data-click="acqDelete"][data-arg2="7"]').click();
    assert.ok(await waitFor(() => o.d.getElementById('confirm-modal')?.classList.contains('open')));
    assert.match(o.d.getElementById('confirm-modal').textContent, new RegExp(`“${SN}” is deleted with it`));
    const lists = () => o.calls.filter(c => /\/v2\/sets\?/.test(c.url)).length;
    const before = lists();
    o.d.getElementById('cd-confirm').click();
    assert.ok(await waitFor(() => !o.open()), 'the empty dialog stays open');
    assert.ok(await waitFor(() => lists() > before), 'the list was not fetched again');
    assert.equal(o.d.getElementById('set-modal').classList.contains('open'), false, 'the dialog of a set that is gone');
    const toast = o.d.querySelector('#toasts [data-trash="41"]');
    assert.ok(toast, o.toasts());
    assert.ok(toast.querySelector('[data-undo]'), 'no undo');
  } finally {
    o.w.close();
  }
});

test('a read error is shown in the dialog, not an empty list, and can be tried again', async () => {
  let broken = true;
  const o = await dialog({
    read: () => (broken ? { $status: 500, success: false, error: 'Database away', code: 'internal' } : list([ROW])),
  });
  try {
    const body = o.d.getElementById('acq-modal-body');
    assert.ok(await waitFor(() => body.querySelector('[role="alert"]')), body.textContent);
    assert.match(body.textContent, /Database away/);
    assert.doesNotMatch(body.textContent, /Loading|^—$/);
    broken = false;
    body.querySelector('[role="alert"] button').click();
    assert.ok(await waitFor(() => o.d.getElementById('acq-price-7')), 'the rows after trying again');
  } finally {
    o.w.close();
  }
});

test('without connection the dialog says so, and loads once it is back', async () => {
  let offline = true;
  const o = await dialog({
    read: () => {
      if (offline) throw new TypeError('Failed to fetch');
      return list([ROW]);
    },
  });
  try {
    const body = o.d.getElementById('acq-modal-body');
    assert.ok(await waitFor(() => /No connection to the server/.test(body.textContent)), body.textContent);
    offline = false;
    o.w.dispatchEvent(new o.w.Event('online'));
    assert.ok(await waitFor(() => o.d.getElementById('acq-price-7')), 'the rows without a click');
  } finally {
    o.w.close();
  }
});

test('a server error names its code only behind Details', async () => {
  const o = await dialog({ rows: () => [ROW], put: () => ({ success: true }) });
  // A proxy's error page: no JSON, so the app has nothing but the status to go on.
  const fetchJson = o.w.fetch;
  o.w.fetch = async (/** @type {string} */ url, /** @type {{ method?: string }} */ opt = {}) =>
    opt.method === 'PUT'
      ? { ok: false, status: 502, headers: { get: () => 'text/html' }, json: async () => JSON.parse('<html>') }
      : fetchJson(url, opt);
  try {
    assert.ok(await waitFor(() => o.d.getElementById('acq-date-field-7')));
    const field = o.d.getElementById('acq-date-field-7');
    field.value = '2026-05-01';
    field.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => /server has a problem/.test(o.toasts())), o.toasts());
    const toast = o.d.querySelector('#toasts .toast.error');
    assert.doesNotMatch(toast.querySelector('.toast-text').firstChild.textContent, /502/);
    assert.equal(toast.querySelector('.toast-details > p')?.textContent, 'Error code 502');
  } finally {
    o.w.close();
  }
});

test('a rejected date is reset to the stored value', async () => {
  let reads = 0;
  const o = await dialog({
    rows: () => {
      reads++;
      return [ROW];
    },
    put: () => ({ $status: 400, success: false, error: 'Date in the future', code: 'invalid' }),
  });
  try {
    assert.ok(await waitFor(() => o.d.getElementById('acq-date-field-7')));
    const field = o.d.getElementById('acq-date-field-7');
    field.value = '2026-05-01';
    field.dispatchEvent(new o.w.Event('change', { bubbles: true }));
    assert.ok(await waitFor(() => /Date in the future/.test(o.toasts())), o.toasts());
    assert.deepEqual(o.sent[0].body, { date: '2026-05-01' });
    assert.ok(await waitFor(() => reads === 2), 'the dialog is not read again');
    assert.equal(o.d.getElementById('acq-date-field-7').value, '2026-06-01');
  } finally {
    o.w.close();
  }
});

test('a new quantity reloads the dialog with what the server stored', async () => {
  let rows = [ROW];
  const o = await dialog({
    rows: () => rows,
    // The row's price is the total paid: three copies at the old unit price.
    put: body => {
      rows = [{ ...ROW, quantity: body.quantity, purchase_price: 389.97 }];
      return { success: true };
    },
  });
  try {
    assert.ok(await waitFor(() => o.d.getElementById('acq-quantity-7')));
    const field = o.d.getElementById('acq-quantity-7');
    field.value = '3';
    field.dispatchEvent(new o.w.FocusEvent('blur'));
    assert.ok(await waitFor(() => o.sent.length === 1));
    assert.deepEqual(o.sent[0].body, { quantity: 3 });
    assert.ok(await waitFor(() => o.d.getElementById('acq-total-qty')?.textContent === '3'), 'the sum stays at 1');
    assert.ok(
      await waitFor(() => o.d.getElementById('acq-price-7')?.value === '389.97'),
      `the row keeps the old price: ${o.d.getElementById('acq-price-7')?.value}`,
    );
  } finally {
    o.w.close();
  }
});
