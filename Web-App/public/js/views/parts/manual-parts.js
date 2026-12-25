// The parts captured by hand, above the parts from sets: the same filter bar applies to both lists.
import { t, tText } from '../../../i18n.js';
import { colorName, partName } from '../../core/foreign-words.js';
import { escHex, html } from '../../core/escaping.js';
import { genuine } from '../../core/registry.js';
import { api } from '../../generic/api.js';
import { imageTag, imgUrl, placeholderContent, thumbUrl } from '../../generic/images.js';
import { byId, TRASH_ICON_SVG, setHtml } from '../../generic/dom.js';
import { fmtN } from '../../generic/format.js';
import { condBadges, ownerBadges, tileName, tileOpen } from '../../components/components.js';
import { scopeQuery } from '../../components/account-filter.js';
import { accountCurrency } from '../../core/state.js';
import { manualParts, manualQuery, manualTable, setManualParts, tablesView } from '../../components/manual-items.js';
import { drawPartsFilter, partFitsToFilter, reconcilePartsEmpty } from '../../components/parts-filter.js';
import { isGuest } from '../../core/share-mode.js';
import { windowRows } from '../../components/windowed-rows.js';

export async function loadManualParts() {
  const [d, v] = await Promise.all([
    api('GET', `/v2/parts/manual${manualQuery('parts', 'parts-search')}`),
    // The same filter as the list, or counter and sum would come from different scopes.
    api('GET', `/v2/finance/parts-valuation${scopeQuery('parts')}`),
  ]);
  if (!d.success) return;
  setManualParts(d.parts || []);
  renderManualParts();
  if (v.success) {
    if (byId('mp-count')) byId('mp-count').textContent = String(d.parts.length);
    if (byId('mp-qty')) byId('mp-qty').textContent = String(d.parts.reduce((s, p) => s + (p.quantity || 0), 0));
    if (byId('mp-val')) byId('mp-val').textContent = fmtN(v.value_total, v.currency || accountCurrency);
  }
}

export function renderManualParts() {
  const el = byId('manual-parts-list');
  drawPartsFilter();
  const parts = manualParts().filter(partFitsToFilter);
  reconcilePartsEmpty(!parts.length);
  if (byId('manual-parts-n'))
    byId('manual-parts-n').textContent = parts.length ? tText('parts.group_types', { n: parts.length }) : '';
  if (!parts.length) {
    el.replaceChildren();
    return;
  }
  if (tablesView('parts-view')) {
    setHtml(el, manualTable(parts, 'part'));
    if (typeof window.__bimLabelTables === 'function') window.__bimLabelTables(el.querySelector('table'));
    return;
  }
  // Windowed like the lists below it: a few hundred tiles drawn at once held up the page's first frames.
  const grid = document.createElement('div');
  grid.className = 'man-grid';
  el.replaceChildren(grid);
  windowRows({
    container: grid,
    count: parts.length,
    render: (a, b) => parts.slice(a, b).map(manualPartTile),
    estimate: 260,
  });
}

/** Preview via the server proxy as everywhere: never the CDN image in full resolution in the tile.
 * @param {ManualPart} p */
function partTileImage(p) {
  const imgSrc = imgUrl(thumbUrl(p.image_local || p.image_url) || p.image_local || p.image_url || '', true);
  if (imgSrc) return imageTag({ src: imgSrc, alt: '', class: 'man-tile-img', ph: 'part' });
  return html`<span class="image-ph man-tile-img" aria-hidden="true">${placeholderContent('part')}</span>`;
}

/** One captured part as a tile; a share's guest gets it without the delete corner and its key.
 * @param {ReturnType<typeof manualParts>[number]} p */
function manualPartTile(p) {
  const img = partTileImage(p);
  const colorRow = p.color_name
    ? html`<div class="man-tile-color">${p.color_hex ? html`<span class="man-tile-swatch" data-color-hex="${escHex(p.color_hex, 'var(--s300)')}"></span>` : ''}${colorName(p.color_name)}</div>`
    : '';
  // As for the minifigures: weighted by quantity over the acquisitions.
  const partPrice = p.avg_purchase_price ?? p.unit_price ?? p.purchase_price;
  // Unit price as in the finances with "each"; next to "×{n}" the bare amount would read as a sum.
  const priceStr = partPrice != null ? tText('finance.per', { price: fmtN(partPrice, accountCurrency) }) : '—';
  const condBadge = condBadges(p);
  const k = tileName();
  const open = tileOpen({
    click: 'openManDetail',
    args: ['part', p.part_number, p.color_id || 0],
    k,
    label: partName(p.part_name) || '—',
    prefix: p.bl_part_number || p.part_number,
    ...(isGuest() ? {} : { shortcut: 'Delete' }),
  });
  return html`<div class="man-tile cursor-pointer" data-click="openManDetail" data-arg="part" data-arg2="${p.part_number}" data-arg3="${p.color_id || 0}">
    ${img}
    <div class="man-tile-num" title="${p.part_number}" aria-hidden="true">${p.bl_part_number || p.part_number}</div>
    <div class="man-tile-name">${open}</div>
    ${colorRow}
    <div class="tile-more"${k.part(0)}>
    <div class="tag-row">
      <span class="qbadge">×${p.quantity}</span>${condBadge}${ownerBadges(p)}
    </div>
    <div class="price man-price">${priceStr}</div>
    </div>
    ${isGuest() ? '' : html`<div class="ca"><button type="button" class="delbtn" tabindex="-1" data-click="deleteManualPartStop"${genuine()} data-arg="${p.part_number}" data-arg2="${p.color_id || 0}" data-arg3="${p.user_id || ''}" data-key-hint="${tText('tile.delete_key')}" title="${t('parts.delete.title')}" aria-label="${tText('tile.delete_named', { name: p.bl_part_number || p.part_number })}">${TRASH_ICON_SVG}</button></div>`}
  </div>`;
}
