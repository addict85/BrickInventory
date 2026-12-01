// The zoom of an image (set, part, figure) over everything else, in full resolution: opened from
// the image or the button around a dialog image, closed by the backdrop or Escape.
import { registerActions } from './registry.js';
import { fullUrl } from './images.js';
import { G } from './dom.js';
import { tRaw } from '../i18n.js';

/** @param {string} src @param {string} [name] what the image shows — without it a screen reader heard only "Close" */
export function openImageLightbox(src, name = '') {
  if (!src || src.endsWith('/assets/set-placeholder.svg')) return;
  G('lightbox-img').src = src;
  G('lightbox-img').setAttribute('alt', name || tRaw('common.image'));
  G('img-lightbox').classList.add('open');
}

// `removeAttribute`, NOT `src=''`: an empty src is not an empty address, it is the address of the
// PAGE. The browser loads it as an image, fails, and the error listener in actions.js reported on
// every close of the zoom `[img] could not load: https://<host>/`. Without the attribute the
// browser loads nothing at all.
export function closeImageLightbox() {
  G('img-lightbox').classList.remove('open');
  G('lightbox-img').removeAttribute('src');
}

/**
 * @param {Event} ev
 * @this {HTMLElement}
 */
function lightboxBackdrop(ev) {
  if (ev && ev.target === this) closeImageLightbox();
}

/**
 *
 * Prefers data-orig over this.src: since the switch to thumbnails the tiles show a shrunk version, which
 * would look blurry in the zoom. data-orig carries the full resolution.
 * @this {HTMLElement}
 */
function openImageLightboxFromEl() {
  // Called from the image itself or from the button around a dialog image.
  const img = this instanceof HTMLImageElement ? this : this.querySelector('img');
  if (!img) return;
  const src = img.dataset.orig && img.dataset.orig !== '/assets/set-placeholder.svg' ? img.dataset.orig : img.src;
  // The dialog's title names what the image shows (set, part, figure), with a subtitle carrying the number.
  const dialog = this.closest('.ovl');
  const name = [
    dialog?.querySelector('.mtit')?.textContent,
    dialog?.querySelector('.msubtitle, [id$="-sub"]')?.textContent,
  ]
    .map(s => (s || '').trim())
    .filter(Boolean)
    .join(' – ');
  openImageLightbox(typeof fullUrl === 'function' ? fullUrl(src) : src, name);
}

registerActions({ closeImageLightbox, lightboxBackdrop, openImageLightboxFromEl });
