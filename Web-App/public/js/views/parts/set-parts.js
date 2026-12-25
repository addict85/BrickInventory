import { detailRow, rowsButton } from '../../components/components.js';
import { locale, t, tText } from '../../../i18n.js';
import { categoryName, colorName } from '../../core/foreign-words.js';
import { escHex, html, joinHtml } from '../../core/escaping.js';
import { api } from '../../generic/api.js';
import { imageTag, placeholderContent, fullUrl, imgUrl, thumbUrl, setDialogImage } from '../../generic/images.js';
import { ico, byId, setHtml } from '../../generic/dom.js';
import { showError } from '../../generic/messages.js';
import { scopeQuery } from '../../components/account-filter.js';
import { loadLocations, locationBlock, loadLocationSelection } from '../../components/detail-fields.js';
import { jumpTo } from '../../core/targets.js';
import { registerActions } from '../../core/registry.js';
import { emit } from '../../core/events.js';
import { background } from '../../generic/error-capture.js';
import { guestHides, isGuest } from '../../core/share-mode.js';
import { mountView } from '../../generic/templates.js';
import setItemTemplate from '../../../../views/gallery/set-item.html';
import { frameLoading } from '../../components/view-frame.js';

mountView(setItemTemplate);
// Detail of parts and minifigs from sets: no market price, quantity from the inventories.
/** The sets a part or minifig occurs in, as a clickable list. @param {{ set_number: string, name?: string | null, set_name?: string | null, image_local?: string | null, image_url?: string | null, quantity?: number | null }[]} sets */
function usedInList(sets) {
  // The sets as a table (image, number, name) like in the Finances tab: as running text each name sat
  // somewhere else. Every row opens the set detail and closes this dialog, two open windows couldn't be closed.
  const setImage = (/** @type {{ image_local?: string | null, image_url?: string | null }} */ s) => {
    const small = thumbUrl(s.image_local || s.image_url) || s.image_local || s.image_url || '';
    return small
      ? imageTag({ src: imgUrl(small, true), orig: imgUrl(s.image_url || ''), alt: '', class: 'image-34', ph: 'set' })
      : html`<span class="image-ph image-34" aria-hidden="true">${placeholderContent('set')}</span>`;
  };
  return sets.length
    ? html`<table class="sp-table" aria-label="${tText('setitem.used_in')}"><tbody>${sets.map(
        s => html`
        <tr>
          <td class="sp-col-image">${setImage(s)}</td>
          <td class="sp-col-number">${rowsButton({ click: 'openSetFromItem', arg: s.set_number }, s.set_number, tText('row.open', { name: s.set_name || s.set_number, nr: s.set_number }))}</td>
          <td class="sp-col-name">${s.set_name || ''}</td>
          <td class="sp-col-qty">×${(s.quantity || 0).toLocaleString(locale())}</td>
        </tr>`,
      )}</tbody></table>`
    : html`<span class="text-medium">${t('setitem.used_in_none')}</span>`;
}

/** The item's own rows: quantity, color, category, spare flag and, for parts, the storage location.
 * @param {string} type @param {string} id @param {number} color
 * @param {import('../../../../frontend-types/api').ApiResponse<'GET', `/v2/parts/${string}/${string}/sets`>['item'] | import('../../../../frontend-types/api').ApiResponse<'GET', `/v2/minifigs/${string}/sets`>['item']} item */
function itemRows(type, id, color, item) {
  const rows = [];
  // Quantity for display only: it comes from the sets' inventories. toLocaleString as on the parts tile —
  // fmtN() is the money formatter and turned 6 into "EUR 6.00×".
  rows.push(
    detailRow(
      t('setitem.total_qty'),
      html`<span class="mono-strong">×${String((item?.total_quantity || 0).toLocaleString(locale()) ?? '')}</span>`,
    ),
  );

  if (type === 'part' && item?.color_name) {
    const dot = item.color_hex
      ? html`<span class="color-dot dot-gap" data-color-hex="${escHex(item.color_hex, 'var(--s300)')}"></span>`
      : '';
    rows.push(detailRow(t('parts.color_label'), html`${dot}${colorName(item.color_name)}`));
  }
  if (item?.category_name) rows.push(detailRow(t('setitem.category'), categoryName(String(item.category_name))));
  if (item?.is_spare) rows.push(detailRow(t('parts.spare_tag'), ico('ok')));

  // Parts only (a minifig sits in its set); written to every row of the part/color pair. Never a guest's.
  if (type === 'part' && !isGuest()) {
    // The location list belongs to the owner, as with a set. owner_ids instead of owners, because grouped
    // part rows carry no owner badge.
    background(loadLocationSelection(item?.owner_ids), 'set-parts:loadLocationSelection');
    rows.push(
      detailRow(
        t('detail.storage'),
        locationBlock(
          'setitem-storage',
          item?.storage,
          html`data-change="savePartLocation" data-entry-type="part" data-part="${id}" data-color="${color}"
            data-owners="${(item?.owner_ids || []).join(',')}"`,
        ),
        { valueClass: 'dv-row dv-end dv-wrap' },
      ),
    );
  }
  return rows;
}

