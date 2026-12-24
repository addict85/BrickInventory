// A part's stylesheet waits in the page's <template class="part-styles"> (scripts/build-frontend.js) and
// joins the page when the part loads: the login page carries only its own rules. Inserted before the
// template, so the themes after it still override it; data-loading hides the view until it applies.

/** @type {Set<string>} */
const _inserted = new Set();

/** The part's stylesheet links waiting in the page's templates. @param {string} part */
function sources(part) {
  return [...document.querySelectorAll('template.part-styles')].flatMap(template =>
    template instanceof HTMLTemplateElement
      ? [...template.content.querySelectorAll('link[data-part]')].filter(l => l.getAttribute('data-part') === part)
      : [],
  );
}

/** Fetches the part's stylesheets ahead without applying them; loadPartStyles then finds them cached.
 * @param {string} part */
export function preloadPartStyles(part) {
  if (_inserted.has(part) || typeof document === 'undefined') return;
  for (const source of sources(part)) {
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'style';
    link.href = source.getAttribute('href') ?? '';
    const media = source.getAttribute('media');
    if (media) link.media = media;
    document.head.append(link);
  }
}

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
