// Error and load state of every image: a retry, the kind's placeholder, and `.loaded` for the lazy fade
// in styles.css. The app's dispatcher and the guest page of a share both start it.
import {
  imagePlaceholder,
  imageProvisional,
  imageLoaded,
  zoomStatus,
  PLACEHOLDER_SET,
  retryNearView,
} from './images.js';

/** The full-size original before any placeholder; @returns whether it is being tried.
 * @param {HTMLImageElement} el */
function tryOriginal(el) {
  const orig = el.dataset.orig;
  if (!orig || el.dataset.origTried || el.getAttribute('src') === orig) return false;
  el.dataset.origTried = '1';
  el.src = orig;
  zoomStatus(el);
  return true;
}

/** Images from templates (imageTag) get their kind's placeholder; the fixed dialog images get the
 * set's, otherwise a broken-image icon would show up.
 * @param {HTMLImageElement} el */
function showFallback(el) {
  if (el.dataset.ph) imagePlaceholder(el);
  else if (el.classList.contains('zoombar')) {
    el.src = PLACEHOLDER_SET;
    zoomStatus(el);
  } else {
    el.removeAttribute('src');
    el.classList.add('loaded');
  }
}

// .loaded on every img[loading=lazy], not just on data-fade: styles.css fades out all lazy images, and
// without the extra attribute they would otherwise stay invisible despite being loaded.
/** @param {EventTarget | null} el */
function markLoaded(el) {
  if (!(el instanceof HTMLImageElement)) return;
  if (el.getAttribute('loading') === 'lazy') el.classList.add('loaded');
  if (el.hidden && el.dataset.ph) imageLoaded(el);
}

/** An image that arrived already loaded fires no load event. @param {Node} node */
function markLoadedIn(node) {
  if (!(node instanceof Element)) return;
  if (node instanceof HTMLImageElement) {
    if (node.complete) markLoaded(node);
    return;
  }
  node.querySelectorAll('img[loading=lazy]').forEach(i => {
    if (i instanceof HTMLImageElement && i.complete) markLoaded(i);
  });
}

/** Catches error and load on document (they do not bubble) and images that arrive already complete. */
export function watchImages() {
  /**
   * Retry once before giving up: a single connection error (ETIMEDOUT at the CDN) otherwise left the tile
   * permanently empty even though the image was fine.
   * @param {HTMLImageElement} el
   */
  function retryOnce(el) {
    if (el.dataset.retried || !el.src) return false;
    el.dataset.retried = '1';
    if (el.dataset.ph) imageProvisional(el);
    const src = el.src;
    // removeAttribute instead of src='': an empty src points at the PAGE, and the browser would try to
    // load it as an image.
    setTimeout(() => {
      el.removeAttribute('src');
      el.src = src;
    }, 1000);
    return true;
  }

  // error and load don't bubble, but can be caught on document in the capture phase. Replaces the twelve
  // onerror and four onload attributes in the tile templates.
  document.addEventListener(
    'error',
    ev => {
      const el = ev.target;
      if (!(el instanceof HTMLImageElement)) return;
      // A WebP preview that failed: the JPEG/PNG in src is the fallback, and every later step changes src.
      if (el.getAttribute('srcset')) {
        el.removeAttribute('srcset');
        delete el.dataset.srcset;
        return;
      }
      if (retryNearView(el) || retryOnce(el)) return;

      if (el.dataset.onerror === 'keep') {
        // The zoom (#lightbox-img) keeps the address: an empty overlay would look like a broken zoom, so
        // the console names the address.
        console.warn('[img] failed to load:', el.src);
        return;
      }
      if (tryOriginal(el) || el.dataset.fallbackDone) return;
      el.dataset.fallbackDone = '1';
      showFallback(el);
    },
    true,
  );

  document.addEventListener('load', ev => markLoaded(ev.target), true);

  // Images served from the browser cache are already complete when inserted — their load event has
  // already fired and would never arrive.
  const imgObserver = new MutationObserver(muts => {
    for (const m of muts) for (const node of m.addedNodes) markLoadedIn(node);
  });

  if (document.body) imgObserver.observe(document.body, { childList: true, subtree: true });
  else
    document.addEventListener('DOMContentLoaded', () =>
      imgObserver.observe(document.body, { childList: true, subtree: true }),
    );
}
