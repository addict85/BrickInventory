// The list of parts or figures captured by hand as tiles or as a table: one drawing for both tabs, windowed
// (windowed-rows.js), because a few hundred entries drawn at once hold up the page's first frames.
import { genuine } from '../core/registry.js';
import { condBadges, ownerBadges, rowsButton } from './components.js';
import { t, tText } from '../../i18n.js';
import { colorName } from '../core/foreign-words.js';
import { escHex, html } from '../core/escaping.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../generic/images.js';
import { TRASH_ICON_SVG, setHtml } from '../generic/dom.js';
import { fmtMoney } from '../generic/format.js';
import { accountCurrency } from '../core/state.js';
import { isGuest } from '../core/share-mode.js';
import { windowRows } from './windowed-rows.js';

/** @param {ManualPart | ManualMinifig} p @param {boolean} isPart */
function manualImageCell(p, isPart) {
  const imgSrc = imgUrl(thumbUrl(p.image_local || p.image_url) || p.image_local || p.image_url || '', true);
  const ph = isPart ? 'part' : 'minifig';
  return imgSrc
    ? imageTag({ src: imgSrc, alt: '', class: 'image-small', ph })
    : html`<span class="image-ph image-small" aria-hidden="true">${placeholderContent(ph)}</span>`;
}

/** For the part the trash carries (number, color, owner), for the figure (number, owner) — the same
 * order as on the tiles. @param {ManualPart | ManualMinifig} p @param {boolean} isPart @param {unknown} number */
function manualDeleteButton(p, isPart, number) {
  const deleteClick = isPart ? 'deleteManualPartStop' : 'deleteManualFigStop';
  const deleteTitle = tText(isPart ? 'parts.delete.title' : 'figs.delete');
  const deleteArgs = isPart
    ? html`data-arg="${number}" data-arg2="${p.color_id || 0}" data-arg3="${p.user_id || ''}"`
    : html`data-arg="${number}" data-arg2="${p.user_id || ''}"`;
  return html`<button class="delbtn" data-click="${deleteClick}"${genuine()} ${deleteArgs} title="${deleteTitle}" aria-label="${deleteTitle}">${TRASH_ICON_SVG}</button>`;
}

/** @param {ManualPart | ManualMinifig} p */
function colorCell(p) {
  const name = 'color_name' in p && typeof p.color_name === 'string' ? p.color_name : null;
  return html`<td><div class="inline-row-5">${p.color_hex ? html`<div class="color-dot" data-color-hex="${escHex(p.color_hex, 'var(--s300)')}"></div>` : ''}${colorName(name)}</div></td>`;
}

/** @param {ManualPart | ManualMinifig} p @param {boolean} isPart @param {'part'|'fig'} kind */
function manualRow(p, isPart, kind) {
  const number = isPart ? p.part_number : p.fig_number;
  const blNumber = (isPart ? p.bl_part_number : p.bl_fig_number) || number;
  const name = isPart ? p.part_name : p.fig_name;
  const price = p.avg_purchase_price ?? p.unit_price ?? p.purchase_price;
  return html`<tr class="cursor-pointer" data-click="openManDetail" data-arg="${kind}" data-arg2="${number}" data-arg3="${isPart ? p.color_id || 0 : 0}">
    <td>${manualImageCell(p, isPart)}</td>
    <td>${rowsButton(
      { click: 'openManDetail', arg: kind, arg2: String(number), arg3: isPart ? Number(p.color_id) || 0 : 0 },
      html`<span class="item-number-small" title="${number}">${blNumber}</span>`,
      tText('row.open', { name: name || number, nr: blNumber }),
    )}</td>
    <td class="max-200">${name || '—'}</td>
    ${isPart ? colorCell(p) : ''}
    <td><span class="item-number">${p.quantity || 0}</span></td>
    <td>${condBadges(p, true)}</td>
    <td class="price">${fmtMoney(price, accountCurrency)}</td>
    ${isGuest() ? '' : html`<td class="text-small">${p.storage || ''}</td><td>${manualDeleteButton(p, isPart, number)}${ownerBadges(p)}</td>`}
  </tr>`;
}

/** The empty table: the heading of its columns, the rows come with the window. @param {'part'|'fig'} kind */
function manualTable(kind) {
  const isPart = kind === 'part';
  const header = [
    t('col.image_th'),
    isPart ? t('col.part_nr') : t('col.number'),
    t('col.name'),
    ...(isPart ? [t('col.color')] : []),
    t('detail.qty'),
    t('common.condition'),
    t('detail.purchase_price'),
    // Where it is kept and the delete button: the owner's, never a share's guest's.
    ...(isGuest() ? [] : [t('detail.storage'), '']),
  ];
  return html`<div class="tw"><table class="dt fs-2" aria-label="${tText(isPart ? 'parts.manual_section' : 'finance.figs_section')}"><thead><tr>${header.map(h => html`<th>${h}</th>`)}</tr></thead><tbody></tbody></table></div>`;
}

/**
 * @template {ManualPart | ManualMinifig} E
 * @param {HTMLElement} el
 * @param {E[]} items
 * @param {{ kind: 'part' | 'fig', table: boolean, tile: (e: E) => import('../core/escaping.js').Markup }} o
 */
export function drawManualList(el, items, { kind, table, tile }) {
  if (!items.length) {
    el.replaceChildren();
    return;
  }
  setHtml(el, table ? manualTable(kind) : html`<div class="man-grid"></div>`);
  const container = el.querySelector(table ? 'tbody' : '.man-grid');
  if (!(container instanceof HTMLElement)) return;
  windowRows({
    container,
    count: items.length,
    render: (a, b) => items.slice(a, b).map(table ? e => manualRow(e, kind === 'part', kind) : tile),
    estimate: table ? 60 : 260,
  });
}
