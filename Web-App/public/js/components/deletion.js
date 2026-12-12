// One rule for deleting: what can be restored goes at once and offers "undo" in the toast; what is gone
// for good asks first. A question before every delete trains a blind "yes" — and then it no longer
// protects the few deletes where it matters.
import { tRaw } from '../../i18n.js';
import { confirmDelete } from '../generic/confirm-prompt.js';
import { toast, showError } from '../generic/messages.js';
import { deletedWithUndo } from './trash.js';
import { viewState } from '../core/view-state.js';

// A delete started with the Delete key on a focused tile (js/generic/actions.js) says so in its undo message:
// it runs without a question, and an accidental key press should not go unexplained. A mouse or touch
// outside a dialog starts a new interaction; a question on the way (which account) keeps the mark.
const deletionState = viewState(() => ({ byKey: false }));
if (typeof document !== 'undefined') {
  document.addEventListener('bim:delete-key', () => {
    deletionState.byKey = true;
  });
  document.addEventListener(
    'pointerdown',
    ev => {
      if (!(ev.target instanceof Element && ev.target.closest('.ovl'))) deletionState.byKey = false;
    },
    true,
  );
}

/** @typedef {{ success?: boolean, error?: string, trash?: number[] }} DeleteResponse */
/** @param {unknown} d @returns {DeleteResponse} */
const asResponse = d => /** @type {DeleteResponse} */ (d ?? {});

/**
 * Restorable: delete without a question, then a success toast with "undo". Without `undo` the trash
 * ids of the response restore the entry; entries outside the trash (wanted item, alert) bring their own.
 * @template T
 * @param {{ request: () => Promise<T | null>, message: string, undo?: () => Promise<boolean>,
 *   after?: () => unknown, focus?: string }} o
 * @returns {Promise<T | null>} the response, null if the server refused (already reported) or the
 *   request was cancelled in one of its own dialogs (it returns null then: nothing to report)
 */
export async function deleteRestorable(o) {
  const message = deletionState.byKey ? tRaw('trash.by_key', { message: o.message }) : o.message;
  deletionState.byKey = false;
  const res = await o.request();
  if (res === null) return null;
  const d = asResponse(res);
  if (!d.success) {
    showError(d);
    return null;
  }
  const undo = o.undo;
  if (!undo) deletedWithUndo(message, d, o.after, o.focus);
  else
    toast(message, 'success', {
      text: tRaw('trash.undo'),
      stays: true,
      fn: async () => {
        if (!(await undo())) return;
        toast(tRaw('trash.restored'), 'success');
        await o.after?.();
      },
    });
  return res;
}

/**
 * Irreversible: ask first, then delete. The caller redraws; a refusal is reported here.
 * @template T
 * @param {{ title: string, text: string, icon: string, request: () => Promise<T> }} o
 * @returns {Promise<T | null>} the response, null if cancelled or refused
 */
export async function deleteFinal(o) {
  if (!(await confirmDelete(o.title, o.text, o.icon))) return null;
  const res = await o.request();
  const d = asResponse(res);
  if (!d.success) {
    showError(d);
    return null;
  }
  return res;
}
