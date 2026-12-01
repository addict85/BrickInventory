// How the minifigs tab draws a figure from a set: the card with its sets, quantity and price.
import { genuine } from './registry.js';
import { condBadges, ownerBadges, tileName } from './components.js';
import { tRaw } from '../i18n.js';
import { esc, html, rawHtml } from './escaping.js';
import { imageTag, placeholderContent, fullUrl, imgUrl, thumbUrl } from './images.js';
import { TRASH_ICON_SVG } from './dom.js';
import { fmtDate } from './format.js';
/** @typedef {import('../../frontend-types/contract').GET_api_v2_minifigs['figs'][number]} Minifig */

/** The parts of a figure tile that depend on its source. @param {Minifig | ManualMinifig} f */
function figTileExtras(f) {
  // Trash at the top right, as on the set tile: .ca sets top:6px;right:6px and fades it in on
  // hover (styles.css). The owner's requirement from 24.09., second part: "like the tiles for
  // the sets. But only in the web app."
  const delBtn =
    f.source === 'manual'
      ? `<div class="ca"><span class="delbtn" data-click="deleteManualFigStop"${genuine()} aria-hidden="true" data-arg="${esc(f.fig_number)}" data-arg2="${f.user_id || ''}" data-key-hint="${esc(tRaw('tile.delete_key'))}" title="${esc(tRaw('figs.delete'))}">${TRASH_ICON_SVG}</span></div>`
      : '';
  // Condition only for manually captured figures — those from sets have none of their own. The
  // owner badge on the other hand always: "whom does this belong to?" arises just the same for the figure from a
  // child's set.
  const condBadge =
    f.source === 'manual'
      ? `<div data-style="display:flex;gap:3px;justify-content:center;flex-wrap:wrap;margin-top:3px">${condBadges(f)}</div>`
      : '';
  const owner = ownerBadges(f)
    ? `<div data-style="display:flex;gap:3px;justify-content:center;flex-wrap:wrap;margin-top:3px">${ownerBadges(f)}</div>`
    : '';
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
  return html`<div class="part-card" tabindex="0" role="button"${k.attr}${f.source === 'manual' ? html` aria-keyshortcuts="Delete"` : ''} data-style="position:relative;cursor:pointer" data-click="${f.source === 'manual' ? 'openManDetail' : 'openSetItemDetail'}" data-arg="fig" data-arg2="${f.fig_number}" data-arg3="0">
    ${rawHtml(delBtn)}
    ${imgSrc ? imageTag({ src: imgSrc, alt: '', class: 'part-img', fade: true, orig: fullUrl(imgSrc), ph: 'figur' }) : html`<span class="image-ph part-img" aria-hidden="true">${placeholderContent('figur')}</span>`}
    <div class="part-num">${f.fig_number}</div>
    <div class="part-name">${f.fig_name || '—'}</div>
    <div class="tile-more"${k.teil(0)}>
    <div class="part-qty">×${f.total_quantity || f.quantity}</div>
    ${rawHtml(condBadge)}
    ${rawHtml(owner)}
    ${captured ? html`<div data-style="font-size:var(--fs-0);color:var(--mut)">${tRaw('gallery.card.bought')} ${captured}</div>` : ''}
    </div>
  </div>`;
}
