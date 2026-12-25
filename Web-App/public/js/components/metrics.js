// The metrics above the collection (sets, parts, minifigs, instructions).
import { tText } from '../../i18n.js';
import { api } from '../generic/api.js';
import { partsBreakdown } from './components.js';
import { byId, setHtml } from '../generic/dom.js';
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
  byId(id).textContent = fmtBig(n);
  const label = byId(id).parentElement?.querySelector('.bstat-l');
  if (!(label instanceof HTMLElement)) return;
  label.dataset.i18n = key;
  label.dataset.i18nVars = JSON.stringify({ n });
  label.textContent = tText(key, { n });
}

/** @param {string} id @param {number | null | undefined} n */
function hideWhenZero(id, n) {
  const tile = byId(id)?.closest('.bstat');
  if (tile instanceof HTMLElement) tile.hidden = !n;
}

const askStats = (/** @type {string} */ scope) => api('GET', `/v2/stats${scope}`);
/** Figures asked for before the collection's page arrived, by account filter. @type {Map<string, ReturnType<typeof askStats>>} */
const _ahead = new Map();

/** Asks for the figures while the collection's page still loads (app-shell.js): its first loadStats() then
 * writes them in the task the page mounts in, before the one-line row is ever painted and could wrap. */
export function askStatsAhead() {
  const scope = scopeQuery('gallery');
  if (!_ahead.has(scope)) _ahead.set(scope, askStats(scope));
}

export async function loadStats() {
  // Metrics with the same account filter as the list: otherwise the whole household's total kept
  // showing under "mine only".
  const scope = scopeQuery('gallery');
  const ahead = _ahead.get(scope);
  _ahead.clear();
  const d = await (ahead ?? askStats(scope));
  if (!d.success || !d.stats) return;
  const stats = d.stats;
  // "x Sets · y Exemplare", always, as in the app: Sets are distinct numbers, copies count each box.
  const qty = stats.total_quantity || stats.total_sets;
  metric('bstat-sets', 'gallery.stat.sets', stats.total_sets);
  const copies = byId('bstat-sets-sub');
  if (copies) {
    copies.dataset.i18n = 'gallery.stat.copies';
    copies.dataset.i18nVars = JSON.stringify({ n: qty });
    copies.textContent = tText('gallery.stat.copies', { n: qty });
  }
  metric('bstat-parts', 'gallery.stat.parts', stats.total_parts || 0);
  showPartsHint(stats);
  metric('bstat-minifigs', 'gallery.stat.minifigs', stats.total_minifigs || 0);
  metric('bstat-instr', 'gallery.stat.instructions', stats.total_instructions || 0);
  // "0 Minifiguren" and "0 Anleitungen" lead nowhere: each tile appears with its first entry
  // (docs/ui-glossary.md). They start hidden (gallery.html), so none flashes before this answer.
  hideWhenZero('bstat-minifigs', stats.total_minifigs);
  hideWhenZero('bstat-instr', stats.total_instructions);
}

/**
 * 0 parts despite having sets means: the part lists are still missing. Without this sentence it would
 * look like a bug. On a phone it sits in #bstat-hint below the whole row, not inside it.
 * @param {NonNullable<import('../../../frontend-types/api').ApiSuccess<'GET', '/v2/stats'>['stats']>} stats
 */
function showPartsHint(stats) {
  const noLists = !stats.total_parts && stats.total_sets > 0;
  const explanation = noLists ? tText('parts.stat.without_listen', { n: stats.total_sets }) : '';
  // Without a Rebrickable key no list can arrive: an administrator gets the way to enter it right here.
  const keyMissing = noLists && loggedInAccount?.isAdmin && !String(settingsSnapshot?.rebrickable_api_key || '').trim();
  setHtml(
    byId('bstat-parts-sub'),
    keyMissing
      ? html`${explanation} <button type="button" class="text-button bstat-action" data-click="openRbHint">${tText('rb_key.banner_link')}</button>`
      : html`${explanation || partsBreakdown(stats.set_parts ?? 0, stats.manual_parts ?? 0)}`,
  );
  byId('bstat-hint').textContent = explanation;
}
