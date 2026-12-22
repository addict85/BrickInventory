// A jump to a colour group of the parts list ordered by colour: the list pages by cursor, so a colour far
// down may not be loaded yet; the jump loads on until it is there.
import { colorName, tRaw } from '../../../i18n.js';
import { html } from '../../core/escaping.js';
import { G, setHtml } from '../../generic/dom.js';
import { toast } from '../../generic/messages.js';

/** @typedef {import('../../../../frontend-types/contract').GET_api_v2_parts['parts'][number]} PartRow */
/** @typedef {{ part: PartRow, head?: undefined } | { head: { color: string }, part?: undefined }} Entry */

/** Shows the choice where it helps, filled with the colours of the filter's list. @param {boolean} grouped */
export function offerColorJump(grouped) {
  const box = G('parts-jump-box');
  const sel = G('parts-jump');
  if (!box || !sel) return;
  const colors = [...(G('parts-color')?.options ?? [])].map(o => o.value).filter(Boolean);
  box.hidden = !grouped || colors.length < 2;
  if (box.hidden || sel.options.length === colors.length + 1) return;
  setHtml(
    sel,
    html`<option value="">${tRaw('parts.jump_choose')}</option>${colors.map(c => html`<option value="${c}">${colorName(c)}</option>`)}`,
  );
}

/** The colour of an entry: a header's own, a part's. @param {Entry | undefined} e */
const entryColor = e => (e?.head ? e.head.color : (e?.part?.color_name ?? ''));

/**
 * @param {HTMLSelectElement} sel the choice; reset afterwards, so the same colour can be chosen again
 * @param {{ entries: () => Entry[], more: () => Promise<unknown> | null, show: (i: number) => void }} list
 *   `more` loads the next page, null once there is none
 */
export async function jumpToColor(sel, list) {
  const color = sel.value;
  if (!color) return;
  sel.disabled = true;
  try {
    let i = list.entries().findIndex(e => entryColor(e) === color);
    while (i < 0) {
      const next = list.more();
      if (!next) break;
      await next;
      i = list.entries().findIndex(e => entryColor(e) === color);
    }
    if (i < 0) toast(tRaw('parts.jump_missing', { name: colorName(color) }), 'info');
    else list.show(i);
  } finally {
    sel.disabled = false;
    sel.value = '';
  }
}
