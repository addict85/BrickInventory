// Add a set: the dialog, confirmation on an unknown number, and the stream that creates it. The
// collection reloads afterwards via the 'collectionLoad' event.
import { emit, subscribe } from '../../core/events.js';
import { closeCapture, registerCapture } from '../../components/components.js';
import { registerActions, resolveAction } from '../../core/registry.js';
import { tText } from '../../../i18n.js';
import { errorMessage, api } from '../../generic/api.js';
import { byId, activeTab } from '../../generic/dom.js';
import { setNumberFieldValid, amountFromField, quantityFromField, purchaseDateValid } from '../../generic/form.js';
import { toast } from '../../generic/messages.js';
import { hideProgress, showProgress } from '../../components/progress.js';
import { handleSseEvent } from '../../generic/progress-steps.js';
import { streamDone, streamRequest } from '../../generic/import-stream.js';
import { loggedInAccount } from '../../core/state.js';
import { setLastImportAt } from '../../core/state-store.js';
import { jumpTo } from '../../core/targets.js';
import { emptyLocationField, selectedOwner, selectedStorage } from '../../components/account-locations.js';
import { attachSetSuggest } from '../../components/set-suggest.js';
import { PLACEHOLDER_SET, fullUrl, setDialogImage } from '../../generic/images.js';
import { mountView } from '../../generic/templates.js';
import addSetTemplate from '../../../../views/gallery/add-set.html';

registerCapture('set', () => mountView(addSetTemplate));
// The dialog joins the page with its first opening; its controls are bound then.
subscribe('templateMounted', id => {
  if (id === 'add-set-modal') bindDialog();
});
function bindDialog() {
  byId('btn-add').onclick = addSet;
  byId('add-num').addEventListener('input', resetUnknown);
  attachSetSuggest(
    byId('add-num'),
    byId('add-num-list'),
    (_nr, item) => {
      resetUnknown();
      showPreview(item);
    },
    showPreview,
  );
  // The placeholder behind the image only stands in while it loads; a transparent image must not show it.
  byId('add-preview-img').addEventListener('load', ev => {
    if (ev.target instanceof HTMLElement) ev.target.classList.add('is-loaded');
  });
  // Enter from any field submits natively: btn-add is the form's submit button.
  byId('add-num').form?.addEventListener('reset', resetUnknown);
}
/**
 * A number the catalog doesn't know is only created after confirmation: otherwise a typo would create a
 * set with no name and no image. The confirmation sits in the dialog; a second click creates it.
 */
function resetUnknown() {
  byId('add-preview').hidden = true;
  const box = byId('add-unknown');
  if (box) box.hidden = true;
  delete byId('add-num').dataset.confirmed;
  delete byId('add-num').dataset.present;
  byId('btn-add-text').textContent = tText('gallery.add.submit');
}

/**
 * The chosen set's image, so the right box is entered: only for a picked or fully typed number, never per
 * keystroke. Through fullUrl() a CDN address goes via the proxy, whose copy the add then reuses.
 * @param {import('../../components/set-suggest.js').SuggestItem} item
 */
function showPreview(item) {
  const img = byId('add-preview-img');
  img.classList.remove('is-loaded');
  img.alt = item.name || item.set_number;
  setDialogImage(img, fullUrl(item.image_local || item.image_url) || PLACEHOLDER_SET, PLACEHOLDER_SET);
  byId('add-preview').hidden = false;
}

/**
 * @param {string} num
 */
async function checkUnknown(num) {
  const nr = /-\d+$/.test(num) ? num : num + '-1';
  if (byId('add-num').dataset.confirmed === nr) return false;
  // The own collection first: an existing set is never "unknown", and the server never creates it twice
  // anyway, it opens it instead.
  const own = await api('GET', `/v2/sets/${encodeURIComponent(nr)}`);
  if (own?.success && own.set) {
    byId('add-num').dataset.confirmed = nr;
    byId('add-num').dataset.present = nr;
    // The main button now says "Open set"; a second one with the same name in the hint was one too many.
    showHint(tText('gallery.add.already_da', { num: nr, name: own.set.name || nr, n: own.set.quantity || 1 }));
    byId('btn-add-text').textContent = tText('gallery.add.to_set');
    return true;
  }
  const d = await api('GET', `/v2/catalog/sets/${encodeURIComponent(nr)}`);
  if (d?.success) return false;
  const reason = UNCHECKED[String(d?.code ?? '')] ?? (d?.status === 404 ? 'gallery.add.unknown' : null);
  if (!reason) return false;
  byId('add-num').dataset.confirmed = nr;
  showHint(tText(reason, { num: nr }));
  // Only an admin can enter the key; to everyone else that page answers "Kein Zugriff".
  byId('add-unknown-key').hidden = !(d?.code === 'rebrickable_key_missing' && loggedInAccount?.isAdmin);
  byId('btn-add-text').textContent = tText('gallery.add.anyway');
  return true;
}

