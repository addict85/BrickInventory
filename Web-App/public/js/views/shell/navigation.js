// Tabs, user menu and views; each view registers its hooks (view-hooks.js), the router uses targets.js.
import { registerTarget } from '../../core/targets.js';
import { registerActions } from '../../core/registry.js';
import { byId, queryAll, queryOne, rollKind, elementById } from '../../generic/dom.js';
import { lastImportAt, loggedInAccount } from '../../core/state.js';
import { registerView, runView } from '../../core/view-hooks.js';
import { pendingPartOf } from '../../core/on-demand.js';
import { pageTitle } from '../../generic/page-head.js';
import { reportView } from '../../generic/router.js';
import { setScrollLabel } from '../../generic/scrollbar.js';
import { tText } from '../../../i18n.js';
import { subscribe, emit } from '../../core/events.js';
import { esc } from '../../core/escaping.js';
import { fieldError } from '../../generic/form.js';
import { api } from '../../generic/api.js';
import { closeMenu } from '../../generic/menus.js';
import { toggleFilter } from '../../generic/filter-toggle.js';
import { viewState } from '../../core/view-state.js';

/** The nav tab's icon also before the page title, copied from the tab so both stay alike. @param {string | undefined} tab */
function syncTabTitleIcon(tab) {
  const nav = document.querySelector(`.ntab[data-tab="${tab}"]`);
  const slot = document.querySelector(`.ptitle[data-tab-title="${esc(tab)}"] .ptitle-icon`);
  if (!nav || !slot) return;
  // Everything before the .tab-label is the icon (emoji text node or <svg>).
  const label = nav.querySelector('.tab-label');
  // Copies, not outerHTML: re-read as text the icon's style would become a style attribute (CSP).
  const copies = [];
  for (const node of nav.childNodes) {
    if (node === label) break;
    if (node.nodeType === Node.TEXT_NODE ? (node.textContent ?? '').trim() : true) copies.push(node.cloneNode(true));
  }
  slot.replaceChildren(...copies);
}

/** Sets, parts and minifigures share one bar target; parts and minifigures keep their hidden tab, which
 * code and restoration address. */
const COLLECTION = ['gallery', 'parts', 'minifigs'];

/** Pages reached through "More" (besides the VIEWS): while one is open, "More" stays marked in the bar. */
const MORE_TABS = ['more', 'partslist', 'settings', 'monitor'];
/** Views only the user menu offers; "More" is not marked current for them. */
const MENU_VIEWS = new Set(['profile', 'household', 'shares', 'app']);

