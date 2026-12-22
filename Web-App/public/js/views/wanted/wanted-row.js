// One wanted set in the list: image, name, alert, whether the household owns it, and its market price.

/** @typedef {import('../../../../frontend-types/contract').WantedItem} WantedRow */
import { genuine } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../../generic/images.js';
import { ico, TRASH_ICON_SVG } from '../../generic/dom.js';
import { fmtN } from '../../generic/format.js';
import { tileName } from '../../components/components.js';
import { accountCurrency } from '../../core/state.js';
import { conditionText } from '../../components/wanted-list.js';
import { isGuest } from '../../core/share-mode.js';

/** @param {string | null | undefined} raw */
function wantedImage(raw) {
  if (raw) return imageTag({ src: imgUrl(thumbUrl(raw) || raw, 'only'), alt: '', class: 'image-56', ph: 'set' });
  return html`<span class="image-ph image-56" aria-hidden="true">${placeholderContent('set')}</span>`;
}

/** @param {Parameters<typeof row>[0]} w */
function marketPrice(w) {
  if (w.market_price == null)
    return html`<span class="mk-price text-mut mk-price-open" title="${tText('wanted.price_open_hint')}">${tText('wanted.price_open')}</span>`;
  return html`<span class="mk-price-box"><span class="price-kind">${tText('wanted.market_price_of', { condition: conditionText(w.condition) })}</span><span class="price mk-price">${fmtN(w.market_price, w.currency || accountCurrency)}</span></span>`;
}

/** A list, not tiles: a wanted list is worked through, and the note matters as much as the image. */
/** @param {WantedRow} w */
export function row(w) {
  // Image via imgUrl(), not thumbUrl() alone: thumbUrl() passes a foreign address through unchanged, the
  // browser would call the CDN directly, and the security policy blocked that.
  const img = wantedImage(w.image_local || w.image_url);

  // No name means: rb_sets doesn't know the set – the price paid for not keeping a second copy of the catalog data here.
  const title = w.name || w.set_number;
  // Without a name, the number is already the title — not again underneath. Plain text: html`` escapes.
  const sub = [
    w.name ? w.set_number : tText('wanted.unknown_short'),
    w.year ? String(w.year) : null,
    tText(w.condition === 'U' ? 'common.condition_used' : 'common.condition_new'),
  ]
    .filter(Boolean)
    .join(' · ');

  const alert = w.alarm
    ? html`<span class="mk-tag">
         ${ico(w.alarm.triggered ? 'alert' : 'clock')}
         ${tText(w.alarm.direction === 'above' ? 'detail.alert_above' : 'detail.alert_below')}
         ${fmtN(Number(w.alarm.threshold), accountCurrency)}
       </span>`
    : '';

  // "Do I already have this?" is the question that comes up right away in the list — and it means the
  // whole HOUSEHOLD: for the grandfather, "I have it" also means "the grandson has it".
  const already = w.owned ? html`<span class="mk-tag mk-tag-ok">${tText('wanted.owned')}</span>` : '';

  // The row shows the market price, not "Add to gallery": taking it into the collection still happens in
  // the detail, where quantity, price and condition are asked for anyway.
  const price = marketPrice(w);

  // A share's guest gets rows without an account: the key then names none.
  const arg = `${w.set_number}|${w.condition}|${w.user_id ?? ''}`;
  const k = tileName(2);
  // A share's guest reads the row: no delete corner and no key for it.
  const remove = isGuest()
    ? ''
    : html`<div class="ca"><span class="delbtn" data-click="stopDeleteWantedItem"${genuine()} aria-hidden="true" data-arg="${arg}"
           data-key-hint="${tText('tile.delete_key')}" title="${tText('wanted.remove')}">${TRASH_ICON_SVG}</span></div>`;
  return html`
    <div class="mk-row" tabindex="0" role="button"${k.attr}${isGuest() ? '' : html` aria-keyshortcuts="Delete"`} data-click="openWantedDetail" data-arg="${arg}">
      ${remove}
      ${img}
      <div class="mk-text">
        <div class="mk-title">${title}</div>
        <div class="mk-sub"${k.part(0)}>${sub}</div>
      </div>
      <div class="mk-right"${k.part(1)}>
        ${alert}${already}${price}
      </div>
    </div>`;
}
