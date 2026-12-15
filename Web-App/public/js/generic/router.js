import { G, clearHits } from './dom.js';
import { toast, discardToasts } from './messages.js';
import { LANG, tRaw } from '../../i18n.js';
import { onDialogChange, isOpen, topDialog } from './dialogs.js';
import { jumpTo } from '../core/targets.js';
import { viewReady } from '../core/on-demand.js';
import { loggedInAccount } from '../core/state.js';
import { guestHome, guestShows, isGuest } from '../core/share-mode.js';
import { viewState } from '../core/view-state.js';
import { subscribe } from '../core/events.js';

// Every view as #/path, filters as a query behind it: a hash router needs no server routes, and
// login links (?token=, ?set=) stay untouched. Open dialogs are history entries, so that "back"
// closes them.

/** View (data-tab or view) → path in the address. */
/** @type {Record<string, string>} */
const PATHS = {
  gallery: 'sammlung',
  // biome-ignore lint/plugin/german-names: page addresses users have bookmarked
  parts: 'teile',
  minifigs: 'minifiguren',
  partslist: 'bauliste',
  finance: 'finanzen',
  // biome-ignore lint/plugin/german-names: page addresses users have bookmarked
  wanted: 'merkliste',
  catalog: 'katalog',
  more: 'mehr',
  monitor: 'hintergrund',
  settings: 'verwaltung',
  profile: 'konto',
  vouchers: 'gutscheine',
  alerts: 'alarme',
  locations: 'lagerorte',
  // biome-ignore lint/plugin/german-names: page addresses users have bookmarked
  household: 'haushalt',
  shares: 'freigaben',
  data: 'daten',
  trash: 'papierkorb',
  comparison: 'vergleich',
  app: 'android-app',
};
/** The same views in the English interface; both sets of paths open everywhere, so a shared link
 * works whatever language the reader uses. */
/** @type {Record<string, string>} */
const PATHS_EN = {
  gallery: 'collection',
  parts: 'parts',
  minifigs: 'minifigures',
  partslist: 'build-list',
  finance: 'finances',
  wanted: 'wishlist',
  catalog: 'catalogue',
  more: 'more',
  monitor: 'background',
  settings: 'admin',
  profile: 'account',
  vouchers: 'vouchers',
  alerts: 'alerts',
  locations: 'locations',
  household: 'household',
  shares: 'shares',
  data: 'data',
  trash: 'trash',
  comparison: 'compare',
  app: 'android-app',
};
/** Earlier paths keep working: bookmarks, links in old mails and older apps point there. */
const ALIASES = { app: 'app', einstellungen: 'settings' };
/** @type {Record<string, string>} */
const VIEW = {
  ...ALIASES,
  ...Object.fromEntries(Object.entries(PATHS_EN).map(([a, p]) => [p, a])),
  ...Object.fromEntries(Object.entries(PATHS).map(([a, p]) => [p, a])),
};
/** The path the address shows, in the interface's language. @param {string} view */
const pathFor = view => (LANG === 'en' ? PATHS_EN : PATHS)[view];
const VIEWS = new Set([
  'profile',
  'vouchers',
  'alerts',
  'locations',
  'household',
  'shares',
  'data',
  'trash',
  'comparison',
  'app',
]);
const ONLY_ADMIN = new Set(['monitor', 'settings']);

