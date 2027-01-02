import { viewState } from '../core/view-state.js';
import { subscribe } from '../core/events.js';
import { queryAll, queryOne } from './dom.js';
// Keyboard handling for all dialogs in one place: Escape, focus moving in, Tab stays inside, focus moving back.
// Closing happens via the data-dialog-close button, so the same cleanup runs as a click on ✕.

// `summary` belongs in the list: without it, the trap would jump back to the start right before "More
// actions", and everything after it would be unreachable by keyboard.
const FOCUSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex]:not([tabindex="-1"])';

/**
 * Every dialog opens through the class `open` (styles.css, .ovl.open).
 * @param {HTMLElement} el
 */
export function isOpen(el) {
  return el.classList.contains('open');
}

function dialogs() {
  return queryAll('.ovl[role="dialog"]');
}

/** The topmost open dialog: highest z-index, and on a tie the later one in the markup. */
export function topDialog() {
  const open = dialogs().filter(isOpen);
  // A single open dialog needs no comparison: the computed z-index of a container forces a layout.
  if (open.length < 2) return open[0] ?? null;
  /** @type {HTMLElement | null} */
  let best = null;
  let bestZ = -Infinity;
  for (const el of open) {
    const layer = parseInt(el.style.zIndex || getComputedStyle(el).zIndex, 10) || 0;
    if (layer >= bestZ) {
      best = el;
      bestZ = layer;
    }
  }
  return best;
}

/** @param {HTMLElement & { disabled?: boolean }} el */
function visible(el) {
  if (el.disabled || el.closest('[hidden]')) return false;
  return typeof el.checkVisibility === 'function' ? el.checkVisibility() : true;
}

/** @param {HTMLElement} dialog */
function focusTargets(dialog) {
  return queryAll(FOCUSABLE, dialog).filter(visible);
}

/**
 * Initial focus: `[data-first-focus]`, else the dialog itself — a text field would open the keyboard on the
 * phone.
 * @param {HTMLElement} dialog
 */
function focusInto(dialog) {
  if (dialog.contains(document.activeElement)) return;
  const target = queryOne('[data-first-focus]', dialog);
  if (target && visible(target)) {
    target.focus();
    return;
  }
  focusPanel(dialog);
}

/** @param {HTMLElement} dialog */
function focusPanel(dialog) {
  const panel = /** @type {HTMLElement} */ (dialog.firstElementChild || dialog);
  if (!panel.hasAttribute('tabindex')) panel.setAttribute('tabindex', '-1');
  panel.focus({ preventScroll: true });
}

const _before = new WeakMap();
/** Where the trigger's entry stands (location()), for when a change in the dialog redrew the list under it. */
const _beforeAt = new WeakMap();
const dialogsState = viewState(() => ({
  /**
   * The element that last lost focus to nowhere. A choice in "More actions" collapses the menu, and Chrome
   * blurs the hidden button before the confirmation opens — without this, the dialog would not know its trigger.
   * @type {Element | null}
   */
  lastBlurred: null,
  /** @type {{ el: Element, locations: string[] } | null} */
  focus: null,
}));
const _wasOpen = new WeakMap();
/** @type {((dialog: HTMLElement, open: boolean) => void)[]} */
const _listeners = [];

/**
 * Callback for every open and close (the router uses it to drive history).
 * @param {(dialog: HTMLElement, open: boolean) => void} fn
 */
export function onDialogChange(fn) {
  _listeners.push(fn);
}

// Messages and their buttons ("undo") stay reachable above an open dialog.
const NEVER_INERT = '#toasts, #announcement-status, #announcement-error';

/**
 * Everything beside the topmost open dialog is inert: aria-modal alone does not stop a screen reader's
 * virtual cursor or a mouse click from reaching the page behind. Only what this module set is lifted again.
 */
function updateInert() {
  const top = topDialog();
  for (const el of /** @type {HTMLElement[]} */ ([...document.body.children])) {
    const should = !!top && el !== top && !el.matches(NEVER_INERT) && el.tagName !== 'SCRIPT';
    if (should && !el.hasAttribute('inert')) {
      el.setAttribute('inert', '');
      el.dataset.dialogInert = '';
    } else if (!should && el.hasAttribute('data-dialog-inert')) {
      el.removeAttribute('inert');
      delete el.dataset.dialogInert;
    }
  }
}

/** What opened and closed since the last look. One dialog taking another's place (set detail → purchase
 * prices → set detail) hands on where the focus came from: its own trigger is gone by the time it closes.
 * @param {HTMLElement[]} changed */
