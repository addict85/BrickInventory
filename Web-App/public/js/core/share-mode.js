// The guest page of a share (views/share.html) carries <html data-guest>: the owner's modules then draw
// read-only, and every call goes through the guest's routes. The page is a guest's from the first
// byte, so nothing a script does can turn the owner's page into one or back.
import { viewState } from './view-state.js';

/** @typedef {{ owner_name: string, views: string[], show_purchase_prices: boolean, expires_at: string, currency?: string }} GuestShare */
/** @typedef {(method: string, path: string) => { path: string, adapt?: (body: any) => any, local?: any } | null} GuestRoute */

const shareState = viewState(() => ({
  /** @type {GuestShare | null} */
  share: null,
  /** Until the viewer loads (js/guest-app.js), only the guest API itself is reachable. @type {GuestRoute} */
  route: (_method, path) => (path.startsWith('/v2/share/') ? { path } : null),
}));

export const isGuest = () => typeof document !== 'undefined' && document.documentElement.hasAttribute('data-guest');

/** @param {GuestShare} share */
export function setGuestShare(share) {
  shareState.share = share;
}

/** The owner's tab of each shared view: what the bar and the router know as the page. */
const TAB_VIEW = /** @type {Record<string, string>} */ ({
  gallery: 'sets',
  parts: 'parts',
  minifigs: 'minifigs',
  wanted: 'wanted',
  finance: 'finances',
});

/** Whether the share shows a view, by the share's name (`sets`) or the owner's tab (`gallery`).
 * @param {string} view */
export const guestShows = view => !!shareState.share?.views.includes(TAB_VIEW[view] ?? view);

/** Whether this page is a guest's whose share leaves the view out. @param {string} view */
export const guestHides = view => isGuest() && !guestShows(view);

/** The first shared view as the owner's tab: where a guest lands instead of a page he may not see. */
export const guestHome = () => Object.keys(TAB_VIEW).find(tab => guestShows(tab)) ?? 'gallery';

/** Purchase prices, their dates and the gain against them only where the owner shows them. */
export const guestSeesPrices = () => !isGuest() || !!shareState.share?.show_purchase_prices;

/** @param {GuestRoute} route */
export function setGuestRoutes(route) {
  shareState.route = route;
}

/** Where a call of the owner's code goes for a guest; null: nowhere, it is answered on the page.
 * @param {string} method @param {string} path */
export const guestRoute = (method, path) => shareState.route(method, path);
