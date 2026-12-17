// The guest's viewer of a share: the owner's own views, dialogs and router on views/share.html, loaded by
// share-main.js as a chunk once the share is open. Its reads go to the guest routes (generic/guest-api.js),
// writes never leave the page, and no control that writes is shown (generic/read-only.js).
import { emit, subscribe } from './core/events.js';
import { tRaw } from '../i18n.js';
import { fmtDate } from './generic/format.js';
import { G } from './generic/dom.js';
import { setAccountCurrency } from './core/state-store.js';
import { guestSeesPrices, guestShows, setGuestShare } from './core/share-mode.js';
import { useGuestRoutes } from './generic/guest-api.js';
import { enforceReadOnly } from './generic/read-only.js';
import { initScrollbar } from './generic/scrollbar.js';
import { routeOnStart } from './generic/router.js';
import './generic/actions.js';
import './generic/lightbox.js';
import './generic/pdfviewer.js';
import './generic/dialogs.js';
import './components/purchase-dialogs.js';
import './views/gallery/collection.js';
import './views/gallery/set-detail.js';
import './views/parts/parts.js';
import './views/parts/set-parts.js';
import './views/minifigs/minifigs.js';
import './views/wanted/wanted.js';
import './views/wanted/wanted-detail.js';
import './views/finances/finances.js';
import './views/shell/navigation.js';
import './views/shell/view-filters.js';
import './views/shell/to-top.js';
import './views/shell/mobile.js';

/** Where the share leaves a view or the purchase prices out, its place goes as well. */
function markShared() {
  for (const el of document.querySelectorAll('[data-share-view]'))
    el.toggleAttribute('data-share-off', !guestShows(/** @type {HTMLElement} */ (el).dataset.shareView ?? ''));
  for (const el of document.querySelectorAll('.ntab.ntab-collection'))
    el.toggleAttribute(
      'data-share-alone',
      !guestShows('sets') && guestShows(/** @type {HTMLElement} */ (el).dataset.tab ?? ''),
    );
  for (const el of document.querySelectorAll('[data-share-prices]')) {
    if (guestSeesPrices()) continue;
    // A select keeps hidden options reachable by keyboard: those go, the rest is hidden.
    if (el instanceof HTMLOptionElement) el.remove();
    else el.setAttribute('data-share-off', '');
  }
}

/** Banner and validity in the current language. @param {import('./core/share-mode.js').GuestShare} share */
function labels(share) {
  G('share-banner-text').textContent = tRaw('share.banner', { name: share.owner_name });
  G('share-until').textContent = tRaw('share.until', { date: fmtDate(share.expires_at) });
}

/**
 * Opens the owner's views for the share. The address decides the page as in the app; one the share does
 * not show leads to the first it does.
 * @param {import('./core/share-mode.js').GuestShare} share
 */
export function startGuestApp(share) {
  setGuestShare(share);
  useGuestRoutes();
  if (share.currency) setAccountCurrency(share.currency);
  labels(share);
  subscribe('languageChanged', () => labels(share));
  markShared();
  enforceReadOnly();
  initScrollbar();
  emit('guestShown');
  // No tab starts open: the router's click then opens and loads the address's page like any switch, and a
  // page the share leaves out gives way to the first it shows (router.js).
  for (const el of document.querySelectorAll('.tab.active, .ntab.active')) el.classList.remove('active');
  routeOnStart();
  emit('appRouted');
}