/**
 * @param {string} type
 * @param {string} id
 * @param {string | number} colorId
 */
async function openSetItemDetail(type, id, colorId) {
  // A row of the finances names a part or figure the share may not show: then it does not open.
  if (guestHides(type === 'fig' ? 'minifigs' : 'parts')) return;
  const color = parseInt(String(colorId), 10) || 0;
  emit('itemDialogTakenOver');
  const modal = byId('setitem-modal');
  const bodyEl = byId('setitem-body');
  const imgEl = byId('setitem-img');

  byId('setitem-tit').textContent = id;
  byId('setitem-sub').textContent = '';
  imgEl.hidden = true;
  frameLoading(bodyEl, { class: 'pad-1' });
  modal.classList.add('open');

  // Pass the account scope along as everywhere: in a household, the sibling account's set belongs too.
  const url =
    (type === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(id)}/sets`
      : `/v2/parts/${encodeURIComponent(id)}/${color}/sets`) + scopeQuery(type === 'fig' ? 'minifigs' : 'parts');
  const d = await api('GET', url);
  // Closed in the meantime? Then nothing more gets written in.
  if (!modal.classList.contains('open')) return;

  const item = d?.item || null;
  const sets = d?.sets || [];

  byId('setitem-tit').textContent = item?.name || id;
  byId('setitem-sub').textContent = id + (item?.color_name ? ' · ' + colorName(item.color_name) : '');

  // Through the proxy at full resolution; data-orig feeds the zoom.
  const raw = item?.image_local || item?.image_url || '';
  const full = raw ? imgUrl(fullUrl(raw), false) : '';
  if (full) setDialogImage(imgEl, full, full);
  imgEl.hidden = !full;

  const rows = itemRows(type, id, color, item);
  const list = usedInList(sets);
  // The table sits below the label (flex-direction:column): in the .dr row it slid next to "Used in" with
  // a single set, and the image touched the text.
  rows.push(
    detailRow(t('setitem.used_in'), list, {
      class: 'dr-stack',
      valueClass: 'dv-stack-full',
    }),
  );

  setHtml(bodyEl, joinHtml(rows));
}

/**
 * On leaving the field, not per keystroke; `this`, because two dialogs share the handler.
 * @this {unknown}
 */
async function savePartLocation() {
  const el = this instanceof HTMLInputElement ? this : byId('setitem-storage');
  if (!el) return;
  const number = el.dataset.part ?? '';
  const color = parseInt(el.dataset.color ?? '', 10) || 0;
  const url =
    el.dataset.entryType === 'fig'
      ? `/v2/minifigs/${encodeURIComponent(number)}/storage`
      : `/v2/parts/${encodeURIComponent(number)}/${color}/storage`;
  const d = await api('PUT', url, { storage: el.value });
  if (!d?.success) {
    showError(d);
    return;
  }
  await loadLocations();
  // A freshly typed location is now in the stock list — without this it would sit on the part but be
  // missing from the list it's chosen from next time.
  await loadLocationSelection(el.dataset.owners ? el.dataset.owners.split(',').map(Number) : []);
}

function closeSetItemDetail() {
  byId('setitem-modal').classList.remove('open');
}
byId('setitem-modal').addEventListener('click', e => e.target === e.currentTarget && closeSetItemDetail());

/**
 * From the part dialog to the set detail — one closes, the other opens.
 * @param {string} setNumber
 */
function openSetFromItem(setNumber) {
  closeSetItemDetail();
  jumpTo('setDetail', setNumber);
}

registerActions({
  openSetFromItem,
  openSetItemDetail,
  closeSetItemDetail,
  savePartLocation,
});
// A share's guest reads a captured part or figure like one from a set: the owner's dialog edits it.
if (isGuest()) registerActions({ openManDetail: openSetItemDetail });
