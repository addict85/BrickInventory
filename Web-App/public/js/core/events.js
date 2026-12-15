// Events between modules. A lower module reports what happened; whoever must react listens. That
// way the core (API wrapper, progress, trash) needs no import of the views that reload. Delivery
// is synchronous, in subscription order.

/**
 * Name → payload. A new event is entered here; a typo in the name or a wrong payload is then
 * caught by type checking.
 * @typedef {object} Events
 * @property {string} sessionEnded        Path of the call that ended with 401
 * @property {undefined} passwordChangeRequired
 * @property {undefined} secondFactorRequired  Admin without a second factor: only its setup is allowed
 * @property {undefined} setsChanged      Sets differ from what is shown (import finished or aborted)
 * @property {undefined} stockChanged   Sets, parts and figures differ from what is shown (restore)
 * @property {{ restore?: boolean } | undefined} collectionLoad  Reload the collection (restore: at the same spot)
 * @property {undefined} metricsLoad    only the metrics above the collection
 * @property {undefined} collectionDraw   redraw without a fetch (view switched)
 * @property {undefined} financesLoad      Reload finances (purchase or inventory changed)
 * @property {undefined} loadParts         Reload the parts list (set deleted, parts refetched)
 * @property {object | null | undefined} setAggregate  A set's state from the server (collection tile)
 * @property {{ language: string, save: boolean, realSwitch: boolean }} languageChanged
 * @property {undefined} appStart        The page loaded, before the login check (session.js)
 * @property {undefined} appShown        Logged in: the app replaces the login mask
 * @property {undefined} appRouted       Logged in and the address applied: the page has its view
 * @property {undefined} guestShown      A share's guest sees the owner's views (js/guest-app.js), never appShown
 * @property {Response} shareEnded       A guest call ended with 401 or 410: the share or the guest session is over
 * @property {undefined} loggedOut       The login mask is back; views drop what they showed
 * @property {undefined} figsChanged      Figures (from sets and captured by hand) differ from what is shown
 * @property {undefined} manualPartsChanged  Parts captured by hand differ from what is shown
 * @property {undefined} vouchersChanged  Vouchers differ from what is shown
 * @property {undefined} usersChanged     The account list of the administration differs
 * @property {undefined} householdChanged The household (members, currency) differs
 * @property {Record<string, string>} settingsApplied  The settings from the server are in the account's fields
 * @property {{ setNumber: string, qty: number }} catalogSetOwned  A catalog set was added to the collection
 * @property {undefined} wantedChanged    Wanted entries differ from what is shown
 * @property {string} templateMounted  A part filled the placeholder with this id from its template (generic/templates.js)
 * @property {undefined} itemDialogTakenOver  Another dialog replaced the detail of a captured item
 */

/** @type {Map<string, Set<(data: unknown) => void>>} */
const _listeners = new Map();

/**
 * @template {keyof Events} K
 * @param {K} name
 * @param {(data: Events[K]) => void} fn
 * @returns {() => void} unsubscribes again
 */
export function subscribe(name, fn) {
  let set = _listeners.get(name);
  if (!set) {
    set = new Set();
    _listeners.set(name, set);
  }
  const listener = /** @type {(data: unknown) => void} */ (fn);
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

/**
 * An error in one listener does not hold up the rest; it goes to the catch-all for unhandled
 * errors (error-capture.js).
 * @template {keyof Events} K
 * @param {K} name
 * @param {Events[K]} [data]
 */
export function emit(name, data) {
  for (const fn of [...(_listeners.get(name) ?? [])]) {
    try {
      fn(data);
    } catch (e) {
      setTimeout(() => {
        throw e;
      });
    }
  }
}
