import { emit } from './events.js';
import { detailRow } from './components.js';
import { registerActions } from './registry.js';
import { colorName, t, tRaw } from '../i18n.js';
import { escHex, escJs, rawHex, esc, html, joinHtml } from './escaping.js';
import { api } from './api.js';
import { fullUrl, imgUrl } from './images.js';
import { ico, G, activeTab, setHtml, insertHtml } from './dom.js';
import { toast, showError } from './messages.js';
import {
  deleteManualFig,
  deleteManualPart,
  manualMinifigs,
  manualParts,
  updateManualFig,
  updateManualPart,
} from './manual-items.js';
import { locationBlock, loadLocationSelection } from './detail-fields.js';
import { renderManAcqSummary, summaryMan } from './purchase-price-display.js';
import { priceChartSVG, renderMarketRows } from './charts.js';
import { chartWidth } from './chart-axes.js';
import { loadBrickColors } from './brick-colors.js';
import { closeManDetail, manualItem } from './manual-items.js';
import { registerTarget } from './targets.js';
import { renderManAcqBody } from './manual-acquisitions.js';
import { background } from './error-capture.js';
import { reportTo } from './error-capture.js';
/** @typedef {import('../../frontend-types/contract').AcquisitionTotals} AcquisitionTotals */
/** @typedef {import('../../frontend-types/contract').Acquisition} Acquisition */

// Detail dialog and acquisitions of manually recorded parts and minifigs; the #acq-modal window is
// shared with the set's acquisition dialog (purchase-dialogs.js).
// ── MANUAL ITEM DETAIL MODAL (parts + minifigs) ─────────────────────────

/** The rows of the detail dialog for a manually recorded part or minifig.
 * @param {string} type @param {string} id @param {number} colorId @param {{ quantity?: number, user_id?: number | null, bl_fig_number?: string | null, color_hex?: string | null, color_name?: string | null, storage?: string | null }} item @param {Acquisition[]} acqs @param {{ totals?: { priced_rows?: number, quantity?: number } } | null | undefined} ad
 * @returns {import('./escaping.js').Markup[]} */
