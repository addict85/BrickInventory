// One building instruction in a set's detail. The owner's dialog and the guest's share it, so an
// instruction looks and opens alike in both: a file in the in-app viewer, a foreign page in a new tab.
import { html, safeUrl } from '../core/escaping.js';
import { ico, newTabHint } from '../generic/dom.js';
import { t, tText } from '../../i18n.js';

/**
 * @param {{ id: number, description: string | null, href: string, file: boolean, manual?: boolean }} i
 *   `href` is the file's address when `file`, otherwise the source page
 * @param {unknown} [after] markup behind the badge (the owner's remove button)
 */
export function instructionRow(i, after = '') {
  const label = i.description || t('instr.label');
  const link = i.file
    ? html`<a class="cursor-pointer" href="${safeUrl(i.href)}" data-click="openPdfViewerLink" data-arg="${i.href}" data-arg2="${i.description || ''}">${label}</a>`
    : html`<a href="${safeUrl(i.href)}" target="_blank" rel="noopener">${label}${newTabHint()}</a>`;
  // The kind as text, not only as colour or icon: “manual” can be deleted, the other two cannot.
  const kind = i.manual ? 'manual' : i.file ? 'local' : 'external';
  const badge = i.manual ? 'file' : i.file ? 'save' : 'globe';
  return html`<div class="ii" id="instr-${i.id}">
      ${link}
      <span class="ii-kind ii-kind-${kind}">${ico(badge)}<span>${tText(`instr.badge_${kind}`)}</span></span>
      ${after}
    </div>`;
}