function dialogsChanged(changed) {
  const switched = [...new Set(changed)].filter(d => isOpen(d) !== _wasOpen.get(d));
  const closed = switched.find(d => !isOpen(d) && _before.has(d));
  const successor = switched.filter(isOpen).at(-1);
  const inherited = closed && successor ? { trigger: _before.get(closed), at: _beforeAt.get(closed) } : null;
  for (const d of switched) stateChanged(d, !!successor);
  if (!inherited || !successor) return;
  _before.set(successor, inherited.trigger);
  _beforeAt.set(successor, inherited.at);
}

/** @param {HTMLElement} dialog @param {boolean} replaced another one opened in the same breath */
function stateChanged(dialog, replaced) {
  const open = isOpen(dialog);
  _wasOpen.set(dialog, open);
  // Read the trigger before the page goes inert: Chrome blurs a focused element inside an inert subtree.
  const trigger = document.activeElement === document.body ? dialogsState.lastBlurred : document.activeElement;
  updateInert();
  for (const h of _listeners) h(dialog, open);
  if (open) {
    if (trigger && trigger !== document.body && !dialog.contains(trigger)) {
      _before.set(dialog, trigger);
      _beforeAt.set(dialog, location(trigger.closest(ENTRY)));
    }
    focusInto(dialog);
  } else if (replaced) {
    _before.delete(dialog);
    _beforeAt.delete(dialog);
  } else focusBack(dialog);
}

/** After closing: back to the trigger, or to its entry redrawn meanwhile, else the dialog below or the
 * heading. @param {HTMLElement} dialog */
function focusBack(dialog) {
  const back = _before.get(dialog);
  const at = _beforeAt.get(dialog);
  _before.delete(dialog);
  _beforeAt.delete(dialog);
  // Only when focus is still inside the now-closed dialog (or nowhere) — whoever clicked elsewhere in
  // the meantime is not yanked back.
  const active = document.activeElement;
  const orphaned = !active || active === document.body || dialog.contains(active);
  if (!orphaned) return;
  const redrawn = at ? queryOne(`#app .tab.active ${at}`) : null;
  const target = returnTarget(back) ?? returnTarget(redrawn?.querySelector(':scope .tile-open') ?? redrawn);
  if (target) {
    target.focus({ preventScroll: true });
    return;
  }
  const under = topDialog();
  if (under) {
    focusPanel(under);
    return;
  }
  // Opened via an address, there is no trigger: then the view's heading instead of <body>.
  focusHeading();
}

