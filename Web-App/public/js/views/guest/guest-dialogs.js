// The guest's dialogs: a set, a wanted set, a part or a figure, read-only, in the app's dialog markup.
import { colorName, t, tRaw } from '../../../i18n.js';
import { html, joinHtml } from '../../core/escaping.js';
import { registerActions } from '../../core/registry.js';
import { setAccountCurrency } from '../../core/state.js';
import { G, setHtml } from '../../generic/dom.js';
import { fmtMoney } from '../../generic/format.js';
import { fullUrl, imgUrl, setDialogImage, PLACEHOLDER_SET } from '../../generic/images.js';
import { detailRow } from '../../components/components.js';
import { instructionRow } from '../../components/instruction-row.js';
import '../../generic/pdfviewer.js';
import { charts, closeGuestDialog, guestState } from './guest-state.js';

/** @param {HTMLElement} dialog */
function show(dialog) {
  dialog.classList.add('open');
}

/** A set of the owner's: the tile's figures, the market price per condition and its history.
 * @param {string} sn */
async function openModal(sn) {
  const dialog = G('set-modal');
  G('m-tit').textContent = sn;
  G('m-subtitle').textContent = '';
  setDialogImage(G('m-img'), PLACEHOLDER_SET, PLACEHOLDER_SET);
  setHtml(G('m-det'), html`<span class="text-small">${tRaw('common.loading')}</span>`);
  G('m-market-rows').replaceChildren();
  G('m-sparkline-content').replaceChildren();
  G('m-sec-prices').hidden = false;
  instructions(null);
  show(dialog);
  const [d, ph, c] = await Promise.all([
    guestState.call('GET', `/share/sets/${encodeURIComponent(sn)}`),
    guestState.call('GET', `/share/sets/${encodeURIComponent(sn)}/price-history`),
    charts(),
  ]);
  if (!dialog.classList.contains('open') || G('m-tit').textContent !== sn) return;
  if (!d.success) {
    setHtml(G('m-det'), html`<span class="text-small">${d.error || tRaw('share.failed')}</span>`);
    return;
  }
  setAccountCurrency(d.currency);
  setDetail(d.set);
  instructions(d.instructions, sn);
  c.renderMarketRows(ph.success ? ph : {});
  const el = G('m-sparkline-content');
  setHtml(
    el,
    ph.success
      ? c.priceChartSVG(ph, sn.replace(/[^a-zA-Z0-9]/g, ''), c.chartWidth(el))
      : html`<span class="text-small">${tRaw('detail.no_history')}</span>`,
  );
}

/** The dialog's head and figures from a guest set (detail or wanted entry). @param {any} s */
function setDetail(s) {
  G('m-tit').textContent = s.name || s.set_number;
  G('m-subtitle').textContent = [s.set_number, s.year].filter(Boolean).join(' · ');
  const src = s.image ? imgUrl(fullUrl(s.image), false) || s.image : PLACEHOLDER_SET;
  setDialogImage(G('m-img'), src, src);
  const PAIR = { pair: true };
  const purchase =
    s.purchase_price != null
      ? html`${detailRow(t('finance.col.purchase'), fmtMoney(s.purchase_price, guestState.currency), PAIR)}`
      : '';
  setHtml(
    G('m-det'),
    html`<dl>
      ${detailRow(t('detail.year'), s.year || '—', PAIR)}
      ${s.theme !== undefined ? detailRow(t('detail.theme'), s.theme || '—', PAIR) : ''}
      ${s.quantity != null ? detailRow(t('detail.qty'), `×${s.quantity}`, PAIR) : ''}
      ${detailRow(t('detail.condition'), s.condition === 'U' ? tRaw('common.condition_used') : tRaw('common.condition_new'), PAIR)}
      ${detailRow(t('detail.pieces_catalog'), s.pieces || '—', PAIR)}
      ${s.minifigs !== undefined ? detailRow(t('detail.minifigs_catalog'), s.minifigs ?? '—', PAIR) : ''}
      ${s.market_price != null ? detailRow(t('detail.market_price'), fmtMoney(s.market_price, guestState.currency), PAIR) : ''}
      ${purchase}
    </dl>`,
  );
}

/**
 * The set's instructions as the owner's detail lists them, his own ones with their badge (`manual`); a file
 * comes through the guest route and opens in the same viewer. Null while loading; a wanted set has none, the section then stays hidden.
 * @param {import('../../../../frontend-types/contract').GuestInstruction[] | null} list @param {string} [sn]
 */