/** Filter fields per view → name of the query parameter. */
/** @type {Record<string, Record<string, string>>} */
const FILTER = {
  gallery: { gs: 'suche', gtheme: 'thema', gsort: 'sortierung' },
  catalog: {
    'cat-search': 'suche',
    'cat-theme': 'thema',
    'cat-year-from': 'von',
    'cat-year-to': 'bis',
    'cat-sort': 'sortierung',
  },
  wanted: { mks: 'suche', mkcond: 'zustand', mksort: 'sortierung' },
  parts: {
    'parts-search': 'suche',
    'parts-spare': 'ersatz',
    'parts-order': 'ordnung',
    // biome-ignore lint/plugin/german-names: page addresses users have bookmarked
    'parts-color': 'farbe',
    'parts-cat': 'kategorie',
  },
  minifigs: { 'fig-search': 'suche' },
};
/** English names of the filter parameters; the German ones stay the internal and the readable ones. */
/** @type {Record<string, string>} */
const PARAMS_EN = {
  suche: 'search',
  thema: 'theme',
  sortierung: 'sort',
  von: 'from',
  bis: 'to',
  zustand: 'condition',
  ersatz: 'spare',
  ordnung: 'order',
  // biome-ignore lint/plugin/german-names: parameter names users have bookmarked
  farbe: 'colour',
  kategorie: 'category',
};
const PARAMS_DE = Object.fromEntries(Object.entries(PARAMS_EN).map(([de, en]) => [en, de]));
/** @param {string} name the German name @returns {string} the name in the address */
const paramFor = name => (LANG === 'en' ? (PARAMS_EN[name] ?? name) : name);
const FILTER_FIELD = new Map(Object.entries(FILTER).flatMap(([a, f]) => Object.keys(f).map(id => [id, a])));
/** Values that state in the fields on load: they do not belong in the address. */
const _default = new Map();
/**
 * @param {string} id
 */
function defaultFor(id) {
  if (!_default.has(id)) {
    const el = G(id);
    _default.set(id, el instanceof HTMLSelectElement ? (el.options[0]?.value ?? '') : '');
  }
  return _default.get(id);
}

const routerState = viewState(() => ({
  view: 'gallery',
  applyOn: 0, // > 0 while the router itself switches (no new entry)
  ownBack: 0, // own history.back() after closing a dialog
  /** @type {(() => void)[]} */
  afterwards: [], // entries that may only be set after this back
  started: false,
  section: '', // open settings section as a path, named by the settings' part
}));

/** Splits `#/path/part?a=b` into view, subpath and filters. */
function readAddress(hash = location.hash) {
  if (!hash || hash === '#/') return { view: 'gallery', sub: '', set: '', filter: {} };
  const m = /^#\/([^?]*)(?:\?(.*))?$/.exec(hash || '');
  if (!m) return null;
  const parts = m[1].split('/').filter(Boolean).map(decodeURIComponent);
  const filter = Object.fromEntries([...new URLSearchParams(m[2] || '')].map(([k, v]) => [PARAMS_DE[k] ?? k, v]));
  if (parts[0] === 'set' && parts[1]) return { view: 'gallery', set: parts[1], filter: {} };
  const view = VIEW[parts[0]];
  if (!view) return null;
  const set = parts[1] === 'set' && parts[2] ? parts[2] : '';
  return { view, sub: set ? '' : parts[1] || '', set, filter };
}

/**
 * @param {string} view
 */
function filterOf(view) {
  const q = new URLSearchParams();
  for (const [id, name] of Object.entries(FILTER[view] || {})) {
    const v = /** @type {HTMLInputElement|null} */ (G(id))?.value?.trim();
    if (v && v !== defaultFor(id)) q.set(paramFor(name), v);
  }
  return q.toString();
}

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
  // An open dialog does not stay above a page change.
  const url = address();
  if (!newValue && location.hash === url) return;
  history.pushState({ brick: 1, view, dlg: [] }, '', url);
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
    const nr = G('set-modal')?.dataset.number;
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
  const close = /** @type {HTMLElement|null} */ (dialog.querySelector('[data-dialog-close]'));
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
        const tab = /** @type {HTMLElement|null} */ (document.querySelector(`.ntab[data-tab="${view}"]`));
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
  toast(tRaw(reason === 'admin' ? 'router.only_admin' : 'router.unknown'), 'info');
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
    const el = /** @type {HTMLInputElement|HTMLSelectElement|null} */ (G(id));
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
 * Establish the state of a history entry (back, forward, start).
 * @param {NonNullable<ReturnType<typeof readAddress>>} target @param {string[]} dlg
 * @returns {boolean} true if the view was rejected (admin page) */
