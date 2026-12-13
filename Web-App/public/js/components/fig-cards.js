// How the minifigs tab draws a figure from a set: the card with its sets, quantity and price.
import { genuine } from '../core/registry.js';
import { condBadges, ownerBadges, tileName, tileOpen } from './components.js';
import { tRaw } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { imageTag, placeholderContent, fullUrl, imgUrl, thumbUrl } from '../generic/images.js';
import { TRASH_ICON_SVG } from '../generic/dom.js';
import { fmtDate } from '../generic/format.js';
/** @typedef {import('../../../frontend-types/contract').GET_api_v2_minifigs['figs'][number]} Minifig */

/** The parts of a figure tile that depend on its source. @param {Minifig | ManualMinifig} f */
function figTileExtras(f) {
  // Trash at the top right, as on the set tile (.ca in styles.css fades it in on hover).
  const delBtn =
    f.source === 'manual'
      ? html`<div class="ca"><button type="button" class="delbtn" tabindex="-1" data-click="deleteManualFigStop"${genuine()} data-arg="${f.fig_number}" data-arg2="${f.user_id || ''}" data-key-hint="${tRaw('tile.delete_key')}" title="${tRaw('figs.delete')}" aria-label="${tRaw('tile.delete_named', { name: f.fig_number })}">${TRASH_ICON_SVG}</button></div>`
      : '';
  // Condition only for manually captured figures — those from sets have none of their own. The
  // owner badge on the other hand always: "whom does this belong to?" arises just the same for the figure from a
  // child's set.
  const condBadge = f.source === 'manual' ? html`<div class="tag-row-center">${condBadges(f)}</div>` : '';
  const owner = ownerBadges(f) ? html`<div class="tag-row-center">${ownerBadges(f)}</div>` : '';
  return { delBtn, condBadge, owner };
}

/** One tile of the set figures. @param {Minifig | ManualMinifig} f */
export function figCard(f) {
  const imgSrc = imgUrl(thumbUrl(f.image_local || f.image_url) || f.image_local || f.image_url || '', true);
  const dateVal = /** @type {string | null} */ (f.set_added_at || null);
  const captured = dateVal ? fmtDate(dateVal) : '';
  const { delBtn, condBadge, owner } = figTileExtras(f);
  // Manually captured figures have their own dialog (purchase prices, quantity editable); those from sets
  // the new one without price and without quantity change. The tile decides by the source, so that
  // BOTH cases are right — even if this list today only
  // loads `source=set`.
  const k = tileName();
  const click = f.source === 'manual' ? 'openManDetail' : 'openSetItemDetail';
  const open = tileOpen({
    click,
    args: ['fig', f.fig_number, 0],
    k,
    label: f.fig_name || '—',
    prefix: f.fig_number,
    ...(f.source === 'manual' ? { shortcut: 'Delete' } : {}),
  });
  return html`<div class="part-card cursor-pointer pos-relative" data-click="${click}" data-arg="fig" data-arg2="${f.fig_number}" data-arg3="0">
    ${imgSrc ? imageTag({ src: imgSrc, alt: '', class: 'part-img', fade: true, orig: fullUrl(imgSrc), ph: 'minifig' }) : html`<span class="image-ph part-img" aria-hidden="true">${placeholderContent('minifig')}</span>`}
    <div class="part-num" aria-hidden="true">${f.fig_number}</div>
    <div class="part-name">${open}</div>
    <div class="tile-more"${k.teil(0)}>
    <div class="part-qty">×${f.total_quantity || f.quantity}</div>
    ${condBadge}
    ${owner}
    ${captured ? html`<div class="text-tiny">${tRaw('gallery.card.bought')} ${captured}</div>` : ''}
    </div>
    ${delBtn}
  </div>`;
}
