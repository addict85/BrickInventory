// The PDF viewer is a file of its own: it only depends on byId and esc and is called via openPdfViewer().
import { registerActions } from '../core/registry.js';
import { byId, setHtml } from './dom.js';
import { tText } from '../../i18n.js';
import { html } from '../core/escaping.js';
import { attachZoomGestures } from './zoom-gestures.js';
import { viewState } from '../core/view-state.js';
import { fmtPct } from './format.js';
import { mountView } from './templates.js';
import viewerTemplate from '../../../views/shell/pdf-viewer.html';

const pdfviewerState = viewState(() => ({
  /** @type {PdfDocument | null} */
  doc: null,
  /** @type {IntersectionObserver | null} */
  observer: null,
  /** @type {string | null} */
  currentUrl: null,
  zoom: 1,
  baseScale: 1, // factor "page fills the width"
  pageW: 0,
  pageH: 0, // page size at scale 1, from PDF.js
  // A render across a zoom change would hang its canvas into a placeholder of another size (_renderPdfPage).
  zoomGen: 0,
}));
const _pdfRenderTasks = new Map();

// 1 is "page fills the width", the lower stop like the app's image zoom.
const PDF_ZOOM_MIN = 1;
const PDF_ZOOM_MAX = 5;
const PDF_ZOOM_STEP = 1.25; // one press on + or −

// A memory bound, not the browser's 16384 per side: 16 MPixel (about 60 MB) suffice for any zoom.
const PDF_CANVAS_MAX_PX = 16e6;

/**
 * Load PDF.js (about 400 KB) only on the first PDF, not on every page view. The address stands as an inert
 * <script> in a <template> in index.html: that way it carries the server's stamp like every other asset.
 * @returns {Promise<PdfJs | undefined>}
 */
async function loadPdfjs() {
  if (window.pdfjsLib) return window.pdfjsLib;
  const template = document.getElementById('pdfjs-source');
  const source =
    template instanceof HTMLTemplateElement ? template.content.querySelector('script')?.getAttribute('src') : null;
  if (!source) return undefined;
  try {
    await import(source);
  } catch (e) {
    console.error('[pdf] PDF.js not loaded:', e);
  }
  return window.pdfjsLib;
}

/** @param {{ data?: ArrayBuffer, fileName?: string }} [opt] already loaded bytes (voucher PDF with
 * a one-time ticket: a second fetch would fail), `url` then only serves the download.
 * @param {string} url @param {string} title */
export async function openPdfViewer(url, title, opt = {}) {
  const modal = mountView(viewerTemplate);
  const loading = byId('pdf-viewer-loading'),
    pages = byId('pdf-viewer-pages'),
    dl = byId('pdf-viewer-download');
  byId('pdf-viewer-title').textContent = title || 'PDF';
  const fname = opt.fileName || decodeURIComponent(url.split('?')[0].split('/').pop() || 'anleitung.pdf');
  dl.href = url;
  dl.setAttribute('download', fname);
  pdfviewerState.currentUrl = url;
  pdfviewerState.zoom = 1;
  pdfviewerState.zoomGen++;
  _pdfShowFactor();
  if (pages) {
    pages.replaceChildren();
    pages.scrollLeft = 0;
    pages.scrollTop = 0;
  }
  if (loading) {
    loading.hidden = false;
    setHtml(loading, html`${html`<div class="spin"></div><span>`}${tText('pdf.loading')}${html`</span>`}`);
  }
  modal.classList.add('open');
  document.body.classList.add('pdf-open');

  const pdfjsLib = await loadPdfjs();
  if (!pdfjsLib) {
    if (loading) setHtml(loading, html`<span class="pdf-load-error">${tText('pdf.lib_missing')}</span>`);
    return;
  }
  try {
    const task = pdfjsLib.getDocument(
      opt.data
        ? { data: new Uint8Array(opt.data), isEvalSupported: false, enableScripting: false }
        : {
            url,
            disableAutoFetch: true, // do not load the whole file up front
            disableStream: false,
            disableRange: false, // use byte range requests
            rangeChunkSize: 262144, // 256 KB
            withCredentials: true, // send the session cookie (same-origin) along
            // A PDF can come from anywhere: no eval for fonts (the CSP forbids it) and no script.
            isEvalSupported: false,
            enableScripting: false,
          },
    );
    pdfviewerState.doc = await task.promise;
    if (loading) loading.hidden = true;
    await _renderPdfLazy(pdfviewerState.doc, pages);
  } catch (e) {
    if (loading) {
      loading.hidden = false;
      setHtml(loading, html`<span class="pdf-load-error">${loadFailureText(e)}</span>`);
    }
  }
}

