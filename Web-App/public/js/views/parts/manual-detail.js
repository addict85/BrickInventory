import { emit } from '../../core/events.js';
import { detailRow } from '../../components/components.js';
import { registerActions } from '../../core/registry.js';
import { t, tText } from '../../../i18n.js';
import { colorName } from '../../core/foreign-words.js';
import { escHex, rawHex, html, joinHtml } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { fullUrl, imgUrl, setDialogImage } from '../../generic/images.js';
import { ico, byId, activeTab, setHtml, insertHtml } from '../../generic/dom.js';
import { toast, showError } from '../../generic/messages.js';
import {
  deleteManualFig,
  deleteManualPart,
  manualMinifigs,
  manualParts,
  updateManualFig,
  updateManualPart,
  closeManDetail,
  manualItem,
} from '../../components/manual-items.js';
import { locationBlock, loadLocationSelection } from '../../components/detail-fields.js';
import { renderManAcqSummary, summaryMan } from '../../components/purchase-price-display.js';
import { priceChartSVG, renderMarketRows } from '../../components/charts.js';
import { chartWidth } from '../../generic/chart-axes.js';
import { loadBrickColors } from '../../components/brick-colors.js';
import { registerTarget } from '../../core/targets.js';
import { renderManAcqBody } from '../../components/manual-acquisitions.js';
import { background, reportTo } from '../../generic/error-capture.js';
import { mountView } from '../../generic/templates.js';
import manualDetailTemplate from '../../../../views/parts/manual-detail.html';

mountView(manualDetailTemplate);
/** @typedef {import('../../../../frontend-types/contract').AcquisitionTotals} AcquisitionTotals */
/** @typedef {import('../../../../frontend-types/contract').Acquisition} Acquisition */

// Detail dialog and acquisitions of manual parts and minifigs; #acq-modal is shared with the set's.

/** The rows of the detail dialog for a manually recorded part or minifig.
 * @param {string} type @param {string} id @param {number} colorId @param {{ quantity?: number, user_id?: number | null, bl_fig_number?: string | null, color_hex?: string | null, color_name?: string | null, storage?: string | null }} item @param {Acquisition[]} acqs @param {{ totals?: { priced_rows?: number, quantity?: number } } | null | undefined} ad
 * @returns {import('../../core/escaping.js').Markup[]} */
