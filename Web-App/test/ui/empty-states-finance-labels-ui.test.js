/**
 * Empty states and finance labels, real bundle in jsdom:
 *   - an empty collection offers an import button for the phone (where the menu is only •••), with the menu's
 *     own word and icon, that opens the import menu;
 *   - finances without data hide the fold-out «Kaufpreise und Preisspanne»;
 *   - the status column only shows rows that deviate (no check mark for a normal price);
 *   - profit/loss against the purchase price and the market value's change carry distinct labels.
 *
 * Counter-checks (measured 08.12.2026, each alone, bundle rebuilt):
 *   A  `second:` removed from galleryEmpty (set-cards.js) → red: “empty collection: own import button”
 *   E  (11.12.2026) the button again with its own text and the import icon → red: the same test (two
 *      different „Importieren“)
 *   F  (17.12.2026) gallery.empty_hint again with „oder einer BrickLink-XML-Liste“ → red: the same test
 *   B  in finances.js `G('fin-more').hidden = empty;` removed → red: “finances without data: no fold-out”
 *   C  priceStatusBadge again returns the check mark for a normal price → red: “status column only for deviations, …”
 *   D  in value-curve.js the badge again before the period label → red:
 *      “status column only for deviations, percentages labelled apart”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor, tick } = require('../helpers/ui');
const { overview } = require('../helpers/overview');

test('empty collection: own import button', async () => {
  const o = await openUi();
  try {
    assert.ok(await waitFor(() => o.d.querySelector('#gallery .empty')), 'no empty state');
    const btn = o.d.querySelector('#gallery .empty [data-click="importInto"]');
    assert.ok(btn, 'no import button in the empty state');
    const menu = o.d.querySelector('#tab-gallery .import-menu > summary');
    assert.equal(
      btn.textContent.trim(),
      menu.querySelector('.import-text').textContent.trim(),
      'another word than the menu',
    );
    assert.equal(
      btn.querySelector('use').getAttribute('href'),
      menu.querySelector('.import-file use').getAttribute('href'),
    );
    assert.ok(btn.classList.contains('only-phone'), 'shown next to the labelled menu on wide screens');
    // The sets import reads CSV only; the hint promises no BrickLink XML.
    const hint = o.d.querySelector('#gallery .empty p').textContent;
    assert.match(hint, /CSV-Datei/);
    assert.doesNotMatch(hint, /BrickLink-XML/);
    btn.click();
    assert.ok(await waitFor(() => o.d.querySelector('#tab-gallery details.import-menu').open), 'menu stays shut');
  } finally {
    o.w.close();
  }
});

test('finances without data: no fold-out', async () => {
  const o = await openUi();
  try {
    await switchTab(o.w, 'finance');
    assert.ok(await waitFor(() => o.d.querySelector('#fin-tbl .empty')), 'no empty state');
    assert.equal(o.d.getElementById('fin-more').hidden, true, '«Kaufpreise und Preisspanne» over nothing');
  } finally {
    o.w.close();
  }
});

/** @param {string} s @param {{ no_price: boolean; }} [extra] */
/** @param {object} s @param {object} [extra] */
const SET = (s, extra) => ({
  quantity: 1,
  from_cache: true,
  is_fallback: false,
  no_price: false,
  mixed: false,
  acquisitions: /** @type {unknown[]} */ ([]),
  ...s,
  ...extra,
});

test('status column only for deviations, percentages labelled apart', async () => {
  const o = await openUi({
    '/v2/finance/valuation': {
      success: true,
      currency: 'EUR',
      condition: 'N',
      value_total: 600,
      foreign_currency_purchases: 0,
      totals: { min: '0', avg: '600', max: '0', qty_avg: '600' },
      sets: [
        SET({ set_number: '10294-1', name: 'Titanic', avg_price: 600, value_total: 600 }),
        SET({ set_number: '10296-1', name: 'Mini', avg_price: null, value_total: 0 }, { no_price: true }),
      ],
    },
    '/v2/finance/overview': overview(),
  });
  try {
    await switchTab(o.w, 'finance');
    assert.ok(await waitFor(() => o.d.querySelectorAll('#fin-tbl tbody .fin-status').length >= 2), 'no table');
    await tick(20);
    /** @param {string} name */
    const status = name =>
      [...o.d.querySelectorAll('#fin-tbl [data-fin-kind="sets"] tbody tr')]
        .find(r => r.textContent.includes(name))
        ?.querySelector('.fin-status');
    assert.equal(status('Titanic').textContent.trim(), '', 'a sign for a normal price');
    assert.equal(status('Titanic').querySelector('.pst'), null);
    assert.ok(status('Mini').querySelector('.pst-empty'), 'the missing price is no longer marked');
    assert.equal(o.d.getElementById('fin-more').hidden, false, 'fold-out hidden despite data');

    // The two percentages: the card names the purchase price, the chart the market value, ahead of its number.
    assert.match(o.d.querySelector('#fin-stat-pnl .flbl').textContent, /Kaufpreis/);
    const change = o.d.getElementById('portfolio-pnl');
    assert.ok(await waitFor(() => change.textContent.trim()), 'no change over the period');
    assert.match(change.firstElementChild.textContent, /^Veränderung des Marktwerts seit/);
    assert.ok(change.firstElementChild.compareDocumentPosition(change.querySelector('.pnl-pos')) & 4);
  } finally {
    o.w.close();
  }
});