function manDetailRows(type, id, colorId, item, acqs, ad) {
  const rows = [];

  // Qty stepper — the count comes from the same server total as the summary row below (`totals`),
  // not from a separate loop.
  const totalQty = ad?.totals?.priced_rows !== undefined && acqs.length ? ad.totals.quantity : item.quantity;
  rows.push(
    detailRow(
      t('detail.qty'),
      html`
    <button class="btn bs btn-sm" data-click="manQtyChange" data-arg="-1" aria-label="${tRaw('detail.qty_less')}" data-style="font-size:var(--fs-4);padding:2px 8px;line-height:1">−</button>
    <input inputmode="numeric" type="number" id="man-det-qty" min="1" aria-label="${tRaw('detail.qty')}" value="${totalQty}" data-style="width:4.5em;text-align:center;border:1px solid var(--field-border);border-radius:6px;padding:2px;font-weight:600" data-change="manQtySave" />
    <button class="btn bs btn-sm" data-click="manQtyChange" data-arg="1" aria-label="${tRaw('detail.qty_more')}" data-style="font-size:var(--fs-4);padding:2px 8px;line-height:1">+</button>
  `,
      { valueStyle: 'display:flex;align-items:center;gap:6px' },
    ),
  );

  // BrickLink number (minifigs only, editable)
  if (type === 'fig') {
    rows.push(
      detailRow(
        'BrickLink-Nr.',
        html`
      <input type="text" value="${item.bl_fig_number || ''}" placeholder="${tRaw('figs.bl_placeholder')}" aria-label="${tRaw('figs.bl_number')}" data-style="width:9em;max-width:100%;text-align:right;border:1px solid var(--field-border);border-radius:6px;padding:2px 6px"
        data-blur="saveManualFigBl" data-arg="${id}" data-arg2="${item?.user_id || ''}" />
    `,
      ),
    );
  }

  // A part's color is editable, in case it was loaded wrong — exactly a part with no color name
  // needs this row. The same list as when recording (loadBrickColors), loaded after drawing.
  if (type === 'part') {
    const swatch = html`<span id="man-color-dot" data-style="display:inline-block;width:12px;height:12px;border-radius:50%;border:1px solid rgba(0,0,0,.15);vertical-align:middle;flex:0 0 auto" data-color-hex="${escHex(item.color_hex, 'var(--s300)')}"></span>`;
    rows.push(
      detailRow(
        t('parts.color_label'),
        html`${swatch}
      <select id="man-color-choice" aria-label="${tRaw('parts.color_label')}" data-style="max-width:150px;border:1px solid var(--field-border);border-radius:6px;padding:2px 4px;font-size:var(--fs-2)"
        data-change="savePartColor" data-part="${id}" data-color="${colorId}"
        data-owner="${item?.user_id ?? ''}">
        <option value="${colorId}">${item.color_name ? colorName(item.color_name) : tRaw('parts.no_color_dash')}</option>
      </select>`,
        { valueStyle: 'display:flex;align-items:center;gap:6px;justify-content:flex-end' },
      ),
    );
  }

  // Storage location also in the detail of manually recorded parts and minifigs: the same control and
  // the same save path as for parts from sets, only the address depends on the type. The location list
  // belongs to the owner.
  background(loadLocationSelection(item?.user_id != null ? [item.user_id] : []), 'manual-detail:loadLocationSelection');
  rows.push(
    detailRow(
      t('detail.storage'),
      locationBlock(
        'man-storage',
        item?.storage,
        `data-change="savePartLocation" data-entry-type="${type === 'fig' ? 'fig' : 'part'}" ` +
          `data-part="${escJs(id)}" data-color="${colorId}" ` +
          `data-owners="${esc(item?.user_id ?? '')}"`,
      ),
      { valueStyle: 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end' },
    ),
  );

  // Acquisition summary — compact, like set-detail
  rows.push(
    detailRow(
      t('detail.purchase_price'),
      html`
      ${renderManAcqSummary(acqs, type, id, colorId)}
      <button class="btn bs btn-sm" data-click="openManAcqModal" data-style="margin-top:4px;font-size:var(--fs-1);padding:2px 10px">${ico('edit')} ${tRaw('detail.edit_prices')}</button>
    `,
      {
        rowsStyle: 'align-items:flex-start',
        valueId: 'man-acq-summary',
        valueStyle: 'flex-direction:column;align-items:flex-end;gap:3px',
      },
    ),
  );

  // Price history like in set detail, both conditions in one chart, the market price per condition above.
  // Until enough points are collected the chart stays empty — that is expected.
  rows.push(html`<div id="man-market-rows"></div>`);

  rows.push(html`<div data-style="margin-top:10px">
    <h3 class="area-title" data-style="margin-bottom:4px">${tRaw('detail.price_history')}</h3>
    <div id="man-chart-content"><span data-style="color:var(--mut);font-size:var(--fs-1)">${tRaw('common.loading')}</span></div>
  </div>`);

  return rows;
}

/** Load the price history and market prices in the background, without holding up the dialog.
 * @param {string} type @param {string} id @param {number | string} colorId */
function loadManPriceHistory(type, id, colorId) {
  // Same renderer as for the set — the endpoints deliver the same chart structure
  // (src/finances/chartData.ts), so no second drawing logic is needed here.
  const histUrl =
    type === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(id)}/price-history`
      : `/v2/parts/${encodeURIComponent(id)}/${colorId || 0}/price-history`;
  api('GET', histUrl)
    .then(ph => {
      // Same function as in set detail — the endpoints deliver the same by_condition structure, so no
      // second rendering logic is needed.
      renderMarketRows(ph, 'man-market-rows');
      const el = G('man-chart-content');
      if (!el) return;
      setHtml(
        el,
        ph?.success
          ? priceChartSVG(ph, `man-${String(id).replace(/[^a-zA-Z0-9]/g, '')}-${colorId || 0}`, chartWidth(el))
          : html`<span data-style="color:var(--mut);font-size:var(--fs-1)">${tRaw('detail.no_history')}</span>`,
      );
    })
    .catch(() => {
      const el = G('man-chart-content');
      if (el)
        setHtml(
          el,
          html`<span data-style="color:var(--mut);font-size:var(--fs-1)">${tRaw('detail.no_history')}</span>`,
        );
    });
}

/**
 * @param {string} type
 * @param {string} id
 * @param {string | number} colorId
 */
export async function openManDetail(type, id, colorId) {
  const target = /** @type {NonNullable<typeof manualItem.current>} */ ({
    type,
    id,
    colorId: parseInt(String(colorId), 10) || 0,
  });
  manualItem.current = target;
  const modal = G('man-detail-modal');
  const bodyEl = G('man-detail-body');
  const imgEl = G('man-detail-img');

  /** @param {ManualMinifig[] | undefined} figs @param {ManualPart[] | undefined} parts */
  const find = (figs, parts) =>
    type === 'fig'
      ? figs?.find(f => f.fig_number === id)
      : parts?.find(p => p.part_number === id && (p.color_id || 0) === target.colorId);

  let item = find(manualMinifigs(), manualParts());
  // The caches of the parts and minifigs tabs follow their own search, location and account filters;
  // the finance table does not. If the entry is missing it is therefore looked up unfiltered — the
  // tab's cache stays as it is.
  if (!item && type === 'fig') item = find((await api('GET', '/v2/minifigs/manual'))?.figs, undefined);
  if (!item && type !== 'fig') item = find(undefined, (await api('GET', '/v2/parts/manual'))?.parts);
  // Remember the CARD's owner. In a household the manual section shows entries of all accounts; without
  // this, the server wrote to the caller's row. MEASURED: the main account set the quantity of the
  // child's card to 99 — the own one changed (before 5|9, after 99|9), and the response still said "success".
  target.owner = item?.user_id ?? undefined;
  // Goes along as If-Match: a change made elsewhere meanwhile becomes a question, not an overwrite.
  target.version = item?.version ?? null;
  if (!item) return;

  G('man-detail-tit').textContent = String(item.fig_name || item.part_name || id);
  G('man-detail-sub').textContent = id + (item.color_name ? ' · ' + colorName(String(item.color_name)) : '');

  // Full resolution via the server proxy, not directly from the CDN: the browser never loads foreign
  // image addresses itself (hotlink protection, cache).
  const rawImgSrc = item.image_local || item.image_url || '';
  const imgSrc = rawImgSrc ? imgUrl(fullUrl(rawImgSrc), false) : '';
  if (imgSrc) {
    imgEl.src = imgSrc;
    imgEl.style.display = '';
  } else {
    imgEl.style.display = 'none';
  }

  // Load acquisitions
  const acqUrl =
    type === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(id)}/acquisitions`
      : `/v2/parts/${encodeURIComponent(id)}/${parseInt(String(colorId), 10) || 0}/acquisitions`;
  const ad = await api('GET', acqUrl);
  const acqs = ad?.acquisitions || [];

  setHtml(bodyEl, joinHtml(manDetailRows(type, id, target.colorId, item, acqs, ad)));
  modal.classList.add('open');

  // Fill in the color choices — see the reasoning at the row above.
  if (type === 'part') background(fillColorChoices(target.colorId), 'manual-detail:fillColorChoices');

  loadManPriceHistory(type, id, colorId);

  // Wire delete button — deleteManualFig/deleteManualPart already have their own confirmDelete
  G('man-detail-del').onclick = async () => {
    const mi = /** @type {NonNullable<typeof manualItem.current>} */ (manualItem.current);
    const ok =
      type === 'fig' ? await deleteManualFig(id, mi.owner, mi) : await deleteManualPart(id, mi.colorId, mi.owner, mi);
    if (ok !== false) closeManDetail();
  };
}

