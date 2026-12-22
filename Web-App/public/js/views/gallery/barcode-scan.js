// Only the browser's BarcodeDetector: a bundled decoder would be a large dependency for what the app
// already offers. Without it the button hides and a hint says where scanning works.
import { byId } from '../../generic/dom.js';
import { loadPart } from '../../core/on-demand.js';
import { jumpTo } from '../../core/targets.js';
import { reportTo } from '../../generic/error-capture.js';
import { subscribe } from '../../core/events.js';

// Codes printed on set boxes: EAN-13 in Europe, UPC-A in North America; EAN-8 on a few small polybags.
const BOX_FORMATS = ['ean_13', 'upc_a', 'ean_8'];

/** The formats of BOX_FORMATS this browser decodes; empty without BarcodeDetector. */
async function boxFormats() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) return [];
  // No catch: a failing query leaves the button hidden all the same, and the error reaches error-capture.
  const supported = await window.BarcodeDetector.getSupportedFormats();
  return BOX_FORMATS.filter(f => supported.includes(f));
}

/** A camera aimed at a box is a phone's job: at a desk the hint where scanning works only adds noise. */
const touchDevice = () => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;

/** Shows the scan button only where the browser can read box codes, elsewhere the hint, on touch devices only. */
async function initBarcodeScan() {
  const button = byId('btn-add-scan');
  if (!button) return;
  const formats = await boxFormats();
  byId('add-scan-missing').hidden = formats.length > 0 || !touchDevice();
  if (!formats.length) return;
  button.hidden = false;
  button.onclick = () => loadPart('barcode').then(() => jumpTo('barcodeScan', formats), reportTo('barcode-scan'));
}

// The button sits in the add-set dialog, which joins the page with its first opening.
subscribe('templateMounted', id => {
  if (id === 'add-set-modal') initBarcodeScan();
});
