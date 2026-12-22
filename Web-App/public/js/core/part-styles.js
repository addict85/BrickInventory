// A part's stylesheet waits in the page's <template class="part-styles"> (scripts/build-frontend.js) and
// joins the page when the part loads: the login page carries only its own rules. Inserted before the
// template, so the themes after it still override it; data-loading hides the view until it applies.

/** @type {Set<string>} */
const _inserted = new Set();

/** @param {string} part */
export function loadPartStyles(part) {
  if (_inserted.has(part) || typeof document === 'undefined') return;
  _inserted.add(part);
  for (const template of document.querySelectorAll('template.part-styles')) {
    if (!(template instanceof HTMLTemplateElement)) continue;
    for (const source of template.content.querySelectorAll('link[data-part]')) {
      if (source.getAttribute('data-part') !== part) continue;
      const link = /** @type {HTMLLinkElement} */ (document.importNode(source, true));
      // A sheet for another screen loads late and applies nowhere: nothing waits for it.
      if (!link.media || typeof matchMedia !== 'function' || matchMedia(link.media).matches) {
        link.setAttribute('data-loading', '');
        const done = () => link.removeAttribute('data-loading');
        link.addEventListener('load', done, { once: true });
        link.addEventListener('error', done, { once: true });
      }
      template.before(link);
    }
  }
}