/**
 * PDF.js reports an HTTP answer only as an English sentence with the address. The status says
 * what the reader can do: a missing file needs a new fetch, a server error a later attempt.
 * @param {unknown} e
 */
function loadFailureText(e) {
  const status = e && typeof e === 'object' && 'status' in e ? Number(e.status) : 0;
  if (status === 404) return tText('pdf.file_missing');
  if (status >= 500) return tText('pdf.server_status', { status });
  return `${tText('pdf.error')}: ${e instanceof Error ? e.message : String(e)}`;
}

/** Placeholder size at the current zoom, in CSS pixels. */
function _pdfMeasures() {
  return {
    w: Math.round(pdfviewerState.pageW * pdfviewerState.baseScale * pdfviewerState.zoom),
    h: Math.round(pdfviewerState.pageH * pdfviewerState.baseScale * pdfviewerState.zoom),
  };
}

/**
 * Bring a placeholder to the zoom size. margin:0 auto instead of just align-items:center: with a page
 * wider than the container the left edge would otherwise be negative and no longer reachable.
 * @param {HTMLElement} ph
 */
function _pdfMassPlaceholder(ph) {
  const m = _pdfMeasures();
  ph.style.width = m.w + 'px';
  ph.style.height = m.h + 'px';
}

/** @param {PdfDocument} pdf @param {HTMLElement} container */
async function _renderPdfLazy(pdf, container) {
  const first = await pdf.getPage(1);
  const vp1 = first.getViewport({ scale: 1 });
  const containerWidth = Math.min((container.clientWidth || 800) - 28, 1000);
  pdfviewerState.pageW = vp1.width;
  pdfviewerState.pageH = vp1.height;
  pdfviewerState.baseScale = containerWidth / vp1.width;

  for (let n = 1; n <= pdf.numPages; n++) {
    const ph = document.createElement('div');
    ph.className = 'pdf-page-ph';
    ph.dataset.page = String(n);
    // The page is an image without a text layer; its name at least tells screen readers where they are.
    ph.setAttribute('role', 'img');
    ph.setAttribute('aria-label', tText('pdf.page_of', { n, m: pdf.numPages }));
    _pdfMassPlaceholder(ph);
    container.appendChild(ph);
  }

  if (pdfviewerState.observer) pdfviewerState.observer.disconnect();
  pdfviewerState.observer = new IntersectionObserver(
    entries => {
      entries.forEach(entry => {
        const n = parseInt(/** @type {HTMLElement} */ (entry.target).dataset.page ?? '', 10);
        if (entry.isIntersecting) _renderPdfPage(pdf, n, /** @type {HTMLElement} */ (entry.target));
        else _unloadPdfPage(n, /** @type {HTMLElement} */ (entry.target));
      });
    },
    { root: container, rootMargin: '300px 0px' },
  );
  _pdfObserveAll(container);
}

/** Observe all placeholders (anew). */
/** @param {HTMLElement | null} container */
function _pdfObserveAll(container) {
  const observer = pdfviewerState.observer;
  if (!observer || !container) return;
  container.querySelectorAll('.pdf-page-ph').forEach((/** @type {Element} */ ph) => {
    observer.observe(ph);
  });
}

