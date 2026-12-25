/**
 * The voucher list on the real bundle in jsdom (with styles.css where visibility matters): „kein PDF“ stands there visibly,
 * delete is a named button like its neighbours; without vouchers there is no sum, no “query all” and no
 * export.
 *
 * Counter-checks (measured 02.11.2026, each on its own):
 *   A  voucher-nopdf again only „—“ with .vh text → red: “vouchers …”
 *   B  the hiding of [data-only-with-vouchers] removed in loadVouchers()
 *      → red: “without vouchers …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openUi, view, waitFor } = require('../helpers/ui');

const STYLE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'styles.css'), 'utf8');
const withStyle = (/** @type {import('../helpers/ui').UiWindow} */ w) =>
  w.document.addEventListener('DOMContentLoaded', () => {
    const s = w.document.createElement('style');
    s.textContent = STYLE;
    w.document.head.append(s);
  });
/** @param {import('../helpers/ui').UiWindow} w @param {Element | null} e */
const closed = (w, e) => {
  for (let x = e; x && x.nodeType === 1; x = x.parentElement) if (w.getComputedStyle(x).display === 'none') return true;
  return false;
};

const VOUCHER = {
  id: 3,
  number: '6123456789012',
  pin: '4711',
  amount: 50,
  currency: 'CHF',
  has_pdf: false,
  balance_checked_at: /** @type {null} */ (null),
};

test('vouchers: row and actions', async () => {
  const o = await openUi({ '/v2/vouchers': { success: true, vouchers: [VOUCHER] } }, { before: withStyle });
  try {
    await view(o.w, 'vouchers');
    await waitFor(() => o.d.querySelector('.voucher-row'));
    const row = o.d.querySelector('.voucher-row');
    assert.match(row.querySelector('.voucher-nopdf').textContent.trim(), /^ohne PDF$/);
    const remove = row.querySelector('[data-click="deleteVoucher"]');
    const edit = row.querySelector('[data-click="editVoucher"]');
    // Both labeled (UI check 6, M7), delete marked as danger.
    assert.equal(remove.className, edit.className + ' v-btn-danger');
    assert.deepEqual([edit.textContent.trim(), remove.textContent.trim()], ['Bearbeiten', 'Löschen']);
    for (const e of o.d.querySelectorAll('[data-only-with-vouchers]')) assert.equal(closed(o.w, e), false);
  } finally {
    o.w.close();
  }
});

test('without vouchers: no sum, no “query all”, no export', async () => {
  const o = await openUi({ '/v2/vouchers': { success: true, vouchers: [] } }, { before: withStyle });
  try {
    await view(o.w, 'vouchers');
    await waitFor(() => o.d.querySelector('.voucher-empty'));
    const parts = [...o.d.querySelectorAll('[data-only-with-vouchers]')];
    assert.equal(parts.length, 3);
    assert.deepEqual(
      parts.map(e => closed(o.w, e)),
      [true, true, true],
    );
    assert.equal(closed(o.w, o.d.querySelector('[data-click="exportVouchers"]')), true);
  } finally {
    o.w.close();
  }
});
