// Deleting a set and re-importing its parts: from the tile, the table row and the detail dialog
// alike, so the question about other accounts' copies and the undo stay the same everywhere.
import { emit } from '../core/events.js';
import { registerActions } from '../core/registry.js';
import { tRaw } from '../../i18n.js';
import { counted } from '../generic/format.js';
import { api } from '../generic/api.js';
import { toast } from '../generic/messages.js';
import { deleteRestorable } from './deletion.js';
import { deleteWithChoice } from '../generic/confirm-prompt.js';
import { accountDisplay } from './components.js';
import { gallerySets, loggedInAccount, openSet } from '../core/state.js';
/** @typedef {import('../core/state.js').Tile} Tile */

/**
 * Which copies to delete. The own set goes without a question (the toast offers "undo"); if the set also
 * belongs to other accounts, it names accounts and quantities and lets you choose: otherwise the other
 * account's copy was silently deleted too.
 * @param {string} sn @param {string} name @param {Tile | null | undefined} set
 * @returns {Promise<string | null>} '' for all accounts, an account id, or null if cancelled
 */
async function deletionChoice(sn, name, set) {
  const title = tRaw('gallery.delete.title');
  const foreign = (set?.owners || []).some(o => o.id !== loggedInAccount?.id);
  if (!foreign) return '';
  const ad = await api('GET', `/v2/sets/${encodeURIComponent(sn)}/acquisitions`);
  const accounts = (set?.owners || []).map(o => ({
    ...o,
    n: (ad?.acquisitions || [])
      .filter(a => (a.owner_user_id ?? loggedInAccount?.id) === o.id)
      .reduce((s, a) => s + (a.quantity || 0), 0),
  }));
  const list = accounts.map(k => `${accountDisplay(k)} ×${k.n}`).join(', ');
  const total = accounts.reduce((s, k) => s + k.n, 0);
  // Pre-selected is the fewest, the own copy first: Enter would otherwise also have deleted the other one.
  const order = [...accounts].sort(
    (x, y) => Number(y.id === loggedInAccount?.id) - Number(x.id === loggedInAccount?.id),
  );
  return deleteWithChoice(title, tRaw('gallery.delete.accounts', { name, accounts: list }), [
    ...order.map(k => ({
      value: String(k.id),
      text: tRaw('gallery.delete.only', { account: accountDisplay(k), n: k.n }),
    })),
    { value: '', text: tRaw('gallery.delete.all', { n: total }) },
  ]);
}

/**
 * Delete a set: the one place that deletes one, restorable through the trash.
 * @returns {Promise<boolean>} true if it was really deleted
 * @param {string} sn
 */
export async function delSet(sn) {
  const known =
    (openSet && openSet.set_number === sn ? openSet : null) || (gallerySets || []).find(x => x.set_number === sn);
  const name = known?.name || sn;
  const account = await deletionChoice(sn, name, known);
  if (account === null) return false;
  const owner = (known?.owners || []).find(o => String(o.id) === account);
  const nr = CSS.escape(sn);
  const d = await deleteRestorable({
    request: () => api('DELETE', `/v2/sets/${sn}${account ? `?accounts=${account}` : ''}`),
    message: `${tRaw('users.deleted', { name })}${owner ? ` · ${accountDisplay(owner)}` : ''}`,
    focus: `.sc[data-arg="${nr}"] .tile-open, tr[data-arg="${nr}"] .row-open`,
  });
  if (!d) return false;
  emit('collectionLoad');
  emit('loadParts');
  return true;
}
/** @param {string} sn */
export async function reimportParts(sn) {
  // The result replaces the progress message instead of standing next to it.
  const progress = toast(tRaw('detail.importing_parts', { sn }), 'info');
  const d = await api('POST', `/v2/sets/${sn}/parts`);
  progress?.remove();
  if (d.success) {
    toast(
      tRaw('detail.parts_imported', { count: d.count, pieces: counted('common.n_parts', Number(d.pieces) || 0) }),
      'success',
    );
    emit('loadParts');
  } else toast(d.error, 'error');
}

/**
 * @param {string} sn
 * @param {Event | undefined} ev
 */
function delSetStop(sn, ev) {
  ev?.stopPropagation();
  delSet(sn);
}

registerActions({ delSet, delSetStop, reimportParts });
