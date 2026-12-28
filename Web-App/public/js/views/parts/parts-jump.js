// A jump to a colour or a category of the parts list ordered by it: the list pages by cursor, so a group far
// down may not be loaded yet; the jump loads on until it is there.
import { tText } from '../../../i18n.js';
import { categoryName, colorName } from '../../core/foreign-words.js';
import { html } from '../../core/escaping.js';
import { byId, setHtml } from '../../generic/dom.js';
import { toast } from '../../generic/messages.js';
import { categoryLabels } from '../../components/parts-filter.js';

/** @typedef {import('../../../../frontend-types/contract').GET_api_v2_parts['parts'][number]} PartRow */
/** @typedef {{ part: PartRow, head?: undefined } | { head: { color: string }, part?: undefined }} Entry */
/** @typedef {'color' | 'category'} JumpKind */

/** Per kind: the choices (value as the rows carry it, text as shown) and the value of an entry. */
const KINDS = {
  color: {
    choices: () =>
      [...(byId('parts-color')?.options ?? [])]
        .map(o => o.value)
        .filter(Boolean)
        .map(c => ({ value: c, text: colorName(c) })),
    of: (/** @type {Entry | undefined} */ e) => (e?.head ? e.head.color : (e?.part?.color_name ?? '')),
    show: colorName,
  },
  // The English name the server sorts by (category_label), shown in the UI language.
  category: {
    choices: () =>
      categoryLabels()
        .map(c => ({ value: c, text: categoryName(c) }))
        .sort((a, b) => a.text.localeCompare(b.text)),
    of: (/** @type {Entry | undefined} */ e) => e?.part?.category_label ?? '',
    show: categoryName,
  },
};

/**
 * Shows the choice where it helps, filled with the groups of the filter's list.
 * @param {JumpKind} kind @param {boolean} grouped the list is ordered by `kind` and not filtered to one group
 */
export function offerJump(kind, grouped) {
  const box = byId('parts-jump-box');
  const sel = byId('parts-jump');
  if (!box || !sel) return;
  const choices = KINDS[kind].choices();
  box.hidden = !grouped || choices.length < 2;
  if (box.hidden || (sel.dataset.kind === kind && sel.options.length === choices.length + 1)) return;
  sel.dataset.kind = kind;
  const label = box.querySelector('label');
  const labelKey = kind === 'category' ? 'parts.jump_label_category' : 'parts.jump_label';
  if (label) {
    label.setAttribute('data-i18n', labelKey);
    label.textContent = tText(labelKey);
  }
  setHtml(
    sel,
    html`<option value="">${tText(kind === 'category' ? 'parts.jump_choose_category' : 'parts.jump_choose')}</option>${choices.map(c => html`<option value="${c.value}">${c.text}</option>`)}`,
  );
}

/**
 * @param {HTMLSelectElement} sel the choice; reset afterwards, so the same group can be chosen again
 * @param {{ entries: () => Entry[], more: () => Promise<boolean> | null, show: (i: number) => void }} list
 *   `more` loads the next page (false: it failed), null once there is none
 */
export async function jumpTo(sel, list) {
  const value = sel.value;
  const kind = KINDS[sel.dataset.kind === 'category' ? 'category' : 'color'];
  if (!value) return;
  sel.disabled = true;
  try {
    let i = list.entries().findIndex(e => kind.of(e) === value);
    while (i < 0) {
      const next = list.more();
      if (!next) break;
      // Without that page nobody knows whether the group exists: the end of the list offers the retry.
      if (!(await next)) {
        toast(tText('list.more_failed'), 'error');
        return;
      }
      i = list.entries().findIndex(e => kind.of(e) === value);
    }
    if (i < 0) toast(tText('parts.jump_missing', { name: kind.show(value) }), 'info');
    else list.show(i);
  } finally {
    sel.disabled = false;
    sel.value = '';
  }
}
