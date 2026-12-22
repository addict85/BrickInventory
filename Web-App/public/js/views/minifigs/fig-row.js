// One minifigure as a row of the table view, beside the card of the tile view.

/** @typedef {import('../../../../frontend-types/contract').GET_api_v2_minifigs['figs'][number]} Minifig */

import { rowsButton } from '../../components/components.js';
import { tText } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { imageTag, placeholderContent, imgUrl, thumbUrl } from '../../generic/images.js';
import { fmtDate } from '../../generic/format.js';

/** A figure from a set as a table row; clickable like the tile, the same detail dialog in both views.
 * @param {Minifig} f */
export function figRow(f) {
  const imgSrc = imgUrl(thumbUrl(f.image_local || f.image_url) || f.image_local || f.image_url || '', true);
  const dateVal = /** @type {string | null} */ (f.set_added_at || null);
  const captured = dateVal ? fmtDate(dateVal) : '—';
  return html`<tr class="cursor-pointer" data-click="${f.source === 'manual' ? 'openManDetail' : 'openSetItemDetail'}" data-arg="fig" data-arg2="${f.fig_number}" data-arg3="0">
          <td>${imgSrc ? imageTag({ src: imgSrc, alt: '', class: 'image-small', ph: 'minifig' }) : html`<span class="image-ph image-small" aria-hidden="true">${placeholderContent('minifig')}</span>`}</td>
          <td>${rowsButton(
            {
              click: f.source === 'manual' ? 'openManDetail' : 'openSetItemDetail',
              arg: 'fig',
              arg2: f.fig_number,
              arg3: 0,
            },
            html`<span class="item-number-small">${f.fig_number}</span>`,
            tText('row.open', { name: f.fig_name || f.fig_number, nr: f.fig_number }),
          )}</td>
          <td class="max-200">${f.fig_name || '—'}</td>
          <td><span class="item-number">${f.total_quantity || f.quantity}</span></td>
          <td class="text-small">${captured}</td>
        </tr>`;
}