function instructions(list, sn = '') {
  G('m-sec-instr').hidden = !list;
  G('m-instr-count').textContent = list?.length ? `(${list.length})` : '';
  if (!list) return G('m-instr').replaceChildren();
  // The owner's own files have a route of their own: their ids are counted apart from the catalog's.
  const file = (/** @type {import('../../../../frontend-types/contract').GuestInstruction} */ i) =>
    `/api/v2/share/sets/${encodeURIComponent(sn)}/${i.manual ? 'uploads' : 'instructions'}/${i.id}`;
  setHtml(
    G('m-instr'),
    list.length
      ? joinHtml(list.map(i => instructionRow({ ...i, href: i.has_file ? file(i) : i.url, file: i.has_file })))
      : html`<div class="text-medium" role="status">${tRaw('instr.none_auto')}</div>`,
  );
}

/** A wanted set: the list's figures at once, then its entry and market history from the guest API.
 * @param {string} sn */
async function openGuestWanted(sn) {
  const w = guestState.rows.find(r => r.set_number === sn);
  if (!w) return;
  const dialog = G('set-modal');
  G('m-market-rows').replaceChildren();
  G('m-sparkline-content').replaceChildren();
  G('m-sec-prices').hidden = false;
  instructions(null);
  setDetail(w);
  show(dialog);
  const [d, c] = await Promise.all([guestState.call('GET', `/share/wanted/${encodeURIComponent(sn)}`), charts()]);
  if (!dialog.classList.contains('open') || G('m-subtitle').textContent.split(' · ')[0] !== sn) return;
  const el = G('m-sparkline-content');
  if (!d.success) {
    setHtml(el, html`<span class="text-small">${d.error || tRaw('share.failed')}</span>`);
    return;
  }
  setAccountCurrency(d.currency);
  setDetail(d.items.find((/** @type {any} */ i) => i.condition === w.condition) ?? d.items[0] ?? w);
  c.renderMarketRows(d);
  setHtml(el, c.priceChartSVG(d, 'wl' + sn.replace(/[^a-zA-Z0-9]/g, ''), c.chartWidth(el)));
}

/** A part or a figure: its tile's figures and the owner's sets it comes from.
 * @param {string} kind @param {string} number @param {string} color */
async function openSetItemDetail(kind, number, color) {
  const dialog = G('setitem-modal');
  G('setitem-tit').textContent = number;
  G('setitem-sub').textContent = '';
  G('setitem-img').hidden = true;
  setHtml(G('setitem-body'), html`<span class="text-small">${tRaw('common.loading')}</span>`);
  show(dialog);
  const path =
    kind === 'fig'
      ? `/share/minifigs/${encodeURIComponent(number)}`
      : `/share/parts/${encodeURIComponent(number)}/${Number(color) || 0}`;
  const d = await guestState.call('GET', path);
  if (!dialog.classList.contains('open') || G('setitem-tit').textContent !== number) return;
  if (!d.success) {
    setHtml(G('setitem-body'), html`<span class="text-small">${d.error || tRaw('share.failed')}</span>`);
    return;
  }
  const it = d.item;
  G('setitem-tit').textContent = it.name || number;
  G('setitem-sub').textContent = number + (it.color_name ? ` · ${colorName(it.color_name)}` : '');
  const img = /** @type {HTMLImageElement} */ (/** @type {unknown} */ (G('setitem-img')));
  const src = it.image ? imgUrl(fullUrl(it.image), false) : '';
  if (src) setDialogImage(img, src, src);
  img.hidden = !src;
  const sets = d.sets.length
    ? html`<ul class="share-sets">${d.sets.map((/** @type {any} */ s) => html`<li><button type="button" class="row-open" data-click="openGuestSet" data-arg="${s.set_number}">${s.name || s.set_number}</button> <span class="text-small">${s.set_number} · ×${s.quantity}</span></li>`)}</ul>`
    : '—';
  setHtml(
    G('setitem-body'),
    html`<dl>${detailRow(t('detail.qty'), `×${it.quantity}`, { pair: true })}${detailRow(t('setitem.used_in'), sets, { pair: true, class: 'dr-stack', valueClass: 'dv-stack-full' })}</dl>`,
  );
}

/** From a part or figure to one of its sets, if the share shows sets. @param {string} sn */
function openGuestSet(sn) {
  closeGuestDialog();
  if (guestState.share.views.includes('sets')) openModal(sn);
}

registerActions({ openModal, openSetItemDetail, openGuestWanted, openGuestSet, closeGuestDialog });
