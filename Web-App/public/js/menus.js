// The user menu (keyboard per APG menu button: arrows, Home/End, Escape) and the import menus
// (close on a choice or a click beside them).
import { registerActions } from './registry.js';
import { G } from './dom.js';

export function closeMenu(focusBack = false) {
  const pop = G('umenu-pop');
  const inside = !!pop && pop.contains(document.activeElement);
  if (pop) pop.style.display = 'none';
  const button = G('btn-umenu');
  if (button) button.setAttribute('aria-expanded', 'false');
  if (button && focusBack && inside) button.focus();
}

/** The visible entries; `admin-only` is hidden for other accounts. */
function menuEntries() {
  return /** @type {HTMLElement[]} */ ([...(G('umenu-pop')?.querySelectorAll('[role="menuitem"]') ?? [])]).filter(
    e => e.style.display !== 'none',
  );
}

/** Opens the menu and sets the focus on the first (or last) entry. */
function openMenu(last = false) {
  const pop = G('umenu-pop');
  if (!pop) return;
  pop.style.display = 'block';
  G('btn-umenu')?.setAttribute('aria-expanded', 'true');
  const e = menuEntries();
  (last ? e[e.length - 1] : e[0])?.focus();
}

/** Open and close the menu. */
export function userMenu() {
  const pop = G('umenu-pop');
  if (!pop) return;
  if (pop.style.display !== 'none') {
    closeMenu();
    return;
  }
  openMenu();
}

// Keyboard according to the APG pattern "Menu Button": a screen reader announces role=menu, and users then expect
// arrow keys instead of Tab.
document.addEventListener('keydown', ev => {
  const target = ev.target instanceof Element ? ev.target : null;
  if (target?.id === 'btn-umenu' && (ev.key === 'ArrowDown' || ev.key === 'ArrowUp')) {
    ev.preventDefault();
    openMenu(ev.key === 'ArrowUp');
    return;
  }
  if (!target?.closest('#umenu-pop')) return;
  const e = menuEntries(),
    i = e.indexOf(/** @type {HTMLElement} */ (target));
  const nach = { ArrowDown: (i + 1) % e.length, ArrowUp: (i - 1 + e.length) % e.length, Home: 0, End: e.length - 1 }[
    ev.key
  ];
  if (nach !== undefined) {
    ev.preventDefault();
    e[nach]?.focus();
    return;
  }
  if (ev.key === 'Tab') closeMenu();
});

// Close when someone taps next to it or presses Escape. Escape brings the focus back to the menu button,
// otherwise it would fall to the page start.
document.addEventListener('click', ev => {
  const pop = G('umenu-pop');
  if (!pop || pop.style.display === 'none') return;
  if (ev.target instanceof Element && ev.target.closest('.umenu-wrap')) return;
  closeMenu();
});

document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape') {
    closeMenu(true);
    closeImportMenus(null, true);
  }
});

/** Close open import menus, except the one in which `except` lies. @param {Node | null} except */
function closeImportMenus(except, focusBack = false) {
  /** @type {NodeListOf<HTMLDetailsElement>} */ (document.querySelectorAll('details.import-menu[open]')).forEach(d => {
    if (except && d.contains(except)) return;
    d.open = false;
    if (focusBack && d.contains(document.activeElement)) d.querySelector('summary')?.focus();
  });
}

// A click next to it closes the menu; a choice within it (file, template) as well.
document.addEventListener('click', ev => {
  const target = ev.target instanceof Element ? ev.target : null;
  closeImportMenus(target);
  const d = /** @type {HTMLDetailsElement|null} */ (target?.closest('.import-toggle a')?.closest('details') ?? null);
  if (d) d.open = false;
});

document.addEventListener('change', ev => {
  const d =
    ev.target instanceof Element
      ? /** @type {HTMLDetailsElement|null} */ (ev.target.closest('details.import-menu'))
      : null;
  if (d) d.open = false;
});

registerActions({ userMenu });