function applyOn(target, dlg) {
  // Close dialogs that are not open in the target, from the top down.
  for (let d = topDialog(), n = 0; d && n < 10; d = topDialog(), n++) {
    if (dlg.includes(d.id)) break;
    close(d);
    if (topDialog() === d) break;
  }
  const rejected = showView(target.view, target.sub ?? '');
  if (rejected) return true;
  setFilter(target.view, target.filter || {});
  if (target.set && !showsSet(target.set)) withRouter(() => jumpTo('setDetail', target.set));
  return false;
}

/** An open detail of another set is replaced: the address names the set the user wants to see.
 * "10497" and "10497-1" are the same set, so a link without the suffix does not reload it.
 * @param {string} sn */
function showsSet(sn) {
  const modal = G('set-modal');
  if (!modal?.classList.contains('open')) return false;
  const open = modal.dataset.number || '';
  return open === sn || open === `${sn}-1`;
}

window.addEventListener('popstate', ev => {
  if (!routerState.started) return;
  if (routerState.ownBack > 0) {
    if (--routerState.ownBack === 0) {
      const f = routerState.afterwards;
      routerState.afterwards = [];
      for (const x of f) x();
    }
    return;
  }
  const target = readAddress();
  if (!target) {
    // A skip link (#content, href="#") is not a target: restore the address. An unknown path
    // on the other hand shows the collection and says so.
    const unknown = isAppPath();
    if (unknown) showView('gallery', '');
    history.replaceState(state(), '', address());
    if (unknown) sayRedirect('unknown');
    return;
  }
  const dlg = /** @type {string[]} */ (ev.state?.dlg || (target.set ? ['set-modal'] : []));
  if (applyOn(target, dlg)) {
    history.replaceState(state({ dlg: [] }), '', address());
    sayRedirect('admin');
    return;
  }
  // Dialogs that cannot be restored drop out of the entry.
  const open = dlg.filter(id => (G(id) && isOpen(G(id))) || (id === 'set-modal' && target.set));
  history.replaceState({ brick: 1, view: routerState.view, dlg: open }, '', localized(location.hash));
});

/** The same address in the interface's language: a German link opened in English reads English
 * afterwards, and the other way round; set, subpath and values stay as they are.
 * @param {string} hash */
function localized(hash) {
  const m = /^#\/([^/?]*)([^?]*)(?:\?(.*))?$/.exec(hash);
  const view = m ? VIEW[decodeURIComponent(m[1] ?? '')] : undefined;
  if (!m || !view || m[1] === 'set') return hash;
  const q = new URLSearchParams();
  for (const [k, v] of new URLSearchParams(m[3] || '')) q.set(paramFor(PARAMS_DE[k] ?? k), v);
  const query = q.toString();
  return `#/${pathFor(view)}${m[2]}${query ? `?${query}` : ''}`;
}

/** The markup's links carry the German paths; in English they show the English ones (hover, copied
 * link). Both open everywhere, so this only changes what the reader sees. @param {ParentNode | null} root */
function localizeLinks(root) {
  if (LANG !== 'en' || !root) return;
  for (const a of root.querySelectorAll('a[href^="#/"]')) {
    const href = a.getAttribute('href') ?? '';
    const english = localized(href);
    if (english !== href) a.setAttribute('href', english);
  }
}

/** After login: read the address and open the matching view. */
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
  history.replaceState({ brick: 1, view: routerState.view, dlg: [] }, '', address());
  if (rejected) {
    sayRedirect('admin');
    return;
  }
  // A set link opens the dialog above the view; "back" closes it.
  if (target.set) jumpTo('setDetail', target.set);
}

// Filter inputs go through the fields; the address follows.
if (typeof document !== 'undefined') {
  for (const kind of ['input', 'change'])
    document.addEventListener(kind, ev => {
      const id = /** @type {HTMLElement} */ (ev.target)?.id;
      if (id && FILTER_FIELD.get(id) === routerState.view) reportFilter();
    });
  onDialogChange(dialogSwitched);
  subscribe('templateMounted', (/** @type {string} */ id) => localizeLinks(G(id)));
}
