// A catalog set's detail dialog: what it is, whether it is owned, and adding it to the collection
// (also straight from the card's plus). catalog.js hears 'catalogSetOwned' and updates the card.
import { emit } from '../../core/events.js';
import { detailRow } from '../../components/components.js';
import { registerActions } from '../../core/registry.js';
import { locale, tText } from '../../../i18n.js';
import { errorMessage, api } from '../../generic/api.js';
import { fullUrl, setDialogImage, PLACEHOLDER_SET } from '../../generic/images.js';
import { byId, setHtml } from '../../generic/dom.js';
import { amountFromField, quantityFromField } from '../../generic/form.js';
import { toast, showError } from '../../generic/messages.js';
import { setLastImportAt } from '../../core/state-store.js';
import { hideProgress, showProgress } from '../../components/progress.js';
import { handleSseEvent } from '../../generic/progress-steps.js';
import { streamDone, streamRequest } from '../../generic/import-stream.js';
import { emptyLocationField, selectedOwner, selectedStorage } from '../../components/account-locations.js';
import { viewState } from '../../core/view-state.js';
import { mountView } from '../../generic/templates.js';
import catalogDetailTemplate from '../../../../views/catalog/catalog-detail.html';

mountView(catalogDetailTemplate);

const catalogDetailState = viewState(() => ({
  /** The set in the detail dialog. @type {import('../../../../frontend-types/contract').CatalogSetDetail | null} */
  curSet: null,
}));
// ── Detail-Modal ──────────────────────────────────────────────────────────────
/** @param {NonNullable<import('../../../../frontend-types/api').ApiSuccess<'GET', '/v2/catalog/sets/{set_number}'>['set']>} s */
function showBricklinkLink(s) {
  const bl = s.bricklink;
  const blBtn = byId('cat-m-bricklink');
  blBtn.href = bl?.url || `https://www.bricklink.com/v2/search.page?q=${encodeURIComponent(s.set_number)}`;
  const search = bl?.exact === false;
  blBtn.textContent = search ? tText('catalog.search_bricklink') : tText('catalog.buy_bricklink');
  if (search) blBtn.title = tText('catalog.search_bricklink_hint');
  else blBtn.title = bl && bl.type !== 'SET' ? `BrickLink: ${bl.type} ${bl.number}` : '';
}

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
  byId('cat-m-tit').textContent = s.name || s.set_number;
  byId('cat-m-sub').textContent = s.set_number;
  emptyLocationField('cat-m-storage');
  // The full resolution in the detail directly from the CDN, not via the proxy: for a one-off large image
  // that is faster and relieves the server; the proxy only pays off for the many small previews.
  const detailSrc = s.image_local || s.image_url;
  setDialogImage(byId('cat-m-img'), detailSrc ? fullUrl(detailSrc) : PLACEHOLDER_SET, PLACEHOLDER_SET);
  /** @type {[string, string | number][]} */
  const rows = [
    [tText('detail.year'), s.year || '—'],
    [tText('detail.theme'), s.theme_name || '—'],
    [tText('detail.pieces'), s.num_parts ? s.num_parts.toLocaleString(locale()) : '—'],
    [tText('detail.minifigs'), s.minifigs || '—'],
  ];
  if (s.owned) rows.push([tText('catalog.owned'), '×' + s.owned_quantity]);
  setHtml(
    byId('cat-m-det'),
    rows.map(([k, v]) => detailRow(k, String(v))),
  );
  // The link comes from the server (bricklinkLink.ts); when ambiguous it points to the search, never hidden.
  showBricklinkLink(s);
  // Button state: already owned → label "add again"
  byId('cat-m-add').textContent = s.owned ? tText('catalog.add_again') : tText('catalog.add_to_gallery');
  byId('cat-m-qty').value = '1';
  byId('cat-m-price').value = '';
  // The set number is attached to the modal: the wishlist button lives in another module, and the modal knows
  // what it shows anyway. An export of _catCurSet would be a second path to the same state.
  byId('cat-modal').dataset.setNumber = s.set_number;
  byId('cat-modal').classList.add('open');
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
  if (!byId('cat-modal').classList.contains('open')) return;
  requestAnimationFrame(() => {
    const qty = /** @type {HTMLInputElement} */ (byId('cat-m-qty'));
    qty.focus();
    qty.select();
  });
}

function closeCatModal() {
  byId('cat-modal').classList.remove('open');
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
  const condition = byId('cat-m-cond').value || 'N';
  // The account, like every other capture path: without it a set from the catalog silently lands in
  // the own account.
  const owner_user_id = selectedOwner('cat-m-owner');
  // Read before closing: closeCatModal() clears the dialog.
  const storage = selectedStorage('cat-m-storage');
  closeCatModal();
  showProgress(tText('gallery.adding_set', { num }), false);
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
              tText(ev.action === 'added' ? 'gallery.set_added' : 'gallery.set_updated', {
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

byId('cat-modal').addEventListener('click', e => {
  if (e.target === e.currentTarget) closeCatModal();
});
byId('cat-m-add').onclick = addCatalogSetToGallery;

registerActions({ closeCatModal, openCatModal, quickAddCatalogSet });