/** @param {string | null | undefined} tab */
function markGroup(tab) {
  // An own class instead of .active: `.ntab.active` everywhere names the open tab.
  const collection = document.querySelector('.ntab[data-tab="gallery"]');
  collection?.classList.toggle('group-active', !!tab && COLLECTION.includes(tab));
  document
    .querySelector('.ntab[data-tab="more"]')
    ?.classList.toggle('group-active', !!tab && (MORE_TABS.includes(tab) || (VIEWS.has(tab) && !MENU_VIEWS.has(tab))));
  // The three buttons switch the view; the open one is the current page.
  queryAll('.collection-choice [data-arg]').forEach(b => {
    if (b.dataset.arg === tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  // Asking whether a tab is shown lays out the page; in the next frame that layout is due anyway, while
  // here the view about to open would dirty it again and cost a second one.
  requestAnimationFrame(markCurrentTab);
}

/** "Collection" counts as current only where the view's own tab is hidden (phone). */
function markCurrentTab() {
  const open = document.querySelector('.ntab.active');
  const openVisible = !!open?.getClientRects().length;
  document.querySelectorAll('.ntab').forEach(x => {
    if (x.classList.contains('active') || (x.classList.contains('group-active') && !openVisible && x !== open))
      x.setAttribute('aria-current', 'page');
    else x.removeAttribute('aria-current');
  });
}

/** Open a tab — from the collection's switch or the menu. @param {string} name @param {Event} [ev] */
function openTab(name, ev) {
  if (!inPlace(ev)) return;
  const fromMenu = fromList();
  closeMenu();
  queryOne(`.ntab[data-tab="${name}"]`)?.click();
  if (fromMenu) focusOnTitle(byId('tab-' + name));
}

/** The focus would fall to the page start; the new page's heading is where keyboard and reader continue. */
/** @param {HTMLElement | null} surface */
function focusOnTitle(surface) {
  const title = surface ? queryOne('.ptitle', surface) : null;
  if (!title) {
    // A part still loading fills the page later; its heading takes the focus then (templateMounted).
    navigationState.titleFocusFor = surface?.childElementCount === 0 ? surface.id : '';
    byId('btn-umenu')?.focus();
    return;
  }
  if (!title.hasAttribute('tabindex')) title.setAttribute('tabindex', '-1');
  title.focus({ preventScroll: true });
}

/** Chosen in the user menu or on "More": the button just used disappears with its page. */
function fromList() {
  const active = document.activeElement;
  return !!(byId('umenu-pop')?.contains(active) || byId('tab-more')?.contains(active));
}

/** If the import was only just now, load once more after the background job. @param {() => void} load */
const afterImportAgain = load => {
  if (Date.now() - lastImportAt < 30000) setTimeout(load, 5000);
};

/** What a tab loads when it is opened; a list fed by an import that just ran loads once more.
 * @param {string} tab */
function loadTab(tab) {
  // loadGallery() loads the metrics itself; a second call cost double on the budget (apiThrottle.ts).
  // A view whose part has not arrived yet loads it and opens through its 'open' hook.
  if (tab === 'gallery' && !pendingPartOf('gallery')) emit('collectionLoad');
  else runView(tab, 'open');
  if (tab === 'parts' || tab === 'minifigs') afterImportAgain(() => runView(tab, 'reload'));
}

function bindTabs() {
  queryAll('.ntab').forEach(t => {
    // Avoid duplicate listeners
    if (t._tabBound) return;
    t._tabBound = true;
    t.addEventListener('click', ev => {
      // Links, so a new tab still works; a plain click switches in place.
      if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button > 0) return;
      ev.preventDefault();
      document.querySelectorAll('.ntab').forEach(x => {
        x.classList.remove('active');
      });
      document.querySelectorAll('.tab').forEach(x => {
        x.classList.remove('active');
      });
      // Invisible tabs (build list, settings, monitoring) are opened through "More", which then stays marked.
      const sub = t.classList.contains('ntab-sub');
      t.classList.add('active');
      byId('tab-' + t.dataset.tab).classList.add('active');
      const tab = t.dataset.tab ?? '';
      reportView(tab);
      markGroup(tab);
      showPageName(byId('tab-' + tab), sub);
      syncTabTitleIcon(tab);
      // The year label belongs only to the catalog; unregistered it would label the gallery too.
      if (tab !== 'catalog') setScrollLabel(null);
      loadTab(tab);
      if (tab !== 'monitor') runView('monitor', 'leave');
    });
  });
  // On every bindTabs() call (also after login), so every title has its icon before the first click.
  queryAll('.ptitle[data-tab-title]').forEach(h => {
    syncTabTitleIcon(h.dataset.tabTitle);
  });
}

// The views behind "More", as in the Android app; each loads only what it shows (its 'open' hook).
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

/** The release only for administrators, from /health: the page shell every visitor gets names none,
 * so it cannot tell an attacker which known flaws to try. */
async function showRelease() {
  const out = document.querySelector('[data-build-version]');
  if (!out || out.textContent || !loggedInAccount?.isAdmin) return;
  const d = await api('GET', '/v2/health');
  if (d?.release) out.textContent = `Version ${d.release}`;
}
registerView('more', { open: showRelease });

/** Entries in "Mehr" and the user menu are links, so a new tab or window still works; a plain click
 * switches in place. @param {Event} [ev] @returns {boolean} whether this click is ours */
function inPlace(ev) {
  if (!(ev instanceof MouseEvent) || !(ev.target instanceof Element) || !ev.target.closest('a[href]')) return true;
  if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button > 0) return false;
  ev.preventDefault();
  return true;
}

/** Open a view from the menu. @param {string} name @param {Event} [ev] */
function openView(name, ev) {
  if (!inPlace(ev)) return;
  if (!VIEWS.has(name)) return;
  const surface = byId('tab-' + name);
  if (!surface) return;
  const fromMenu = fromList();
  document.querySelectorAll('.ntab').forEach(x => {
    x.classList.remove('active');
  });
  document.querySelectorAll('.tab').forEach(x => {
    x.classList.remove('active');
  });
  surface.classList.add('active');
  markGroup(name);
  showPageName(surface, true);
  closeMenu();
  reportView(name);
  // To the top, or the view opens where the previous one was scrolled.
  window.scrollTo({ top: 0, behavior: rollKind() });
  if (fromMenu) focusOnTitle(surface);
  runView(name, 'open');
}

/**
 * Page name in the window title and, for pages behind the menu, in the header: there no tab marks the open
 * page, otherwise one would only know from the content where one is.
 * @param {Element | null} surface
 * @param {boolean} inHeader
 */
function showPageName(surface, inHeader) {
  // Without soft hyphens: in the page title and in the tab bar they become visible or disturb the search.
  const title = pageTitle(surface);
  const header = byId('header-view');
  if (header) {
    header.textContent = inHeader ? title : '';
    header.hidden = !(inHeader && title);
  }
  document.title = title ? `${title} – BrickInventory` : 'BrickInventory Manager';
  observeTitle(surface);
}

const navigationState = viewState(() => ({
  /** @type {MutationObserver | null} */
  setDetailObserver: null,
  /** Page that was empty when the menu opened it: its heading gets the focus once mounted. */
  titleFocusFor: '',
  /**
   * On a phone the header names the page only once the heading has scrolled out, or it shows twice.
   * @type {IntersectionObserver | null}
   */
  titleObserver: null,
  /** Counts observeTitle() calls: only the latest one's frame sets the observer up. */
  titleTurn: 0,
}));
/** The window title names the open set; observed instead of hooked into every close path. */
function observeSetDetail() {
  const dialog = byId('set-modal'),
    title = byId('m-tit');
  if (navigationState.setDetailObserver || !dialog || !title || typeof MutationObserver !== 'function') return;
  let open = false;
  const setUp = () => {
    const name = (title.textContent || '').trim();
    if (dialog.classList.contains('open') && name) {
      open = true;
      document.title = `${name} – BrickInventory`;
    } else if (open) {
      open = false;
      refreshPageName();
    }
  };
  navigationState.setDetailObserver = new MutationObserver(setUp);
  navigationState.setDetailObserver.observe(dialog, { attributes: true, attributeFilter: ['class'] });
  navigationState.setDetailObserver.observe(title, { childList: true, characterData: true, subtree: true });
}

/** At startup the collection is already open without a tab having been clicked: set the title anyway. */
function refreshPageName() {
  observeSetDetail();
  const surface = document.querySelector('.tab.active');
  const tab = surface && document.querySelector(`.ntab[data-tab="${surface.id.replace(/^tab-/, '')}"]`);
  showPageName(surface, !tab || tab.classList.contains('ntab-sub'));
}

/** @param {Element | null} surface */
function observeTitle(surface) {
  const header = byId('header-view'),
    h1 = surface?.querySelector('.ptitle');
  navigationState.titleObserver?.disconnect();
  navigationState.titleObserver = null;
  const turn = ++navigationState.titleTurn;
  if (!header || !h1 || typeof IntersectionObserver !== 'function') return;
  // Measured in the next frame, whose layout the browser does anyway: right after a page mounted it forced
  // a layout of its own. Measured before the first callback, or the title stood twice until it came.
  requestAnimationFrame(() => {
    if (turn !== navigationState.titleTurn || !h1.isConnected) return;
    // Never below 0: IntersectionObserver throws on a negative margin.
    const bar = Math.max(0, document.querySelector('header')?.getBoundingClientRect().bottom ?? 64);
    header.classList.toggle('title-visible', h1.getBoundingClientRect().bottom > bar);
    navigationState.titleObserver = new IntersectionObserver(
      ([e]) => header.classList.toggle('title-visible', e.isIntersecting),
      {
        rootMargin: `-${Math.round(bar)}px 0px 0px 0px`,
      },
    );
    navigationState.titleObserver.observe(h1);
  });
}

// Logged out, #content is hidden; the skip link then leads into the login form instead of nowhere.
document.querySelector('.skip-link')?.addEventListener('click', ev => {
  if (byId('content')?.checkVisibility?.() !== false) return;
  const fields = queryAll('#login-screen input:not([type=hidden])');
  const field = fields.find(f => f.checkVisibility?.() !== false);
  if (!field) return;
  ev.preventDefault();
  field.focus();
});

/** From a dialog to a page; the dialog's own close button runs first, so it cleans up as usual.
 * @this {HTMLElement} @param {string} name */
function viewFromDialog(name) {
  const close = this.closest('.ovl')?.querySelector('[data-dialog-close]');
  if (close instanceof HTMLElement) close.click();
  openView(name);
}

/** Opens the import menu on the page the rows end up in, next to its template and column help.
 * @param {string} tab */
function importInto(tab) {
  openTab(tab);
  const menu = byId('tab-' + tab)?.querySelector('details.import-menu');
  if (!(menu instanceof HTMLDetailsElement)) return;
  // After the click has bubbled: the document listener closes every import menu the click is outside of.
  setTimeout(() => {
    menu.open = true;
    menu.querySelector('summary')?.focus();
  });
}

/** The shop address comes from the server's catalog entry; a name finds its set through the search first. */
async function openComparison() {
  const field = elementById('comparison-query', HTMLInputElement);
  const query = field?.value.trim() ?? '';
  if (!query) {
    fieldError('comparison-query', tText('comparison.empty'));
    return;
  }
  let number = /^\d{3,7}(-\d+)?$/.test(query) ? (query.includes('-') ? query : `${query}-1`) : '';
  if (!number) {
    const found = await api('GET', `/v2/catalog/sets?q=${encodeURIComponent(query)}&page_size=1`);
    number = found?.sets?.[0]?.set_number ?? '';
  }
  const d = number ? await api('GET', `/v2/catalog/sets/${encodeURIComponent(number)}`) : null;
  const url = d?.set?.price_comparison_url;
  if (!url) {
    fieldError('comparison-query', tText('comparison.unknown'));
    return;
  }
  window.open(url, '_blank', 'noopener');
}

registerTarget({ view: openView });

registerActions({
  toggleFilter,
  openView,
  openTab,
  importInto,
  openComparison,
  viewFromDialog,
});

subscribe('appStart', () => bindTabs());
subscribe('appShown', () => bindTabs());
subscribe('guestShown', () => bindTabs());
subscribe('appRouted', () => refreshPageName());
// A part fills an opened tab only after the click: its title then gets the icon and names the page.
subscribe('templateMounted', id => {
  // The set detail comes with its first opening and replaces its placeholder: observe the real dialog.
  if (id === 'set-modal') {
    navigationState.setDetailObserver?.disconnect();
    navigationState.setDetailObserver = null;
    observeSetDetail();
  }
  const surface = byId(id);
  const title = surface?.querySelector('.ptitle[data-tab-title]');
  if (title instanceof HTMLElement) syncTabTitleIcon(title.dataset.tabTitle);
  if (!surface?.classList.contains('active')) return;
  refreshPageName();
  if (navigationState.titleFocusFor === id) focusOnTitle(surface);
  navigationState.titleFocusFor = '';
});