function focusHeading() {
  const heading = queryOne('#app .tab.active h1');
  if (heading && visible(heading)) {
    if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

// If the focused element disappears (card deleted, list redrawn, toast closed), focus would fall back to
// <body> (WCAG 2.4.3). Then the same element redrawn, else its neighbor, else the heading.
const ENTRY = '.sc, tr[data-arg], .part-card, .man-tile, .mk-row';
/** @param {Element | null} e */
function location(e) {
  if (!e) return '';
  const args = ['data-arg', 'data-arg2', 'data-arg3'].filter(a => e.hasAttribute(a));
  if (!args.length) return '';
  const kind = e.classList[0] ? `.${CSS.escape(e.classList[0])}` : e.tagName.toLowerCase();
  return kind + args.map(a => `[${a}="${CSS.escape(e.getAttribute(a) || '')}"]`).join('');
}
/** @param {FocusEvent} ev */
function focusRemembered(ev) {
  const el = /** @type {Element} */ (ev.target);
  const entry = el.closest?.(ENTRY);
  const neighbor = (/** @type {'next' | 'previous'} */ r) => {
    let x = entry?.[`${r}ElementSibling`];
    while (x && !x.matches(ENTRY)) x = x[`${r}ElementSibling`];
    return location(x || null);
  };
  dialogsState.focus = {
    el,
    locations: [location(el), location(entry || null), neighbor('next'), neighbor('previous')].filter(Boolean),
  };
}
function focusLost() {
  if (!dialogsState.focus || dialogsState.focus.el.isConnected || topDialog()) return;
  const active = document.activeElement;
  if (active && active !== document.body) return;
  const { locations } = dialogsState.focus;
  dialogsState.focus = null;
  for (const o of locations) {
    const found = document.querySelector(`#app .tab.active ${o}`);
    // A tile takes the focus on its title button (js/core/roving-grid.js), not on itself.
    const target = /** @type {HTMLElement | null} */ (found?.querySelector(':scope .tile-open') ?? found);
    if (target && visible(target)) {
      target.focus({ preventScroll: true });
      if (document.activeElement === target) return;
    }
  }
  focusHeading();
}

/**
 * Where focus goes back to after closing. If the trigger sat inside a <details> that has since collapsed
 * ("More actions"), it is invisible and would not take focus — then its <summary> instead.
 * @param {HTMLElement | null | undefined} el
 */
function returnTarget(el) {
  if (!el?.isConnected) return null;
  if (visible(el)) return el;
  const summary = /** @type {HTMLElement | null | undefined} */ (
    el.closest('details:not([open])')?.querySelector(':scope > summary')
  );
  return summary && visible(summary) ? summary : null;
}

/** An open combobox list (set-suggest.js) closes first, per APG; its own handler does that.
 * @param {HTMLElement | null} el */
const comboboxOpen = el => el?.getAttribute('role') === 'combobox' && el.getAttribute('aria-expanded') === 'true';

/** @param {KeyboardEvent} ev */
function keyPressed(ev) {
  const dialog = topDialog();
  if (!dialog) return;
  if (ev.key === 'Escape') escapePressed(ev, dialog);
  else if (ev.key === 'Tab') tabPressed(ev, dialog);
}

/** Escape closes at once, except in table fields (wanted-list corrections), where it only leaves the cell.
 * @param {KeyboardEvent} ev @param {HTMLElement} dialog */
function escapePressed(ev, dialog) {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (
    active &&
    dialog.contains(active) &&
    /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) &&
    active.closest('table')
  ) {
    ev.preventDefault();
    active.blur();
    // To the panel, not to the initial focus target: if that's a text field, you'd be back inside it,
    // and Escape would never get you out of the dialog.
    focusPanel(dialog);
    return;
  }
  if (comboboxOpen(active)) return;
  // An open disclosure menu inside the dialog ("More actions") closes first, like any menu per APG;
  // only the next Escape closes the dialog. A section is no menu: closed here it would stay closed for
  // every set opened later (set-detail.js remembers it).
  const menu = active?.closest('details.more-menu[open]');
  if (menu instanceof HTMLDetailsElement && dialog.contains(menu)) {
    ev.preventDefault();
    ev.stopPropagation();
    menu.open = false;
    const summary = menu.querySelector(':scope > summary');
    if (summary instanceof HTMLElement) summary.focus();
    return;
  }
  const closeBtn = dialog.querySelector('[data-dialog-close]');
  if (!(closeBtn instanceof HTMLElement)) return;
  ev.preventDefault();
  ev.stopPropagation();
  closeBtn.click();
}

/** Tab stays inside the dialog: past either end it wraps around.
 * @param {KeyboardEvent} ev @param {HTMLElement} dialog */
function tabPressed(ev, dialog) {
  const targets = focusTargets(dialog);
  if (!targets.length) {
    ev.preventDefault();
    return;
  }
  const first = targets[0],
    last = targets[targets.length - 1];
  const active = document.activeElement;
  if (!dialog.contains(active)) {
    ev.preventDefault();
    first.focus();
  } else if (ev.shiftKey && (active === first || !targets.includes(/** @type {HTMLElement} */ (active)))) {
    ev.preventDefault();
    last.focus();
  } else if (!ev.shiftKey && active === last) {
    ev.preventDefault();
    first.focus();
  }
}

function initDialogs() {
  const observer = new MutationObserver(entries => {
    dialogsChanged(entries.map(e => /** @type {HTMLElement} */ (e.target)));
  });
  const watch = () => {
    for (const el of dialogs()) {
      if (_wasOpen.has(el)) continue;
      _wasOpen.set(el, isOpen(el));
      observer.observe(el, { attributes: true, attributeFilter: ['class'] });
    }
  };
  watch();
  // A dialog that joins with its part replaces its placeholder (generic/templates.js): a new element to watch,
  // or focus would neither move in on opening nor return on closing.
  subscribe('templateMounted', watch);
  // Capture: ahead of individual modules' own Escape handlers (user menu etc.).
  document.addEventListener('keydown', keyPressed, true);
  document.addEventListener('focusin', focusRemembered, true);
  document.addEventListener('focusout', ev => {
    dialogsState.lastBlurred = !ev.relatedTarget && ev.target instanceof Element ? ev.target : null;
  });
  new MutationObserver(focusLost).observe(document.body, { childList: true, subtree: true });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initDialogs);
  else initDialogs();
}