/** @param {PdfDocument} pdf @param {number} n @param {HTMLElement} ph */
async function _renderPdfPage(pdf, n, ph) {
  if (ph.querySelector('canvas') || ph.dataset.rendering === '1') return;
  ph.dataset.rendering = '1';
  const gen = pdfviewerState.zoomGen;
  try {
    const page = await pdf.getPage(n);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    // The bound is on the area, so landscape and portrait pages get the same pixel count.
    let scale = pdfviewerState.baseScale * pdfviewerState.zoom * dpr;
    const surface = pdfviewerState.pageW * scale * (pdfviewerState.pageH * scale);
    if (surface > PDF_CANVAS_MAX_PX) scale *= Math.sqrt(PDF_CANVAS_MAX_PX / surface);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width);
    canvas.height = Math.round(vp.height);
    canvas.setAttribute('aria-hidden', 'true');
    // The page stays white, even if the placeholder behind it is dimmed in the dark theme.
    const task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp, background: '#fff' });
    _pdfRenderTasks.set(n, task);
    await task.promise;
    _pdfRenderTasks.delete(n);
    // Zoomed meanwhile: this canvas is too coarse, and hung in it would block the new pass.
    if (gen !== pdfviewerState.zoomGen) {
      canvas.width = 0;
      canvas.height = 0;
      ph.dataset.rendering = '0';
      return;
    }
    ph.replaceChildren();
    ph.appendChild(canvas);
  } catch {
    /* render aborted (scroll) or similar */
  }
  ph.dataset.rendering = '0';
}

/**
 * @param {number} n
 * @param {HTMLElement} ph
 */
function _unloadPdfPage(n, ph) {
  const task = _pdfRenderTasks.get(n);
  if (task) {
    try {
      task.cancel();
    } catch (_) {}
    _pdfRenderTasks.delete(n);
  }
  const canvas = ph.querySelector('canvas');
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
    ph.replaceChildren();
  } // release memory
  ph.dataset.rendering = '0';
}

/**
 * Keeps one point in place: the same scrollTop reaches less far in a taller document.
 * @param {number} newValue desired factor; clamped to [MIN, MAX]
 * @param {number|null} anchorX point to keep, in CSS pixels from the container's left edge; null = center
 * @param {number|null} anchorY like anchorX, vertically
 */
function _pdfSetZoom(newValue, anchorX, anchorY) {
  const container = byId('pdf-viewer-pages');
  if (!container) return;
  const alt = pdfviewerState.zoom;
  const target = Math.min(PDF_ZOOM_MAX, Math.max(PDF_ZOOM_MIN, newValue));
  if (Math.abs(target - alt) < 1e-4) return;

  const ax = anchorX == null ? container.clientWidth / 2 : anchorX;
  const ay = anchorY == null ? container.clientHeight / 2 : anchorY;
  // Position of the anchor in the document, in units of zoom 1.
  const docX = (container.scrollLeft + ax) / alt;
  const docY = (container.scrollTop + ay) / alt;

  pdfviewerState.zoom = target;
  pdfviewerState.zoomGen++;

  // Canvases first, then placeholders, or a width:100% canvas shows distorted for a moment.
  /** @type {NodeListOf<HTMLElement>} */ (container.querySelectorAll('.pdf-page-ph')).forEach(ph => {
    _unloadPdfPage(parseInt(ph.dataset.page ?? '', 10), ph);
    _pdfMassPlaceholder(ph);
  });

  container.scrollLeft = docX * target - ax;
  container.scrollTop = docY * target - ay;

  // The observer does not report a resize of a visible page, but observe() always calls back once.
  if (pdfviewerState.observer) {
    pdfviewerState.observer.disconnect();
    _pdfObserveAll(container);
  }
  _pdfShowFactor();
}

