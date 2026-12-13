// The wanted list as loaded, and what the list and its detail dialog both do with an entry:
// name its condition, read its key, delete it, take it over into the collection. A change
// announces itself ('wantedChanged'); the list reloads.
import { emit } from '../core/events.js';
import { t, tRaw } from '../../i18n.js';
import { api } from '../generic/api.js';
import { G, buttonBusy } from '../generic/dom.js';
import { amountFromField, quantityFromField } from '../generic/form.js';
import { toast, showError } from '../generic/messages.js';
import { deleteRestorable } from './deletion.js';
import { emptyLocationField, selectedStorage } from './account-locations.js';
import { viewState } from '../core/view-state.js';

/** @typedef {import('../../../frontend-types/contract').WantedItem} WantedRow */
const wantedListState = viewState(() => ({
  // What you want, kept apart from what you own — hence its own table: in `sets` a wanted item
  // would count in the gallery, parts, portfolio and finances, and every view would need a filter.
  /** The most recently loaded list — for the buttons that point to a row. */
  /** The item the take-into-collection dialog currently shows. */
  /** @type {string | null} */
  takeover: null,
}));

/**
 * @param {string} c
 */
export function conditionText(c) {
  return t(c === 'U' ? 'common.condition_used' : 'common.condition_new');
}

/** setNumber|condition|user_id — a row's key, as built by row(). */
/** @param {string | null | undefined} arg */
export function parseKey(arg) {
  const [set_number, condition, owner] = String(arg || '').split('|');
  return { set_number, condition, owner_user_id: parseInt(owner, 10) };
}

/** @param {string} arg */
export async function deleteWantedItem(arg) {
  const { set_number, condition, owner_user_id } = parseKey(arg);
  if (!set_number) return;
  const p = new URLSearchParams({ owner_user_id: String(owner_user_id) });
  // Undo recreates the item; besides number, condition and owner it has nothing of its own.
  const d = await deleteRestorable({
    request: () => api('DELETE', `/v2/wanted/${encodeURIComponent(set_number)}/${encodeURIComponent(condition)}?${p}`),
    message: tRaw('wanted.deleted'),
    undo: async () => {
      const r = await api('POST', '/v2/wanted', { set_number, condition, owner_user_id });
      if (!r?.success) showError(r);
      return !!r?.success;
    },
    after: () => emit('wantedChanged'),
  });
  if (d) emit('wantedChanged');
}

/**
 * Taking it into the gallery, step 1: ask. Quantity, purchase price and condition at purchase time are
 * rarely those of the wanted item; the condition is pre-filled but stays editable.
 */
/** @param {string} arg */
export function takeOverWantedItem(arg) {
  const { set_number, condition } = parseKey(arg);
  if (!set_number) return;
  wantedListState.takeover = arg;
  const w = wantedList.items.find(x => x.set_number === set_number && x.condition === condition);
  G('mk-take-tit').textContent = w?.name || set_number;
  G('mk-take-qty').value = '1';
  G('mk-take-price').value = '';
  G('mk-take-cond').value = condition === 'U' ? 'U' : 'N';
  emptyLocationField('mk-take-storage');
  G('mk-take-modal').classList.add('open');
}

export function closeTakeover() {
  G('mk-take-modal').classList.remove('open');
  wantedListState.takeover = null;
}

/**
 * Step 2: do it. The rule lives on the server (addSet, then the wanted item and alert go away). The
 * condition is sent twice — in the path the wanted item's, in the body the recorded one — because you can
 * end up buying something other than what you wished for.
 */
export async function confirmTakeover() {
  if (!wantedListState.takeover) return;
  const { set_number, condition, owner_user_id } = parseKey(wantedListState.takeover);
  const price = amountFromField('mk-take-price');
  const qty = quantityFromField('mk-take-qty');
  if (!price.ok || !qty.ok) return;
  const release = buttonBusy(G('mk-take-ok'));
  try {
    const d = await api(
      'POST',
      `/v2/wanted/${encodeURIComponent(set_number)}/${encodeURIComponent(condition)}/take-over`,
      {
        owner_user_id,
        quantity: qty.value,
        // Empty means "no purchase price" — the server then inserts the market price, exactly as on the
        // normal recording path.
        purchase_price: price.value ?? undefined,
        condition: G('mk-take-cond').value,
        storage: selectedStorage('mk-take-storage'),
      },
    );
    if (!d?.success) return;
    closeTakeover();
    // 'exists' means: the set was already in view. The wanted item is still fulfilled and disappears —
    // otherwise it would state for something you already have.
    toast(tRaw(d.action === 'exists' ? 'wanted.taken_existing' : 'wanted.taken'), 'success');
    emit('wantedChanged');
    emit('collectionLoad');
  } finally {
    release();
  }
}

/** The entries as last loaded (filter and account choice applied). */
export const wantedList = {
  /** @type {import('../../../frontend-types/contract').WantedItem[]} */
  items: [],
};
