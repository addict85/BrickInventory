import { byId, clearHits, elementById, queryOne } from './dom.js';
import { toast, discardToasts } from './messages.js';
import { reportTo } from './error-capture.js';
import { tText } from '../../i18n.js';
import { onDialogChange, isOpen, topDialog } from './dialogs.js';
import { jumpTo } from '../core/targets.js';
import { pendingPartOf, viewReady } from '../core/on-demand.js';
import { loggedInAccount } from '../core/state.js';
import { guestHome, guestShows, isGuest } from '../core/share-mode.js';
import { viewState } from '../core/view-state.js';
import { subscribe } from '../core/events.js';
import { defaultFor, filterOf, readAddress } from './route-address.js';
import { PATHS } from './route-paths.js';
import { FILTER, FILTER_FIELD, ONLY_ADMIN, VIEWS, localizeLinks, localized, pathFor } from './route-names.js';

// A hash router needs no server routes and leaves login links (?token=, ?set=) alone; open dialogs are
// history entries, so "back" closes them.

const routerState = viewState(() => ({
  view: 'gallery',
  applyOn: 0, // > 0 while the router itself switches (no new entry)
  ownBack: 0, // own history.back() after closing a dialog
  /** @type {(() => void)[]} */
  afterwards: [], // entries that may only be set after this back
  started: false,
  section: '', // open settings section as a path, named by the settings' part
  /** Filters of the address for a view whose page is still loading: set when it mounts. @type {{ view: string, filter: Record<string, string> } | null} */
  pendingFilter: null,
}));

/** The address of the current view, with filters and subpage. */
function address(view = routerState.view) {
  let path = '#/' + pathFor(view);
  if (view === 'settings' && routerState.section) path += '/' + routerState.section;
  const q = filterOf(view);
  return path + (q ? '?' + q : '');
}

function state(extra = {}) {
  return { brick: 1, view: routerState.view, dlg: openDialogs(), ...extra };
}

function openDialogs() {
  return /** @type {string[]} */ (history.state?.dlg || []).slice();
}

/** A field only an address fills: a click in the menu means the page itself, not the set it was open for. */
/** @type {Record<string, string>} */
const ADDRESS_ONLY = { partslist: 'pl-set' };

/** @param {string} view */
function dropAddressOnly(view) {
  const el = elementById(ADDRESS_ONLY[view] ?? '', HTMLInputElement);
  if (!el?.value) return;
  el.value = '';
  withRouter(() => el.dispatchEvent(new Event('input', { bubbles: true })));
}

/**
 * A view was switched (tab, menu, switch).
 * @param {string} view
 */
export function reportView(view) {
  if (!PATHS[view]) return;
  const newValue = view !== routerState.view;
  if (newValue) {
    discardToasts();
    clearHits();
  }
  routerState.view = view;
  if (!routerState.started || routerState.applyOn) return;
  dropAddressOnly(view);
  // An open dialog does not stay above a page change.
  const url = address();
  if (!newValue && location.hash === url) return;
  history.pushState({ brick: 1, view, dlg: [] }, '', url);
  // A page newly opened starts at its top; after "back" the browser returns to the place itself. A list that
  // remembers its place scrolls there afterwards.
  if (newValue) window.scrollTo({ top: 0, behavior: 'instant' });
}

/**
 * The settings' part names its open section as a path; the router keeps only the path, so it knows no
 * element of that tab. A section the user chose gets its own history entry.
 * @param {string} path
 * @param {boolean} chosen
 */
export function reportSection(path, chosen) {
  routerState.section = path;
  if (
    !chosen ||
    !routerState.started ||
    routerState.applyOn ||
    routerState.view !== 'settings' ||
    location.hash === address()
  )
    return;
  history.pushState(state({ dlg: [] }), '', address());
}

/** Filters have changed: replace the address, no new entry per key press. */
export function reportFilter() {
  if (!routerState.started || routerState.applyOn) return;
  if (openDialogs().length) return;
  history.replaceState({ ...(history.state || {}), brick: 1, view: routerState.view }, '', address());
}

/**
 * @param {string} id
 */
function dialogAddress(id) {
  if (id === 'set-modal') {
    const nr = byId('set-modal')?.dataset.number;
    if (nr) return '#/' + pathFor(routerState.view) + '/set/' + encodeURIComponent(nr);
  }
  return location.hash || address();
}

/**
 * Opening and closing of every dialog (from dialogs.js, i.e. after a microtask). Whether the entry is already
 * right is therefore said by the history itself, not by a flag: after "back" the dialog is already missing there.
 */
/** @param {HTMLElement} dialog @param {boolean} open */
function dialogSwitched(dialog, open) {
  if (!routerState.started || !dialog.id) return;
  if (routerState.ownBack > 0) {
    routerState.afterwards.push(() => dialogSwitched(dialog, open));
    return;
  }
  const batch = openDialogs();
  if (open) {
    if (batch.includes(dialog.id)) return;
    history.pushState(state({ dlg: [...batch, dialog.id] }), '', dialogAddress(dialog.id));
    return;
  }
  // Closed by the user (button, Escape, save): remove the own entry again, otherwise "back" would need
  // an empty step.
  if (batch.at(-1) === dialog.id) {
    routerState.ownBack++;
    history.back();
  } else if (batch.includes(dialog.id))
    history.replaceState(state({ dlg: batch.filter(d => d !== dialog.id) }), '', location.href);
}