/** Show the factor as a percentage — not as a color or bar. */
function _pdfShowFactor() {
  const el = byId('pdf-viewer-zoom');
  // The name starts with the visible number (WCAG 2.5.3): voice control hits the button with "100 %".
  if (el) {
    el.textContent = fmtPct(Math.round(pdfviewerState.zoom * 100), { sign: false, places: 0 });
    el.setAttribute('aria-label', tText('pdf.zoom_reset_n', { p: el.textContent }));
  }
  const minus = byId('pdf-viewer-zoom-out'),
    plus = byId('pdf-viewer-zoom-in');
  // `disabled` is what screen readers and keyboard rely on; the grey is only its look.
  if (minus) minus.disabled = pdfviewerState.zoom <= PDF_ZOOM_MIN + 1e-4;
  if (plus) plus.disabled = pdfviewerState.zoom >= PDF_ZOOM_MAX - 1e-4;
}

function pdfZoomIn() {
  _pdfSetZoom(pdfviewerState.zoom * PDF_ZOOM_STEP, null, null);
}
function pdfZoomOut() {
  _pdfSetZoom(pdfviewerState.zoom / PDF_ZOOM_STEP, null, null);
}
function pdfZoomReset() {
  _pdfSetZoom(1, null, null);
}

/** Keyboard: + / − / 0, while the PDF window is open. */
/** @param {KeyboardEvent} ev */
function _pdfKey(ev) {
  const modal = byId('pdf-viewer-modal');
  if (!modal?.classList.contains('open')) return;
  // In an input field + has a different meaning.
  const a = /** @type {HTMLElement | null} */ (document.activeElement);
  if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable)) return;
  if (ev.key === '+' || ev.key === '=') {
    ev.preventDefault();
    pdfZoomIn();
  } else if (ev.key === '-' || ev.key === '_') {
    ev.preventDefault();
    pdfZoomOut();
  } else if (ev.key === '0') {
    ev.preventDefault();
    pdfZoomReset();
  }
}

/**
 * Register listeners on the container once, not on every openPdfViewer(): otherwise after ten PDFs one
 * wheel turn would zoom tenfold. passive:false, so that preventDefault() applies and the browser does not zoom along.
 */
function _pdfAttachListenerOne() {
  const container = byId('pdf-viewer-pages');
  if (!container || container.dataset.zoomReady === '1') return;
  container.dataset.zoomReady = '1';
  attachZoomGestures(container, { zoom: () => pdfviewerState.zoom, setZoom: _pdfSetZoom, step: PDF_ZOOM_STEP });
  document.addEventListener('keydown', _pdfKey);
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', _pdfAttachListenerOne);
  else _pdfAttachListenerOne();
}

function closePdfViewer() {
  const modal = byId('pdf-viewer-modal');
  if (!modal) return;
  if (pdfviewerState.observer) {
    pdfviewerState.observer.disconnect();
    pdfviewerState.observer = null;
  }
  _pdfRenderTasks.forEach(task => {
    try {
      task.cancel();
    } catch (_) {}
  });
  _pdfRenderTasks.clear();
  const pages = byId('pdf-viewer-pages');
  if (pages) pages.replaceChildren();
  if (pdfviewerState.doc) {
    try {
      pdfviewerState.doc.destroy();
    } catch (_) {}
    pdfviewerState.doc = null;
  }
  modal.classList.remove('open');
  document.body.classList.remove('pdf-open');
}

// Printing opens the native viewer in a new tab instead of rendering the whole PDF in memory.
function printPdfViewer() {
  if (pdfviewerState.currentUrl) {
    try {
      window.open(pdfviewerState.currentUrl, '_blank');
    } catch (_) {}
  }
}

// The buttons in the PDF window register here: the handler belongs to the module that implements it.
registerActions({ closePdfViewer, printPdfViewer, pdfZoomIn, pdfZoomOut, pdfZoomReset });

/**
 * @param {string} href
 * @param {string} desc
 * @param {Event | undefined} ev
 */
function openPdfViewerLink(href, desc, ev) {
  ev?.preventDefault();
  openPdfViewer(href, desc || '');
}

registerActions({ openPdfViewerLink });
