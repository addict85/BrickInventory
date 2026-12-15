// The phone's filter button: mobile.css hides a filter bar's select fields until the bar is open.

/** Opens or closes the select fields of the filter bar the button sits in. @this {HTMLElement} */
export function toggleFilter() {
  const bar = this?.closest?.('.filter-bar');
  if (!bar) return;
  const open = bar.classList.toggle('open');
  this.setAttribute('aria-expanded', String(open));
}