/** @param {() => void} fn */
function withRouter(fn) {
  routerState.applyOn++;
  try {
    return fn();
  } finally {
    routerState.applyOn--;
  }
}

/**
 * @param {HTMLElement} dialog
 */
function close(dialog) {
  const close = queryOne('[data-dialog-close]', dialog);
  withRouter(() => {
    if (close) close.click();
    else dialog.classList.remove('open');
  });
}

/**
 * Open a view without creating an entry. An admin page opens the collection for other accounts;
 * true means "rejected", so that the caller sets the address accordingly and says so.
 * @param {string} view
 * @param {string} sub
 */
function showView(view, sub) {
  const rejected = ONLY_ADMIN.has(view) && !loggedInAccount?.isAdmin;
  if (rejected) view = 'gallery';
  // A share's guest reaches only the pages the share shows; any other address opens the first of them.
  if (isGuest() && !guestShows(view)) view = guestHome();
  withRouter(() => {
    // The section switch lives in the settings' part (on-demand.js); it may arrive after the view opens.
    if (view === 'settings' && sub)
      viewReady('settings').then(
        () => jumpTo('settingsPath', sub),
        e => console.warn('[router] settings not loaded:', e),
      );
    if (view !== routerState.view || !document.getElementById('tab-' + view)?.classList.contains('active')) {
      if (VIEWS.has(view)) jumpTo('view', view);
      else {
        const tab = queryOne(`.ntab[data-tab="${view}"]`);
        tab?.click();
      }
    }
  });
  if (view !== routerState.view) discardToasts();
  routerState.view = view;
  return rejected;
}

/**
 * The address showed something other than the view: say why.
 * @param {string} reason
 */
function sayRedirect(reason) {
  // A redirect replaces the previous one: several wrong addresses in a row would otherwise stack hints.
  discardToasts();
  toast(tText(reason === 'admin' ? 'router.only_admin' : 'router.unknown'), 'info');
}
/** `#/…` is a path of the app; `#content` or `#` (skip link) is not. */
const isAppPath = (hash = location.hash) => /^#\/./.test(hash);

/** Filters from the address into the fields; if an option is still missing, it follows later. */
/** @param {string} view @param {Record<string, string>} filter */
function setFilter(view, filter) {
  const fields = FILTER[view];
  if (!fields) return false;
  let changed = false;
  for (const [id, name] of Object.entries(fields)) {
    const el = /** @type {HTMLInputElement|HTMLSelectElement|null} */ (byId(id));
    if (!el) continue;
    const should = filter[name] || defaultFor(id);
    if (el.value === should) continue;
    el.value = should;
    changed = true;
    if (el.value !== should && el instanceof HTMLSelectElement) ifOption(el, should);
    else
      withRouter(() =>
        el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })),
      );
  }
  return changed;
}

/** @param {HTMLSelectElement} sel @param {string} value */
function ifOption(sel, value) {
  const b = new MutationObserver(() => {
    if (![...sel.options].some(o => o.value === value)) return;
    b.disconnect();
    sel.value = value;
    withRouter(() => sel.dispatchEvent(new Event('change', { bubbles: true })));
  });
  b.observe(sel, { childList: true, subtree: true });
  setTimeout(() => b.disconnect(), 15000);
}

/**
 * Close the dialogs the target entry does not hold, from the top down. Every way to another entry
 * (back, forward, a typed or unknown address) goes through here, or a dialog would outlive its page.
 * @param {string[]} keep ids that stay open
 */
function closeDialogsExcept(keep) {
  for (let d = topDialog(), n = 0; d && n < 10; d = topDialog(), n++) {
    if (keep.includes(d.id)) break;
    close(d);
    if (topDialog() === d) break;
  }
}

/**
 * Establish the state of a history entry (back, forward, start).
 * @param {NonNullable<ReturnType<typeof readAddress>>} target @param {string[]} dlg
 * @returns {boolean} true if the view was rejected (admin page) */
function applyOn(target, dlg) {
  closeDialogsExcept(dlg);
  const rejected = showView(target.view, target.sub ?? '');
  if (rejected) return true;
  routerState.pendingFilter = null;
  // A view still loading gets its fields with its page or, if the page joined first, with its code; the
  // address, written before, follows the fields then.
  const tab = byId(`tab-${target.view}`);
  if (pendingPartOf(target.view) || (tab && !tab.childElementCount)) {
    const pending = { view: target.view, filter: target.filter || {} };
    routerState.pendingFilter = pending;
    // Behind a set dialog the page loads once the dialog is painted (app-shell.js); it takes its fields then.
    if (!target.set)
      viewReady(target.view).then(() => {
        if (routerState.pendingFilter !== pending || !byId(`tab-${pending.view}`)?.childElementCount) return;
        routerState.pendingFilter = null;
        withRouter(() => setFilter(pending.view, pending.filter));
        reportFilter();
      }, reportTo('router'));
  } else setFilter(target.view, target.filter || {});
  if (target.set && !showsSet(target.set)) withRouter(() => jumpTo('setDetail', target.set));
  return false;
}

