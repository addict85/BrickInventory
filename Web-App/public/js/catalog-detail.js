// A catalog set's detail dialog: what it is, whether it is owned, and adding it to the collection
// (also straight from the card's plus). catalog.js hears 'catalogSetOwned' and updates the card.
import { emit } from './events.js';
import { detailRow } from './components.js';
import { registerActions } from './registry.js';
import { locale, tRaw } from '../i18n.js';
import { errorMessage, api } from './api.js';
import { fullUrl, setDialogImage, PLACEHOLDER_SET } from './images.js';
import { G, setHtml } from './dom.js';
import { amountFromField, quantityFromField } from './form.js';
import { toast, showError } from './messages.js';
import { setLastImportAt } from './state.js';
import { esc } from './escaping.js';
import { hideProgress, showProgress } from './progress.js';
import { handleSseEvent } from './progress-steps.js';
import { streamDone, streamRequest } from './import-stream.js';
import { emptyLocationField, selectedOwner, selectedStorage } from './account-locations.js';
import { viewState } from './view-state.js';

const catalogDetailState = viewState(() => ({
  /** The set in the detail dialog. @type {import('../../frontend-types/contract').CatalogSetDetail | null} */
  curSet: null,
}));
// ── Detail-Modal ──────────────────────────────────────────────────────────────
/** @param {string} setNumber */
async function openCatModal(setNumber) {
  const d = await api('GET', `/v2/catalog/sets/${encodeURIComponent(setNumber)}`);
  if (!d.success) {
    showError(d);
    return;
  }
  const s = d.set;
  if (!s) return;
  catalogDetailState.curSet = s;
  G('cat-m-tit').textContent = s.name || s.set_number;
  G('cat-m-sub').textContent = s.set_number;
  emptyLocationField('cat-m-storage');
  // The full resolution in the detail directly from the CDN, not via the proxy: for a one-off large image
  // that is faster and relieves the server; the proxy only pays off for the many small previews.
  const detailSrc = s.image_local || s.image_url;
  setDialogImage(G('cat-m-img'), detailSrc ? fullUrl(detailSrc) : PLACEHOLDER_SET, PLACEHOLDER_SET);
  /** @type {[string, string | number][]} */
  const rows = [
    [tRaw('detail.year'), s.year || '—'],
    [tRaw('detail.theme'), s.theme_name || '—'],
    [tRaw('detail.pieces'), s.num_parts ? s.num_parts.toLocaleString(locale()) : '—'],
    [tRaw('detail.minifigs'), s.minifigs || '—'],
  ];
  if (s.owned) rows.push([tRaw('catalog.owned'), '×' + s.owned_quantity]);
  setHtml(
    G('cat-m-det'),
    rows.map(([k, v]) => detailRow(k, esc(String(v)))),
  );
  // The purchase link comes ready-made from the server (bricklinkLink.ts): built from the Rebrickable number, it was
  // wrong for gear, books and collectible figures. If the item is not unambiguous, it points to the search — never
  // hide it.
  const bl = s.bricklink;
  const blBtn = G('cat-m-bricklink');
  blBtn.style.display = '';
  blBtn.href = bl?.url || `https://www.bricklink.com/v2/search.page?q=${encodeURIComponent(s.set_number)}`;
  blBtn.textContent = bl && bl.exact === false ? tRaw('catalog.search_bricklink') : tRaw('catalog.buy_bricklink');
  blBtn.title =
    bl && bl.exact === false
      ? tRaw('catalog.search_bricklink_hint')
      : bl && bl.type !== 'SET'
        ? `BrickLink: ${bl.type} ${bl.number}`
        : '';
  // Button state: already owned → label "add again"
  G('cat-m-add').textContent = s.owned ? tRaw('catalog.add_again') : tRaw('catalog.add_to_gallery');
  G('cat-m-qty').value = '1';
  G('cat-m-price').value = '';
  // The set number is attached to the modal: the wishlist button lives in another module, and the modal knows
  // what it shows anyway. An export of _catCurSet would be a second path to the same state.
  G('cat-modal').dataset.setNumber = s.set_number;
  G('cat-modal').classList.add('open');
}

/**
 * The plus on a card: the same detail with its add form, the cursor already in the quantity. After the
 * dialog took the focus, so closing it still returns to the card.
 * @param {string} setNumber
 * @param {Event | undefined} ev
 */
async function quickAddCatalogSet(setNumber, ev) {
  ev?.stopPropagation();
  await openCatModal(setNumber);
  if (!G('cat-modal').classList.contains('open')) return;
  requestAnimationFrame(() => {
    const qty = /** @type {HTMLInputElement} */ (G('cat-m-qty'));
    qty.focus();
    qty.select();
  });
}

function closeCatModal() {
  G('cat-modal').classList.remove('open');
  catalogDetailState.curSet = null;
}

// ── Add to gallery — uses the existing add-stream SSE flow ───────────────────
async function addCatalogSetToGallery() {
  if (!catalogDetailState.curSet) return;
  const num = catalogDetailState.curSet.set_number;
  const price = amountFromField('cat-m-price');
  const quantity = quantityFromField('cat-m-qty');
  if (!price.ok || !quantity.ok) return;
  const qty = quantity.value;
  const purchase_price = price.value;
  const condition = G('cat-m-cond').value || 'N';
  // Send the account along (the owner's find): the catalog dialog was the FOURTH capture path — gallery form,
  // manual part and manual minifigure have long asked for the account, here it was missing. Consequence: a set
  // added from the catalog always ended up in the own account without anyone noticing. Exactly the pattern
  // that runs through this project.
  const owner_user_id = selectedOwner('cat-m-owner');
  // Read BEFORE closing: closeCatModal() clears the dialog, afterwards the field is empty. The owner's
  // finding from 24.09. ("from the catalog into the gallery — storage location cannot be set") would otherwise only be half
  // fixed.
  const storage = selectedStorage('cat-m-storage');
  closeCatModal();
  showProgress(tRaw('gallery.adding_set', { num }), false);
  try {
    await streamRequest(
      '/v2/sets/add-stream',
      { set_number: num, quantity: qty, purchase_price, condition, owner_user_id, storage },
      ev => {
        handleSseEvent(ev, num);
        if (ev.step === 'done') {
          streamDone();
          setTimeout(() => {
            hideProgress();
            toast(
              tRaw(ev.action === 'added' ? 'gallery.set_added' : 'gallery.set_updated', {
                num: ev.set_number,
              }),
              'success',
            );
            setLastImportAt(Date.now());
            emit('catalogSetOwned', { setNumber: num, qty }); // owned badge in place (no reload: the scroll position stays)
            emit('collectionLoad');
          }, 800);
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
    if (/** @type {Error} */ (e).name !== 'AbortError') {
      hideProgress();
      toast(errorMessage(e), 'error');
    }
  }
}

G('cat-modal').addEventListener('click', e => {
  if (e.target === e.currentTarget) closeCatModal();
});
G('cat-m-add').onclick = addCatalogSetToGallery;

registerActions({ closeCatModal, openCatModal, quickAddCatalogSet });
