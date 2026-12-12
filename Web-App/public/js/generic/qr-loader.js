// QRCode.js is only needed when pairing a device, setting up a second factor or showing the
// certificate code, so it is not loaded on every start. Its address stands as an inert <script> in a
// <template> in index.html (like PDF.js), so the markup keeps naming it.
import { viewState } from '../core/view-state.js';

/** @typedef {typeof QRCode} QrLib */

const qrState = viewState(() => ({
  /** @type {Promise<QrLib | undefined> | null} */
  loading: null,
}));

/** The library, loaded once on first use; undefined if it cannot be loaded. @returns {Promise<QrLib | undefined>} */
export function loadQrCode() {
  if (typeof QRCode !== 'undefined') return Promise.resolve(QRCode);
  if (qrState.loading) return qrState.loading;
  const vorlage = document.getElementById('qrcode-source');
  const source =
    vorlage instanceof HTMLTemplateElement ? vorlage.content.querySelector('script')?.getAttribute('src') : null;
  if (!source) return Promise.resolve(undefined);
  qrState.loading = new Promise(done => {
    const s = document.createElement('script');
    // A classic script: the library declares a global, which an ES module would keep to itself.
    s.addEventListener('load', () => done(typeof QRCode === 'undefined' ? undefined : QRCode));
    s.addEventListener('error', () => {
      qrState.loading = null;
      done(undefined);
    });
    s.src = source;
    document.head.append(s);
  });
  return qrState.loading;
}

/**
 * Draws `text` as a QR code into `box`. Until the library is there (or if it never comes) the text
 * itself stands in the box; a later call for different text wins over a slow first one.
 * @param {HTMLElement} box
 * @param {string} text
 * @param {Record<string, unknown>} options size for QRCode.js
 * @returns {Promise<boolean>} whether a code was drawn
 */
export async function drawQrCode(box, text, options) {
  box.dataset.qrText = text;
  const lib = typeof QRCode !== 'undefined' ? QRCode : null;
  if (!lib) box.textContent = text;
  const qr = lib ?? (await loadQrCode());
  if (!qr || box.dataset.qrText !== text) return false;
  box.replaceChildren();
  // Fixed dark on white in every design: scanners need the contrast, not the page's theme.
  new qr(box, { text, colorDark: '#1e293b', colorLight: '#ffffff', correctLevel: qr.CorrectLevel.M, ...options });
  return true;
}