/**
 * Fill the color list separately from drawing: the first fetch goes to Rebrickable, the dialog
 * stays open meanwhile. If it fails, the current color remains the only choice — better than a
 * list without it.
 * @param {number} current
 */
async function fillColorChoices(current) {
  const sel = G('man-color-choice');
  if (!sel) return;
  const colors = await loadBrickColors();
  if (!colors?.length || !G('man-color-choice')) return;
  // data-name stays the English Rebrickable name — it travels along as color_name and is needed for
  // BrickLink matching. Only the visible text is translated, with the same function as in the parts
  // tab (renderColorDropdown in minifigs.js).
  setHtml(
    sel,
    colors.map(
      c =>
        html`${html`<option value="${c.id}" data-name="${(c.name || '').replace(/"/g, '&quot;')}" `}${html`data-hex="${rawHex(c.hex)}"${Number(c.id) === Number(current) ? ' selected' : ''}>`}${html`${colorName(c.name)}</option>`}`,
    ),
  );
  // If the list does not know today's color (older inventories, a color Rebrickable has retired), it
  // would have vanished after the replace and the selection would sit on a FOREIGN color — without
  // anyone having changed anything. Then it is added back at the front.
  if (!colors.some(c => Number(c.id) === Number(current))) {
    insertHtml(sel, 'afterbegin', html`<option value="${Number(current) || 0}" selected>${String(current)}</option>`);
  }
}

