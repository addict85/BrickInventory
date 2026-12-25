// How the parts tab draws a part (card and table row), groups parts by color and fills the
// counters above the list.
import { partsBreakdown, rowsButton, tileName, tileOpen } from './components.js';
import { locale, t, tText } from '../../i18n.js';
import { colorName, partName } from '../core/foreign-words.js';
import { escHex, html } from '../core/escaping.js';
import { api } from '../generic/api.js';
import { imageTag, fullUrl, imgUrl, observeLazyImages, placeholderContent, thumbUrl } from '../generic/images.js';
import { byId, setHtml } from '../generic/dom.js';
import { fmtBig, numberFormat } from '../generic/format.js';
import { scopeQuery } from './account-filter.js';
import { catLabel } from './parts-filter.js';
/** @typedef {import('../../../frontend-types/contract').GET_api_v2_parts['parts'][number]} PartRow */

/** Placeholder of a metric while it loads — "—" would mean "no value". */
const VALUE_SKELETON = html`<span class="skeleton-row skeleton-value" aria-hidden="true"></span>`;

export async function loadPartsStats() {
  const fields = ['ps-total', 'ps-unique', 'ps-colors'];
  const box = byId('parts-stats-bar');
  if (!byId('ps-total').dataset.loaded) {
    for (const id of fields) setHtml(byId(id), VALUE_SKELETON);
    box?.setAttribute('aria-busy', 'true');
  }
  const d = await api('GET', `/v2/parts/stats${scopeQuery('parts')}`);
  box?.removeAttribute('aria-busy');
  if (!d.success) {
    if (!byId('ps-total').dataset.loaded) for (const id of fields) byId(id).textContent = '—';
    return;
  }
  byId('ps-total').dataset.loaded = '1';
  const s = d.stats;
  if (!s) return;
  // Like the collection's tile: parts from sets and individually captured ones together.
  const single = s.manual_parts || 0;
  byId('ps-total').textContent = fmtBig((s.total_parts || 0) + single);
  byId('ps-total-sub').textContent = partsBreakdown(s.total_parts || 0, single);
  byId('ps-unique').textContent = fmtBig(s.unique_parts || 0);
  byId('ps-colors').textContent = String(s.unique_colors || 0);
}

/** @param {Element} el */
export const observeImages = el => {
  if (typeof observeLazyImages === 'function') observeLazyImages(el);
};

/** Group by color — the server already delivers sorted by color. Grouping happens via the ENGLISH name —
 * it is the stable key from the database. Only the heading is translated when drawing. @param {PartRow[]} parts */
export function colorGroups(parts) {
  /** @type {{ color: string, hex: string | null | undefined, parts: PartRow[] }[]} */
  const groups = [];
  for (const p of parts) {
    const key = p.color_name || '';
    const last = groups[groups.length - 1];
    if (last && last.color === key) last.parts.push(p);
    else groups.push({ color: key, hex: p.color_hex, parts: [p] });
  }
  return groups;
}

/**
 * Spare part badge. `p.is_spare` is enough, because the server turns the four spellings into a real boolean in
 * (as on the server) — the string "0" would be truthy in JavaScript.
 * @param {{ is_spare?: boolean | null }} p
 */
function sparePartBadge(p) {
  return p.is_spare ? html`<span class="spare-tag">${t('parts.spare_tag')}</span>` : '';
}

/** Alternative text of a part image: name and color, as they state on the tile. */

/** Rebrickable's English name as a tooltip where the shown one is translated: it is the one to search for.
 * @param {string | null | undefined} en */
const englishTitle = en => (en && partName(en) !== en ? html` title="${en}"` : '');