/** An open detail of another set is replaced: the address names the set the user wants to see.
 * "10497" and "10497-1" are the same set, so a link without the suffix does not reload it.
 * @param {string} sn */
function showsSet(sn) {
  const modal = byId('set-modal');
  if (!modal?.classList.contains('open')) return false;
  const open = modal.dataset.number || '';
  return open === sn || open === `${sn}-1`;
}

/** Whether the entry below is the open detail the build list's link was in: "back" then leads there.
 * @param {PopStateEvent} ev @param {NonNullable<ReturnType<typeof readAddress>>} target @returns {boolean} */
function cameFromDetail(ev, target) {
  if (ev.state) return !!ev.state.fromDetail;
  const set = 'set' in target.filter ? target.filter.set : '';
  return target.view === 'partslist' && !!set && showsSet(set);
}

/** From the build list back to the set's open detail. Opened by a bookmark there is none below: then the
 * collection takes this entry's place, so that closing the detail does not lead back to the list.
 * @param {string} setNumber */
export function backToSet(setNumber) {
  if (history.state?.fromDetail) {
    history.back();
    return;
  }
  showView('gallery', '');
  history.replaceState({ brick: 1, view: 'gallery', dlg: [] }, '', address('gallery'));
  jumpTo('setDetail', setNumber);
}

/** A back step the app took itself: what waited for it runs once the last one arrives. */
function ownBackArrived() {
  if (--routerState.ownBack !== 0) return;
  const f = routerState.afterwards;
  routerState.afterwards = [];
  for (const x of f) x();
}

/** A skip link (#content, href="#") is not a target: restore the address. An unknown path on the other
 * hand shows the collection and says so. */
function noTarget() {
  const unknown = isAppPath();
  if (unknown) {
    closeDialogsExcept([]);
    showView('gallery', '');
  }
  history.replaceState(state({ dlg: unknown ? [] : openDialogs() }), '', address());
  if (unknown) sayRedirect('unknown');
}

window.addEventListener('popstate', ev => {
  if (!routerState.started) return;
  if (routerState.ownBack > 0) return ownBackArrived();
  const target = readAddress();
  if (!target) return noTarget();
  const dlg = /** @type {string[]} */ (ev.state?.dlg || (target.set ? ['set-modal'] : []));
  const fromDetail = cameFromDetail(ev, target);
  if (applyOn(target, dlg)) {
    history.replaceState(state({ dlg: [] }), '', address());
    sayRedirect('admin');
    return;
  }
  // Dialogs that cannot be restored drop out of the entry.
  const open = dlg.filter(id => (byId(id) && isOpen(byId(id))) || (id === 'set-modal' && target.set));
  history.replaceState({ brick: 1, view: routerState.view, dlg: open, fromDetail }, '', localized(location.hash));
});

/** After login: read the address and open the matching view. @returns {unknown} the set dialog's opening, if named */
export function routeOnStart() {
  localizeLinks(document);
  const target = readAddress();
  routerState.started = true;
  if (!target) {
    const unknown = isAppPath();
    history.replaceState({ brick: 1, view: routerState.view, dlg: [] }, '', location.pathname + location.search);
    if (unknown) sayRedirect('unknown');
    return;
  }
  const rejected = applyOn(target, []);
  // A reload keeps the entries below, so also the way back to the detail.
  const fromDetail = !!history.state?.fromDetail;
  history.replaceState({ brick: 1, view: routerState.view, dlg: [], fromDetail }, '', address());
  if (rejected) {
    sayRedirect('admin');
    return;
  }
  // A set link opens the dialog above the view; "back" closes it.
  return target.set ? jumpTo('setDetail', target.set) : undefined;
}

// Filter inputs go through the fields; the address follows.
if (typeof document !== 'undefined') {
  for (const kind of ['input', 'change'])
    document.addEventListener(kind, ev => {
      const id = /** @type {HTMLElement} */ (ev.target)?.id;
      if (id && FILTER_FIELD.get(id) === routerState.view) reportFilter();
    });
  onDialogChange(dialogSwitched);
  subscribe('templateMounted', (/** @type {string} */ id) => {
    localizeLinks(byId(id));
    const pending = routerState.pendingFilter;
    if (pending && id === `tab-${pending.view}`) {
      routerState.pendingFilter = null;
      withRouter(() => setFilter(pending.view, pending.filter));
      // The address was written while the fields were missing: a reload would lose its filters otherwise.
      if (routerState.view === pending.view) reportFilter();
    }
  });
}
