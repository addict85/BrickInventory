// One figure captured by hand as a tile; a share's guest gets it without the delete corner and its key.
import { genuine } from '../../core/registry.js';
import { condBadges, ownerBadges, tileName, tileOpen } from '../../components/components.js';
import { t, tText } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../../generic/images.js';
import { TRASH_ICON_SVG } from '../../generic/dom.js';
import { fmtN } from '../../generic/format.js';
import { accountCurrency } from '../../core/state.js';
import { isGuest } from '../../core/share-mode.js';

/** @param {ManualMinifig} f */
export function manualFigTile(f) {
  const imgSrc = imgUrl(thumbUrl(f.image_local || f.image_url) || f.image_local || f.image_url || '', true);
  const img = imgSrc
    ? imageTag({ src: imgSrc, alt: '', class: 'man-tile-img', ph: 'minifig' })
    : html`<span class="image-ph man-tile-img" aria-hidden="true">${placeholderContent('minifig')}</span>`;
  // The server's weighted purchase price; unit_price is only the last single value written.
  const figPrice = f.avg_purchase_price ?? f.unit_price ?? f.purchase_price;
  const priceStr = figPrice != null ? tText('finance.per', { price: fmtN(figPrice, accountCurrency) }) : '—';
  const condBadge = condBadges(f);
  const k = tileName();
  const open = tileOpen({
    click: 'openManDetail',
    args: ['fig', f.fig_number, 0],
    k,
    label: f.fig_name || '—',
    prefix: f.fig_number,
    ...(isGuest() ? {} : { shortcut: 'Delete' }),
  });
  return html`<div class="man-tile cursor-pointer" data-click="openManDetail" data-arg="fig" data-arg2="${f.fig_number}" data-arg3="0">
    ${img}
    <div class="man-tile-num" aria-hidden="true">${f.fig_number}</div>
    <div class="man-tile-name">${open}</div>
    <div class="tile-more"${k.part(0)}>
    <div class="tag-row-center">
      <span class="qbadge">×${f.quantity}</span>${condBadge}${ownerBadges(f)}
    </div>
    <div class="price man-price">${priceStr}</div>
    </div>
    ${isGuest() ? '' : html`<div class="ca"><button type="button" class="delbtn" tabindex="-1" data-click="deleteManualFigStop"${genuine()} data-arg="${f.fig_number}" data-arg2="${f.user_id || ''}" data-key-hint="${tText('tile.delete_key')}" title="${t('figs.delete')}" aria-label="${tText('tile.delete_named', { name: f.fig_number })}">${TRASH_ICON_SVG}</button></div>`}
  </div>`;
}