/** @param {PartRow} p */
export function partsCard(p) {
  const k = tileName();
  // data-orig feeds the zoom through the server proxy at full resolution, not the CDN address directly.
  const rawSrc = p.image_local || p.image_url || '';
  // The tile opens the detail dialog: for a part from a set it is the only place with the full-size
  // image and the sets it comes from.
  const open = tileOpen({
    click: 'openSetItemDetail',
    args: ['part', p.part_number, p.color_id || 0],
    k,
    label: html`${partName(p.part_name) || '—'}<span class="visually-hidden"> ${colorName(p.color_name)}</span>`,
    prefix: p.bl_part_number || p.part_number,
  });
  return html`<div class="part-card cursor-pointer" data-click="openSetItemDetail" data-arg="part" data-arg2="${p.part_number}" data-arg3="${p.color_id || 0}">
    ${rawSrc ? imageTag({ src: imgUrl(thumbUrl(rawSrc) || rawSrc, true), alt: '', class: 'part-img', fade: true, orig: imgUrl(fullUrl(rawSrc), false), ph: 'part' }) : html`<span class="image-ph part-img" aria-hidden="true">${placeholderContent('part')}</span>`}
    <div class="part-num" title="${p.part_number}" aria-hidden="true">${p.bl_part_number || p.part_number}</div>
    <div class="part-name"${englishTitle(p.part_name)}>${open}</div>
    <div class="part-color" aria-hidden="true"><div class="color-dot" data-color-hex="${escHex(p.color_hex, 'var(--s300)')}"></div>${colorName(p.color_name)}</div>
    <div class="tile-more"${k.part(0)}>
    <div class="part-qty">×${numberFormat(locale()).format(p.total_quantity || 0)}</div>
    ${sparePartBadge(p)}
    </div>
  </div>`;
}

/** @param {PartRow} p */
export function partsTableRow(p) {
  // The same action as on the tile — one view must not be able to do what the other cannot. Exactly
  // there things have already drifted apart several times in this project.
  return html`<tr class="cursor-pointer" data-click="openSetItemDetail" data-arg="part" data-arg2="${p.part_number}" data-arg3="${p.color_id || 0}">
    <td>${p.image_local || p.image_url ? imageTag({ src: imgUrl(thumbUrl(p.image_local || p.image_url) || p.image_local || p.image_url, true), alt: '', class: 'image-small', ph: 'part' }) : html`<span class="image-ph image-small" aria-hidden="true">${placeholderContent('part')}</span>`}</td>
    <td>${rowsButton(
      { click: 'openSetItemDetail', arg: 'part', arg2: p.part_number, arg3: p.color_id || 0 },
      html`<span class="item-number-small" title="${p.part_number}">${p.bl_part_number || p.part_number}</span>`,
      tText('row.open', { name: partName(p.part_name) || p.part_number, nr: p.bl_part_number || p.part_number }),
    )}</td>
    <td class="max-200"${englishTitle(p.part_name)}>${partName(p.part_name) || '—'} ${sparePartBadge(p)}</td>
    <td><div class="inline-row-5"><div class="color-dot" data-color-hex="${escHex(p.color_hex, 'var(--s300)')}"></div>${colorName(p.color_name)}</div></td>
    <td>${catLabel(p.category_name)}</td>
    <td><span class="item-number">${numberFormat(locale()).format(p.total_quantity || 0)}</span></td>
    <td class="text-small">${(p.in_sets || '').replace(/,/g, ', ')}</td>
  </tr>`;
}

/** A colour header: a row of its own in the one grid of all parts (a grid per colour made twelve parts in
 * twelve colours twelve almost empty grids). @param {{ color: string, hex: string | null | undefined, n: number, id: number }} g */
export function groupHead(g) {
  return html`<div class="group-hd" data-group="${g.id}">
    <div class="color-dot large" data-color-hex="${escHex(g.hex, 'var(--s300)')}"></div>
    <span class="group-title">${g.color ? colorName(g.color) : tText('parts.color_unknown')}</span>
    <span class="group-sub">${tText('parts.group_types', { n: g.n })}</span>
  </div>`;
}
