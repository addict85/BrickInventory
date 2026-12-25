// The camera scan itself, loaded on the first press of the scan button (barcode-scan.js decides
// whether the button shows at all). Only the browser's own BarcodeDetector reads the code.
import { tText } from '../../../i18n.js';
import { api } from '../../generic/api.js';
import { byId, elementById } from '../../generic/dom.js';
import { toast } from '../../generic/messages.js';
import { background } from '../../generic/error-capture.js';
import { viewState } from '../../core/view-state.js';
import { registerTarget } from '../../core/targets.js';

const SCAN_INTERVAL_MS = 200;

const barcodeScanState = viewState(() => ({
  /** @type {{ stream: MediaStream, timer: ReturnType<typeof setTimeout> | null } | null} */
  running: null,
}));

function stopScan() {
  if (!barcodeScanState.running) return;
  if (barcodeScanState.running.timer) clearTimeout(barcodeScanState.running.timer);
  for (const track of barcodeScanState.running.stream.getTracks()) track.stop();
  barcodeScanState.running = null;
  const video = elementById('add-scan-video', HTMLVideoElement);
  if (video) video.srcObject = null;
  byId('add-scan-box').hidden = true;
}

/**
 * The number the server resolves for the code goes into the field; the 'input' event resets an earlier
 * "unknown number" confirmation exactly as typing would.
 * @param {string} code
 */
async function takeCode(code) {
  const d = await api('GET', `/v2/sets/barcode/${encodeURIComponent(code)}`);
  if (!d?.success || !d.set_number) {
    toast(tText('gallery.add.scan_unknown', { code }), 'error');
    return;
  }
  const field = byId('add-num');
  field.value = d.set_number;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
  if (d.uncertain) toast(tText('gallery.add.scan_uncertain', { num: d.set_number }), 'info');
}

/** @param {string[]} formats */
async function startScan(formats) {
  if (barcodeScanState.running) return;
  // Wired here, not at import: loading every part at once (loadAllParts) may come before the dialog.
  byId('btn-add-scan-stop').onclick = stopScan;
  // Closing the dialog resets the form: the camera must not keep running behind it. The same listener twice
  // is added once.
  byId('add-num').form?.addEventListener('reset', stopScan);
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch (_) {
    toast(tText('gallery.add.scan_no_camera'), 'error');
    return;
  }
  barcodeScanState.running = { stream, timer: null };
  const video = elementById('add-scan-video', HTMLVideoElement);
  if (!video) return;
  video.srcObject = stream;
  byId('add-scan-box').hidden = false;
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

registerTarget({ barcodeScan: startScan });
