// The phone's filter button: mobile.css hides a filter bar's select fields until the bar is open. The app
// and the guest page share it, so both show the same button with the same behaviour.
import { tRaw } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { ico } from './dom.js';

/** Opens or closes the select fields of the filter bar the button sits in. @this {HTMLElement} */
export function toggleFilter() {
  const bar = this?.closest?.('.filter-bar');
  if (!bar) return;
  const open = bar.classList.toggle('open');
  this.setAttribute('aria-expanded', String(open));
}

/** The button as the app's views have it in their markup (views/gallery/gallery.html). */
export function filterButton() {
  const label = tRaw('common.filter');
  return html`<button type="button" class="btn bs filter-button" data-click="toggleFilter" aria-expanded="false">${ico('filter')}<span class="filter-text">${label}</span><span class="vh only-phone">${label}</span></button>`;
}