function manDetailRows(type, id, colorId, item, acqs, ad) {
  const rows = [];

  // Qty stepper — the count comes from the same server total as the summary row below (`totals`),
  // not from a separate loop.
  const totalQty = ad?.totals?.priced_rows !== undefined && acqs.length ? ad.totals.quantity : item.quantity;
  rows.push(
    detailRow(
      t('detail.qty'),
      html`
    <button class="btn btn-secondary btn-sm btn-step" data-click="manQtyChange" data-arg="-1" aria-label="${tText('detail.qty_less')}">−</button>
    <input class="inline-field inline-field-qty" inputmode="numeric" type="number" id="man-det-qty" min="1" aria-label="${tText('detail.qty')}" value="${totalQty}" data-change="manQtySave" />
    <button class="btn btn-secondary btn-sm btn-step" data-click="manQtyChange" data-arg="1" aria-label="${tText('detail.qty_more')}">+</button>
  `,
      { valueClass: 'dv-row' },
    ),
  );

  // BrickLink number (minifigs only, editable)
  if (type === 'fig') {
    rows.push(
      detailRow(
        'BrickLink-Nr.',
        html`
      <input class="inline-field inline-field-amount" type="text" value="${item.bl_fig_number || ''}" placeholder="${tText('figs.bl_placeholder')}" aria-label="${tText('figs.bl_number')}"
        data-blur="saveManualFigBl" data-arg="${id}" data-arg2="${item?.user_id || ''}" />
    `,
      ),
    );
  }

  // A part's color is editable, in case it was loaded wrong — exactly a part with no color name
  // needs this row. The same list as when recording (loadBrickColors), loaded after drawing.
  if (type === 'part') {
    const swatch = html`<span id="man-color-dot" class="color-dot" data-color-hex="${escHex(item.color_hex, 'var(--s300)')}"></span>`;
    rows.push(
      detailRow(
        t('parts.color_label'),
        html`${swatch}
      <select class="inline-field inline-field-select" id="man-color-choice" aria-label="${tText('parts.color_label')}"
        data-change="savePartColor" data-part="${id}" data-color="${colorId}"
        data-owner="${item?.user_id ?? ''}">
        <option value="${colorId}">${item.color_name ? colorName(item.color_name) : tText('parts.no_color_dash')}</option>
      </select>`,
        { valueClass: 'dv-row dv-end' },
      ),
    );
  }

  // The same location control and save path as for parts from sets; the list belongs to the owner.
  background(loadLocationSelection(item?.user_id != null ? [item.user_id] : []), 'manual-detail:loadLocationSelection');
  rows.push(
    detailRow(
      t('detail.storage'),
      locationBlock(
        'man-storage',
        item?.storage,
        html`data-change="savePartLocation" data-entry-type="${type === 'fig' ? 'fig' : 'part'}"
          data-part="${id}" data-color="${colorId}" data-owners="${item?.user_id ?? ''}"`,
      ),
      { valueClass: 'dv-row dv-end dv-wrap' },
    ),
  );

  // Acquisition summary — compact, like set-detail
  rows.push(
    detailRow(
      t('detail.purchase_price'),
      html`
      ${renderManAcqSummary(acqs, type, id, colorId)}
      <button class="btn btn-secondary btn-sm btn-tiny" data-click="openManAcqModal">${ico('edit')} ${tText('detail.edit_prices')}</button>
    `,
      {
        class: 'dr-top',
        valueId: 'man-acq-summary',
        valueClass: 'dv-stack',
      },
    ),
  );

  // Price history like in set detail, both conditions in one chart, the market price per condition above.
  // Until enough points are collected the chart stays empty — that is expected.
  rows.push(html`<div id="man-market-rows"></div>`);

  rows.push(html`<div class="space-top-10">
    <h3 class="area-title space-bottom-4">${tText('detail.price_history')}</h3>
    <div id="man-chart-content"><span class="text-small">${tText('common.loading')}</span></div>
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
      const el = byId('man-chart-content');
      if (!el) return;
      setHtml(
        el,
        ph?.success
          ? priceChartSVG(ph, `man-${String(id).replace(/[^a-zA-Z0-9]/g, '')}-${colorId || 0}`, chartWidth(el))
          : html`<span class="text-small">${tText('detail.no_history')}</span>`,
      );
    })
    .catch(() => {
      const el = byId('man-chart-content');
      if (el) setHtml(el, html`<span class="text-small">${tText('detail.no_history')}</span>`);
    });
}

/**
 * The tab caches follow their filters and the finance table does not, so a missing entry is looked up by its number.
 * @param {string} type @param {string} id @param {number} colorId
 */
async function findManualItem(type, id, colorId) {
  /** @param {ManualMinifig[] | undefined} figs @param {ManualPart[] | undefined} parts */
  const find = (figs, parts) =>
    type === 'fig'
      ? figs?.find(f => f.fig_number === id)
      : parts?.find(p => p.part_number === id && (p.color_id || 0) === colorId);
  const cached = find(manualMinifigs(), manualParts());
  if (cached) return cached;
  const byNumber = `?search=${encodeURIComponent(id)}&page_size=500`;
  if (type === 'fig') return find((await api('GET', `/v2/minifigs/manual${byNumber}`))?.figs, undefined);
  return find(undefined, (await api('GET', `/v2/parts/manual${byNumber}`))?.parts);
}

/**
 * Through the proxy, never from the CDN directly; data-orig gives the zoom the same full resolution.
 * @param {NonNullable<Awaited<ReturnType<typeof findManualItem>>>} item @param {string} id @param {ReturnType<typeof byId>} imgEl
 */
function showManualHead(item, id, imgEl) {
  byId('man-detail-tit').textContent = String(item.fig_name || item.part_name || id);
  byId('man-detail-sub').textContent = id + (item.color_name ? ' · ' + colorName(String(item.color_name)) : '');
  const rawImgSrc = item.image_local || item.image_url || '';
  const imgSrc = rawImgSrc ? imgUrl(fullUrl(rawImgSrc), false) : '';
  if (imgSrc) setDialogImage(imgEl, imgSrc, imgSrc);
  imgEl.hidden = !imgSrc;
}

/**
 * @param {string} type
 * @param {string} id
 * @param {string | number} colorId
 */
async function openManDetail(type, id, colorId) {
  const target = /** @type {NonNullable<typeof manualItem.current>} */ ({
    type,
    id,
    colorId: parseInt(String(colorId), 10) || 0,
  });
  manualItem.current = target;
  const modal = byId('man-detail-modal');
  const bodyEl = byId('man-detail-body');
  const imgEl = byId('man-detail-img');

  const item = await findManualItem(type, id, target.colorId);
  // The card's owner: without it the server wrote the caller's row in a household.
  target.owner = item?.user_id ?? undefined;
  // Goes along as If-Match: a change made elsewhere meanwhile becomes a question, not an overwrite.
  target.version = item?.version ?? null;
  if (!item) return;

  showManualHead(item, id, imgEl);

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
  byId('man-detail-del').onclick = async () => {
    const mi = /** @type {NonNullable<typeof manualItem.current>} */ (manualItem.current);
    const ok =
      type === 'fig' ? await deleteManualFig(id, mi.owner, mi) : await deleteManualPart(id, mi.colorId, mi.owner, mi);
    if (ok !== false) closeManDetail();
  };
}

/**
 * Filled after drawing (the first fetch goes to Rebrickable); on failure the current color stays the only choice.
 * @param {number} current
 */
async function fillColorChoices(current) {
  const sel = byId('man-color-choice');
  if (!sel) return;
  const colors = await loadBrickColors();
  if (!colors?.length || !byId('man-color-choice')) return;
  // data-name stays the English Rebrickable name for BrickLink matching; only the text is translated.
  setHtml(
    sel,
    colors.map(
      c =>
        html`${html`<option value="${c.id}" data-name="${(c.name || '').replace(/"/g, '&quot;')}" `}${html`data-hex="${rawHex(c.hex)}"${Number(c.id) === Number(current) ? ' selected' : ''}>`}${html`${colorName(c.name)}</option>`}`,
    ),
  );
  // A color the list no longer knows is added back, or the select would sit on a foreign color.
  if (!colors.some(c => Number(c.id) === Number(current))) {
    insertHtml(sel, 'afterbegin', html`<option value="${Number(current) || 0}" selected>${String(current)}</option>`);
  }
}

/**
 * The dialog reopens with the new color, which is part of its address (src/parts/changeColor.ts).
 * @this {unknown}
 */
async function savePartColor() {
  const found = this instanceof HTMLSelectElement ? this : document.querySelector('#man-color-choice');
  const el = found instanceof HTMLSelectElement ? found : null;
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
  if (d.image === null) toast(tText('parts.color.saved_no_image'), 'info');
  else toast(tText('settings.saved'), 'success');
  emit('manualPartsChanged');
  if (activeTab() === 'finance') emit('financesLoad');
  await openManDetail('part', number, newValue);
}

byId('man-detail-modal').addEventListener('click', e => e.target === e.currentTarget && closeManDetail());

/**
 * @param {string} delta
 */
function manQtyChange(delta) {
  const inp = byId('man-det-qty');
  if (!inp) return;
  // parseInt on delta: since the switch to data-arg, the value arrives as a string ("1"/"-1").
  // Without the conversion, 1 + "1" would be the string "11" — a click on + turned a 1 into an 11.
  inp.value = String(Math.max(1, parseInt(inp.value || '1', 10) + (parseInt(delta, 10) || 0)));
  manQtySave();
}

async function manQtySave() {
  const inp = byId('man-det-qty');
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
      const sumEl = byId('man-acq-summary');
      if (sumEl) setHtml(sumEl, summaryMan(acqs2, type, id, colorId));
      if (byId('acq-modal').classList.contains('open')) renderManAcqBody(type, id, colorId, acqs2, ad2?.totals);
    })
    .catch(reportTo('manual-detail'));

  // Refresh the tile cache
  if (type === 'fig') emit('figsChanged');
  else emit('manualPartsChanged');
}

// ── Register handlers with the dispatcher (see js/core/registry.js) ──────────────
// Names below are registry-exposed (data-click/data-change in index.html, or connection.js) — kept unchanged.
registerActions({
  closeManDetail,
  manQtyChange,
  manQtySave,
  openManDetail,
  savePartColor,
});
registerTarget({ manualDetail: openManDetail });
