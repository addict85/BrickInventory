// Scan the barcode on a set box into the add-set dialog. Only the browser's own BarcodeDetector reads the code:
// a bundled decoder library would be a large foreign dependency for a convenience the phone app already offers.
// Without the detector (or without a product-code format) the button stays hidden and a hint says where scanning
// works, since the README promises it; typing works as before. The scanner (barcode-reader.js) loads on the first press.
import { G } from '../../generic/dom.js';
import { loadPart } from '../../core/on-demand.js';
import { jumpTo } from '../../core/targets.js';
import { reportTo } from '../../generic/error-capture.js';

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
  const button = G('btn-add-scan');
  if (!button) return;
  const formats = await boxFormats();
  G('add-scan-missing').hidden = formats.length > 0 || !touchDevice();
  if (!formats.length) return;
  button.hidden = false;
  button.onclick = () => loadPart('barcode').then(() => jumpTo('barcodeScan', formats), reportTo('barcode-scan'));
}

initBarcodeScan();