/**
 * Change a manual part's color (the rules live in src/parts/changeColor.ts). The dialog then reopens
 * with the new color: it is part of the address, the old dialog pointed into nothing.
 * @this {unknown}
 */
async function savePartColor() {
  const el =
    this instanceof HTMLSelectElement
      ? this
      : /** @type {HTMLSelectElement | null} */ (document.querySelector('#man-color-choice'));
  if (!el) return;
  const number = el.dataset.part ?? '';
  const old = parseInt(el.dataset.color ?? '', 10) || 0;
  const newValue = parseInt(el.value, 10);
  if (!Number.isFinite(newValue) || newValue === old) return;
  const choice = el.options[el.selectedIndex];
  const owner = el.dataset.owner;
  const d = await api(
    'PUT',
    `/v2/parts/${encodeURIComponent(number)}/${old}/color${owner ? `?owner=${encodeURIComponent(owner)}` : ''}`,
    { color_id: newValue, color_name: choice?.dataset.name || null, color_hex: choice?.dataset.hex || null },
  );
  if (!d?.success) {
    showError(d);
    return;
  }
  // `image` null: no image for the new color, so the placeholder will show; the message says so.
  if (d.image === null) toast(tRaw('parts.color.saved_no_image'), 'info');
  else toast(tRaw('settings.saved'), 'success');
  emit('manualPartsChanged');
  if (activeTab() === 'finance') emit('financesLoad');
  await openManDetail('part', number, newValue);
}

G('man-detail-modal').addEventListener('click', e => e.target === e.currentTarget && closeManDetail());

/**
 * @param {string} delta
 */
function manQtyChange(delta) {
  const inp = G('man-det-qty');
  if (!inp) return;
  // parseInt on delta: since the switch to data-arg, the value arrives as a string ("1"/"-1").
  // Without the conversion, 1 + "1" would be the string "11" — a click on + turned a 1 into an 11.
  inp.value = String(Math.max(1, parseInt(inp.value || '1', 10) + (parseInt(delta, 10) || 0)));
  manQtySave();
}

async function manQtySave() {
  const inp = G('man-det-qty');
  if (!inp || !manualItem.current) return;
  const entry = manualItem.current;
  const { type, id, colorId, owner } = entry;
  const qty = parseInt(inp.value, 10) || 1;
  /** @param {ManualPart | ManualMinifig} current */
  const showServerState = current => {
    inp.value = String(current.quantity);
  };
  if (type === 'fig') {
    await updateManualFig(id, { quantity: qty }, owner, entry, showServerState);
  } else {
    await updateManualPart(id, colorId, { quantity: qty }, owner, entry, showServerState);
  }

  // Reload the acquisitions list after every quantity change, in both directions: on a decrease the
  // server removes acquisitions (LIFO), and reloading only on an increase kept showing deleted entries.
  const acqUrl2 =
    type === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(id)}/acquisitions`
      : `/v2/parts/${encodeURIComponent(id)}/${colorId}/acquisitions`;
  api('GET', acqUrl2)
    .then(ad2 => {
      const acqs2 = ad2?.acquisitions || [];
      const sumEl = G('man-acq-summary');
      if (sumEl) setHtml(sumEl, summaryMan(acqs2, type, id, colorId));
      if (G('acq-modal').classList.contains('open')) renderManAcqBody(type, id, colorId, acqs2, ad2?.totals);
    })
    .catch(reportTo('manual-detail'));

  // Refresh the tile cache
  if (type === 'fig') emit('figsChanged');
  else emit('manualPartsChanged');
}

// ── Register handlers with the dispatcher (see js/registry.js) ──────────────
// Names below are registry-exposed (data-click/data-change in index.html, or connection.js) — kept unchanged.
registerActions({
  closeManDetail,
  manQtyChange,
  manQtySave,
  openManDetail,
  savePartColor,
});
registerTarget({ manualDetail: openManDetail });
