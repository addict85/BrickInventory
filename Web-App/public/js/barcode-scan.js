// Scan the barcode on a set box into the add-set dialog. Only the browser's own BarcodeDetector reads the code:
// a bundled decoder library would be a large foreign dependency for a convenience the phone app already offers.
// Without the detector (or without a product-code format) the button stays hidden and typing works as before.
import { tRaw } from '../i18n.js';
import { api } from './api.js';
import { G } from './dom.js';
import { toast } from './messages.js';
import { background } from './error-capture.js';
import { viewState } from './view-state.js';

// Codes printed on set boxes: EAN-13 in Europe, UPC-A in North America; EAN-8 on a few small polybags.
const BOX_FORMATS = ['ean_13', 'upc_a', 'ean_8'];
const SCAN_INTERVAL_MS = 200;

const barcodeScanState = viewState(() => ({
  /** @type {{ stream: MediaStream, timer: ReturnType<typeof setTimeout> | null } | null} */
  running: null,
}));

/** The formats of BOX_FORMATS this browser decodes; empty without BarcodeDetector. */
async function boxFormats() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) return [];
  // No catch: a failing query leaves the button hidden all the same, and the error reaches error-capture.
  const supported = await window.BarcodeDetector.getSupportedFormats();
  return BOX_FORMATS.filter(f => supported.includes(f));
}

function stopScan() {
  if (!barcodeScanState.running) return;
  if (barcodeScanState.running.timer) clearTimeout(barcodeScanState.running.timer);
  for (const track of barcodeScanState.running.stream.getTracks()) track.stop();
  barcodeScanState.running = null;
  const video = /** @type {HTMLVideoElement} */ (/** @type {unknown} */ (G('add-scan-video')));
  video.srcObject = null;
  G('add-scan-box').hidden = true;
}

/**
 * The number the server resolves for the code goes into the field; the 'input' event resets an earlier
 * "unknown number" confirmation exactly as typing would.
 * @param {string} code
 */
async function takeCode(code) {
  const d = await api('GET', `/v2/sets/barcode/${encodeURIComponent(code)}`);
  if (!d?.success || !d.set_number) {
    toast(tRaw('gallery.add.scan_unknown', { code }), 'error');
    return;
  }
  const field = G('add-num');
  field.value = d.set_number;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
  if (d.uncertain) toast(tRaw('gallery.add.scan_uncertain', { num: d.set_number }), 'info');
}

/** @param {string[]} formats */
async function startScan(formats) {
  if (barcodeScanState.running) return;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch (_) {
    toast(tRaw('gallery.add.scan_no_camera'), 'error');
    return;
  }
  barcodeScanState.running = { stream, timer: null };
  const video = /** @type {HTMLVideoElement} */ (/** @type {unknown} */ (G('add-scan-video')));
  video.srcObject = stream;
  G('add-scan-box').hidden = false;
  await background(video.play(), 'barcode-scan:play');
  const detector = new window.BarcodeDetector({ formats });
  const tick = async () => {
    if (!barcodeScanState.running) return;
    const codes = await detector.detect(video).catch(() => []);
    if (!barcodeScanState.running) return;
    const code = codes.find(c => c.rawValue)?.rawValue;
    if (code) {
      stopScan();
      await takeCode(code);
      return;
    }
    barcodeScanState.running.timer = setTimeout(tick, SCAN_INTERVAL_MS);
  };
  tick();
}

/** Shows the scan button only where the browser can read box codes. */
export async function initBarcodeScan() {
  const button = G('btn-add-scan');
  if (!button) return;
  const formats = await boxFormats();
  if (!formats.length) return;
  button.hidden = false;
  button.onclick = () => startScan(formats);
  G('btn-add-scan-stop').onclick = stopScan;
  // Closing the dialog resets the form: the camera must not keep running behind it.
  G('add-num').form?.addEventListener('reset', stopScan);
}

initBarcodeScan();
