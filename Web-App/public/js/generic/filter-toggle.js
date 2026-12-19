// The filter button: mobile.css hides a filter bar's select fields until the bar is open; a bar may also
// keep its rarer filters, with visible labels, in a .filter-more panel right below it (parts tab).

/** Opens or closes the select fields of the filter bar the button sits in. @this {HTMLElement} */
export function toggleFilter() {
  const bar = this?.closest?.('.filter-bar');
  if (!bar) return;
  const open = bar.classList.toggle('open');
  this.setAttribute('aria-expanded', String(open));
  const more = bar.nextElementSibling;
  if (more instanceof HTMLElement && more.classList.contains('filter-more')) more.hidden = !open;
}