/** Why the server could not check a number → the hint; each names what helps (key, waiting, connection). */
/** @type {Record<string, string>} */
const UNCHECKED = {
  set_not_in_catalog: 'gallery.add.unknown',
  rebrickable_key_missing: 'gallery.add.key_missing',
  rebrickable_throttled: 'gallery.add.throttled',
  rebrickable_unreachable: 'gallery.add.unreachable',
};

/** @param {string} text */
function showHint(text) {
  byId('add-unknown-text').textContent = text;
  byId('add-unknown-key').hidden = true;
  byId('add-unknown').hidden = false;
}

/** The key is entered in the server administration; the capture dialog would cover it. */
function enterRbKeyFromAdd() {
  closeCapture();
  resolveAction('openRbHint')?.();
}

/**
 * From the add-set dialog straight to the existing set.
 * @param {string} nr
 */
function captureForSet(nr) {
  byId('add-num').value = '';
  resetUnknown();
  closeCapture();
  jumpTo('setDetail', nr);
}

/** Background jobs still run, so tabs refresh periodically; a job fills name and image after a minute if needed.
 * @param {import('../../generic/progress-steps.js').SseEvent} ev the final event of the stream */
function afterSetAdded(ev) {
  hideProgress();
  emit('collectionLoad');
  byId('add-num').value = '';
  if (byId('add-price')) byId('add-price').value = '';
  if (byId('add-date')) byId('add-date').value = '';
  emptyLocationField('add-storage');
  if (ev.catalog_pending) toast(tText('gallery.added_no_catalog', { num: ev.set_number }), 'info');
  else
    toast(
      tText(ev.action === 'added' ? 'gallery.set_added' : 'gallery.set_updated', {
        num: ev.set_number,
      }),
      'success',
    );
  // Background jobs are still running: refresh every tab periodically
  setLastImportAt(Date.now());
  // If the stream couldn't fill in name and image, a job catches up after a minute.
  for (const delay of [3000, 8000, 15000, 25000, ...(ev.supplement === 'pending' ? [70000, 120000] : [])])
    setTimeout(() => {
      const tab = activeTab();
      emit(tab === 'parts' || tab === 'minifigs' ? 'stockChanged' : 'collectionLoad');
    }, delay);
}

async function addSet() {
  const num = byId('add-num').value.trim();
  const price = amountFromField('add-price');
  const purchase_price = price.value;
  const condition = byId('add-condition')?.value || 'N';
  const currency = price.value != null ? byId('add-currency')?.value || null : null;
  const date = byId('add-date')?.value || null;
  // Only send a target account when the selector is even visible. Without a household the web app sends
  // nothing at all, and the server stays with the own account — the same response as before household views.
  const owner_user_id = selectedOwner('add-owner');
  // Check every field, don't stop at the first error: each shows its own message, focus stays on the first (set number).
  const dateOk = purchaseDateValid('add-date');
  const qtyField = quantityFromField('add-qty');
  const numberOk = setNumberFieldValid('add-num', num);
  if (!numberOk || !qtyField.ok || !price.ok || !dateOk) return;
  const qty = qtyField.value;
  // If the set is already there, the main button says "Open set" and does exactly that, with no write attempt.
  const existing = byId('add-num').dataset.present;
  if (existing && existing === (/-\d+$/.test(num) ? num : num + '-1')) {
    captureForSet(existing);
    return;
  }
  if (await checkUnknown(num)) return;
  resetUnknown();
  showProgress(tText('gallery.adding_set', { num }), false);
  try {
    await streamRequest(
      '/v2/sets/add-stream',
      {
        set_number: num,
        quantity: qty,
        purchase_price,
        condition,
        owner_user_id,
        storage: selectedStorage('add-storage'),
        currency,
        date,
      },
      ev => {
        handleSseEvent(ev, num);
        if (ev.step === 'done' && ev.action === 'exists') {
          // Already in view, the server wrote nothing: the detail view instead of a message, as in the app.
          streamDone();
          hideProgress();
          byId('add-num').value = '';
          closeCapture();
          jumpTo('setDetail', ev.set_number ?? '');
          return;
        }
        if (ev.step === 'done') {
          streamDone();
          closeCapture();
          setTimeout(() => afterSetAdded(ev), 800);
        } else if (ev.step === 'error') {
          streamDone();
          setTimeout(() => {
            hideProgress();
            toast(ev.error, 'error');
          }, 1500);
        }
      },
    );
  } catch (e) {
    if (!(e instanceof Error && e.name === 'AbortError')) {
      hideProgress();
      toast(errorMessage(e), 'error');
    }
  }
}

registerActions({ captureForSet, enterRbKeyFromAdd });
