/**
 * The voucher list on the real bundle in jsdom (with styles.css where visibility matters): „kein PDF“ stands there visibly,
 * delete is a named button like its neighbours; without vouchers there is no sum, no “query all” and no
 * export.
 *
 * Counter-checks (measured 02.11.2026, each on its own):
 *   A  voucher-nopdf again only „—“ with .vh text → red: “vouchers …”
 *   B  the hiding of [data-only-with-vouchers] removed in loadVouchers()
 *      → red: “without vouchers …”
 *   C  `query.hidden = true` in loadVouchers() removed → red: “a server that does not ask LEGO …” (query all)
 *   D  `&& balanceLookup()` removed from row() (voucher-row.js) → red: the same (button of the card)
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

test('a server that does not ask LEGO offers no query and promises none', async () => {
  const checked = { ...VOUCHER, id: 4, has_pdf: true, balance_checked_at: '2026-11-27T02:00:00Z' };
  const answer = (/** @type {object[]} */ vouchers) => ({
    '/v2/vouchers': { success: true, vouchers, balance_lookup_off: true },
  });
  const o = await openUi(answer([VOUCHER, checked]), { before: withStyle });
  const empty = await openUi(answer([]), { before: withStyle });
  try {
    await view(o.w, 'vouchers');
    await waitFor(() => o.d.querySelector('.voucher-row'));
    assert.equal(o.d.querySelector('[data-click="queryBalance"]'), null);
    for (const e of [
      '[data-click="queryAllBalances"]',
      '#vouchers-remove-empty',
      '[data-i18n="vouchers.remove_empty_hint"]',
    ])
      assert.equal(closed(o.w, o.d.querySelector(e)), true, e);
    assert.equal(closed(o.w, o.d.querySelector('[data-click="exportVouchers"]')), false);
    const states = [...o.d.querySelectorAll('.voucher-status')].map(e => e.textContent.trim());
    assert.equal(states[0], 'ohne PDF', 'no “never queried” and no separator before it');
    assert.match(states[1], /^abgefragt am /, 'an earlier query keeps its date');
    await view(empty.w, 'vouchers');
    assert.ok(await waitFor(() => empty.d.querySelector('.voucher-first')));
    assert.doesNotMatch(empty.d.getElementById('vouchers-list').textContent, /bei LEGO/);
  } finally {
    empty.w.close();
    o.w.close();
  }
});
