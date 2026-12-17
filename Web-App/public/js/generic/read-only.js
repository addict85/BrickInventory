// A guest sees no writing control: what connection.js locks offline goes, and so does [data-owner-only].
// Read from the markup, so a new owner button needs nothing here.
import { writes } from './connection.js';

const SERVED = 'button, input, select, textarea, summary, label, a, [data-click], [data-change], [data-input]';

/** @param {Element} el */
function hide(el) {
  if (!(el instanceof HTMLElement) || el.hasAttribute('data-guest-hidden')) return;
  el.setAttribute('data-guest-hidden', '');
  el.hidden = true;
}

/** @param {Element} root */
function within(root) {
  const all = [root, ...root.querySelectorAll(SERVED)];
  for (const el of all) if (el.matches(SERVED) && writes(el)) hide(el.closest('label') ?? el);
}

/** Hides every writing control now and whenever the owner's code draws one. */
export function enforceReadOnly() {
  within(document.body);
  new MutationObserver(m => {
    for (const x of m) for (const n of x.addedNodes) if (n instanceof Element) within(n);
  }).observe(document.body, { childList: true, subtree: true });
}
