// The metrics above the collection (sets, parts, minifigs, instructions).
import { tRaw } from '../../i18n.js';
import { api } from '../generic/api.js';
import { partsBreakdown } from './components.js';
import { G, setHtml } from '../generic/dom.js';
import { html } from '../core/escaping.js';
import { loggedInAccount, settingsSnapshot } from '../core/state.js';
import { fmtBig } from '../generic/format.js';
import { scopeQuery } from './account-filter.js';

/**
 * A metric's number and label, singular or plural ("1 set"). The key and the number sit on the label, so
 * a language switch writes the same shape again.
 * @param {string} id
 * @param {string} key
 * @param {number} n
 */
function metric(id, key, n) {
  G(id).textContent = fmtBig(n);
  const label = G(id).parentElement?.querySelector('.bstat-l');
  if (!(label instanceof HTMLElement)) return;
  label.dataset.i18n = key;
  label.dataset.i18nVars = JSON.stringify({ n });
  label.textContent = tRaw(key, { n });
}

/** @param {string} id @param {number | null | undefined} n */
function hideWhenZero(id, n) {
  const tile = G(id)?.closest('.bstat');
  if (tile instanceof HTMLElement) tile.hidden = !n;
}

export async function loadStats() {
  // Metrics with the same account filter as the list: otherwise the whole household's total kept
  // showing under "mine only".
  const d = await api('GET', `/v2/stats${scopeQuery('gallery')}`);
  if (d.success && d.stats) {
    // "x Sets · y Exemplare", always, as in the app: Sets are distinct numbers, copies count each box.
    const qty = d.stats.total_quantity || d.stats.total_sets;
    metric('bstat-sets', 'gallery.stat.sets', d.stats.total_sets);
    const copies = G('bstat-sets-sub');
    if (copies) {
      copies.dataset.i18n = 'gallery.stat.copies';
      copies.dataset.i18nVars = JSON.stringify({ n: qty });
      copies.textContent = tRaw('gallery.stat.copies', { n: qty });
    }
    metric('bstat-parts', 'gallery.stat.parts', d.stats.total_parts || 0);
    // 0 parts despite having sets means: the part lists are still missing. Without this sentence it
    // would look like a bug. On a phone it sits in #bstat-hint below the whole row, not inside it.
    const noLists = !d.stats.total_parts && d.stats.total_sets > 0;
    const explanation = noLists ? tRaw('parts.stat.without_listen', { n: d.stats.total_sets }) : '';
    // Without a Rebrickable key no list can arrive: an administrator gets the way to enter it right here.
    const keyMissing =
      noLists && loggedInAccount?.isAdmin && !String(settingsSnapshot?.rebrickable_api_key || '').trim();
    setHtml(
      G('bstat-parts-sub'),
      keyMissing
        ? html`${explanation} <button type="button" class="text-button bstat-action" data-click="openRbHint">${tRaw('rb_key.banner_link')}</button>`
        : html`${explanation || partsBreakdown(d.stats.set_parts ?? 0, d.stats.manual_parts ?? 0)}`,
    );
    G('bstat-hint').textContent = explanation;
    metric('bstat-minifigs', 'gallery.stat.minifigs', d.stats.total_minifigs || 0);
    metric('bstat-instr', 'gallery.stat.instructions', d.stats.total_instructions || 0);
    // "0 Minifiguren" and "0 Anleitungen" lead nowhere: each tile appears with its first entry
    // (docs/ui-glossary.md). They start hidden (gallery.html), so none flashes before this answer.
    hideWhenZero('bstat-minifigs', d.stats.total_minifigs);
    hideWhenZero('bstat-instr', d.stats.total_instructions);
  }
}
