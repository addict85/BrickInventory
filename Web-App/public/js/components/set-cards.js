// How the collection draws a set: the tile with image, badges, purchase and market price, and the
// empty state with or without a filter. collection.js decides what is shown.
import { condBadges, ownerBadges, pnlBadge, estimatedPurchase, tileName, tileOpen } from './components.js';
import { genuine } from '../core/registry.js';
import { t, tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { imageTag, fullUrl, placeholderContent, imgUrl, thumbUrl } from '../generic/images.js';
import { emptyState, ico, TRASH_ICON_SVG, resetButton } from '../generic/dom.js';
import { fmtDate, fmtMoney, fmtN, isGift } from '../generic/format.js';
import { accountCurrency } from '../core/state.js';
import { isGuest } from '../core/share-mode.js';
import { firstStepsSlot } from './first-steps.js';

/** @typedef {import('../core/state.js').Tile} Tile */

/**
 * The theme hue for the colour-fan theme (farbfaecher) — in the collection too: without it that theme was grey on
 * grey here. With no theme id, the theme name decides, so a theme always carries the same hue.
 * @param {{ theme_id?: number | null, theme?: string | null }} s
 */
function themeFanTone(s) {
  if (typeof s.theme_id === 'number' && Number.isInteger(s.theme_id))
    return html` data-fan="${((s.theme_id % 12) + 12) % 12}"`;
  const name = String(s.theme || '').split(' / ')[0];
  if (!name) return '';
  let h = 0;
  for (const c of name) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return html` data-fan="${h % 12}"`;
}

export const galleryNoHits = (/** @type {string} */ q) =>
  q ? tText('common.no_hits', { query: q }) : tText('gallery.no_results_filter');

/** @param {boolean} filtered @param {string} q */
export function galleryEmpty(filtered, q) {
  if (filtered) return emptyState({ ico: 'search', title: galleryNoHits(q), button: resetButton('gallery') });
  return html`${emptyState({
    ico: 'set',
    title: tText('gallery.empty'),
    text: tText('gallery.empty_hint'),
    button: { text: tText('gallery.empty_first'), click: 'openCapture', arg: 'set' },
    // On the phone the import menu at the top is only a •••: there the empty state names it once, with the
    // menu's own icon and word; on wider screens the menu itself is labelled, so a second one would repeat it.
    second: {
      textKey: 'import.menu',
      click: 'importInto',
      arg: 'gallery',
      ico: 'file',
      kind: 'btn-secondary only-phone',
    },
  })}${firstStepsSlot()}`;
}

/** @param {Tile} s @param {number | null | undefined} buy */
function paidAmount(s, buy) {
  const buyAmount =
    buy != null ? fmtMoney(buy, accountCurrency) : s.tile_price ? fmtMoney(s.tile_price, accountCurrency) : '';
  return s.purchase_price_estimated && buyAmount ? estimatedPurchase(buyAmount) : buyAmount;
}

/**
 * Labelled, or nobody can tell market from purchase price; without a market price the weighted purchase
 * price shows.
 * @param {Tile} s
 */
function priceLine(s) {
  const buy = s.avg_purchase_price ?? s.max_purchase_price;
  // The server says where tile_price comes from: without a market price it is the purchase price.
  const market = !!s.tile_price && s.tile_source === 'market';
  const amount = market ? fmtN(s.tile_price, accountCurrency) : paidAmount(s, buy);
  // A gift shows as a badge next to the condition: in the price box it read as a property of the market price.
  const pnl = isGift(buy) ? '' : pnlBadge(s.tile_pnl_pct, buy);
  if (!amount && !pnl) return '';
  const kind = amount
    ? html`<span class="price-kind">${tText(market ? 'gallery.card.market' : 'gallery.card.paid')}</span>`
    : '';
  const pct = pnl
    ? html`<span title="${tText('gallery.card.pnl_hint')}"><span class="vh">${tText('gallery.card.pnl_hint')}: </span>${pnl}</span>`
    : '';
  // Next to "×2" a bare amount read like the total of both copies; the finances say "je" too.
  const each = amount && s.quantity > 1 ? html` <span class="price-kind">${tText('gallery.card.each')}</span>` : '';
  return html`${kind}<span class="price">${amount}</span>${each}${pct ? html`<span class="price-pnl">${pct}</span>` : ''}`;
}

/** thumbUrl() only knows local images; others take the proxy's scaled version. No alt text: the tile is
 * a button whose text names the set. @param {Tile} s */
function gridImage(s) {
  const src = s.image_local || s.image_url || '';
  if (!src) return html`<span class="image-ph" aria-hidden="true">${placeholderContent('set')}</span>`;
  const thumb = imgUrl(thumbUrl(src) || src, true);
  // Two columns on a phone, otherwise tiles of 11.5rem and wider (styles.css .sgrid).
  return imageTag({
    src: thumb || src,
    alt: '',
    orig: imgUrl(fullUrl(src)),
    fade: true,
    ph: 'set',
    sizes: '(max-width: 600px) 50vw, 240px',
  });
}

/** The last purchase, not the import day (the same for every set). A gift was not bought: next to its
 * badge „Gekauft“ contradicted it. @param {Tile} s @param {string} buyFmt */
function gridBuyText(s, buyFmt) {
  const buys = Number(s.acq_count) || 0;
  if (buys > 1)
    return html`<span>${tText('gallery.card.purchases', { n: buys })}</span> <span class="tile-date-value">${buyFmt}</span>`;
  const word = isGift(s.avg_purchase_price ?? s.max_purchase_price) ? 'gallery.card.received' : 'detail.added';
  return html`<span class="tile-date-word">${tText(word)}</span> <span class="tile-date-value">${buyFmt}</span>`;
}

/** @param {Tile} s @param {unknown} condBadge @param {boolean} unknown */
function gridBadges(s, condBadge, unknown) {
  return html`
          ${s.instructions?.length ? html`<span class="ibadge">${ico('list')}${s.instructions.length}</span>` : ''}
          ${s.quantity > 1 ? html`<span class="qbadge">×${s.quantity}</span>` : ''}
          ${condBadge}
          ${isGift(s.avg_purchase_price ?? s.max_purchase_price) ? html`<span class="gift-badge">${tText('finance.gift')}</span>` : ''}
          ${unknown ? html`<span class="unknown-badge" title="${tText('gallery.card.unknown_hint')}">${tText('gallery.card.unknown')}</span>` : ''}
          ${ownerBadges(s)}
        `;
}

/** @param {Tile} s */
export function gridCard(s) {
  // A share's guest gets the tile without the delete corner and its key.
  return tile(s, 'openModal', !isGuest());
}

/** @param {Tile} s @param {string} click @param {boolean} removable */
function tile(s, click, removable) {
  const img = gridImage(s);
  // Without a loaded market price, the quantity-weighted purchase price, not the highest one.
  const price = priceLine(s);
  // The last purchase, not the import day (the same for every set).
  const buyFmt = s.last_purchase ? fmtDate(s.last_purchase) : '';
  const buyText = gridBuyText(s, buyFmt);
  // Condition: the server delivers the conditions present as an aggregate — one badge per condition, see
  // condBadges().
  const condBadge = condBadges(s);
  // Without a year, theme or real name, the catalog does not (yet) know this number.
  const unknown = !s.year && !s.theme && (!s.name || s.name === 'Set ' + s.set_number);
  const k = tileName(3);
  const open = tileOpen({
    click,
    args: [s.set_number],
    k,
    label: s.name || tText('common.unknown'),
    prefix: s.set_number,
    ...(removable ? { shortcut: 'Delete' } : {}),
  });
  const remove = removable
    ? html`<div class="ca"><button type="button" class="delbtn" tabindex="-1" data-click="delSetStop"${genuine()} data-arg="${s.set_number}" data-key-hint="${tText('tile.delete_key')}" title="${t('detail.delete')}" aria-label="${tText('tile.delete_named', { name: s.set_number })}">${TRASH_ICON_SVG}</button></div>`
    : '';
  return html`<div class="sc"${themeFanTone(s)} data-click="${click}" data-arg="${s.set_number}">
    <div class="sci">${img}</div>
    <div class="scb">
      <div class="snum" aria-hidden="true">${s.set_number}</div>
      <div class="sname">${open}</div>
      <div class="smeta"${k.part(0)}>
        <span class="smeta-text"${s.theme ? html` title="${s.theme}"` : ''}>${s.year || '—'}${s.theme ? html`${' · '}${s.theme}` : ''}</span>
        <div class="sbadges">${gridBadges(s, condBadge, unknown)}</div>
      </div>
      <div class="price-badge"${k.part(1)} data-price-for="${s.set_number}"${price ? '' : ' hidden'}>${price}</div>
      ${buyFmt ? html`<div class="tile-date"${k.part(2)} title="${t('gallery.card.bought')}">${ico('calendar')} ${buyText}</div>` : html`<div class="tile-date" ${k.part(2)}></div>`}
    </div>
    ${remove}
  </div>`;
}
