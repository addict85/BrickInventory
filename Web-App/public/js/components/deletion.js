// What can be restored goes at once with "undo"; only what is gone for good asks. A question before
// every delete trains a blind "yes".
import { tText } from '../../i18n.js';
import { confirmDelete } from '../generic/confirm-prompt.js';
import { toast, showError } from '../generic/messages.js';
import { deletedWithUndo } from './trash.js';
import { viewState } from '../core/view-state.js';

// A delete by the Delete key says so in its undo message: it ran without a question.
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
 * Without `undo` the trash ids of the response restore the entry.
 * @template T
 * @param {{ request: () => Promise<T | null>, message: string, undo?: () => Promise<boolean>,
 *   after?: () => unknown, focus?: string }} o
 * @returns {Promise<T | null>} null if the server refused (already reported) or a dialog was cancelled
 */
export async function deleteRestorable(o) {
  const message = deletionState.byKey ? tText('trash.by_key', { message: o.message }) : o.message;
  deletionState.byKey = false;
  const res = await o.request();
  if (res === null) return null;
  const d = asResponse(res);
  if (!d.success) {
    showError(d);
    return null;
  }
  if (!o.undo) deletedWithUndo(message, d, o.after, o.focus);
  else offerUndo(message, { undo: o.undo, after: o.after });
  return res;
}

/**
 * The message of a step that can be taken back, with „Rückgängig“ (also on Ctrl+Z), for a step whose undo is
 * not the trash.
 * @param {string} message
 * @param {{ undo: () => Promise<boolean>, after?: () => unknown, tone?: 'success' | 'info', done?: string }} o
 *   `undo` reports a refusal itself and answers false; `done` is the message after it worked
 */
export function offerUndo(message, o) {
  toast(message, o.tone ?? 'success', {
    text: tText('trash.undo'),
    undo: true,
    stays: true,
    fn: async () => {
      if (!(await o.undo())) return;
      toast(o.done ?? tText('trash.restored'), 'success');
      await o.after?.();
    },
  });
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

// The undo of the newest message on Ctrl+Z (Cmd+Z): the message sits at the end of the page, and a keyboard
// user would otherwise tab through every card to reach it. A text field keeps its own undo.
if (typeof document !== 'undefined')
  document.addEventListener('keydown', ev => {
    if (ev.key.toLowerCase() !== 'z' || !(ev.ctrlKey || ev.metaKey) || ev.shiftKey || ev.altKey) return;
    const t = ev.target;
    if (t instanceof HTMLElement && (t.isContentEditable || t.closest('input, textarea, select'))) return;
    const undo = [...document.querySelectorAll('#toasts .toast-action[data-undo]')].at(-1);
    if (!(undo instanceof HTMLElement)) return;
    ev.preventDefault();
    undo.click();
  });
