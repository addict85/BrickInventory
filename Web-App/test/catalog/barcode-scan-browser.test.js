/**
 * Barcode scan in the add-set dialog, in Chrome on the real app: the button only shows where the
 * browser's BarcodeDetector reads box codes, and a scanned code fills the set number field via the
 * server's barcode lookup. Camera and detector are stubs injected before the page's own scripts run.
 *
 * Counter-checks (measured 29.11.2026, each on its own):
 *   A  `hidden` removed from #btn-add-scan in index.html → red: “without BarcodeDetector the button
 *      stays hidden” and “only QR support: the button stays hidden”
 *   B  the BOX_FORMATS filter in boxFormats() replaced by `return supported` → red: “only QR
 *      support: the button stays hidden” and “a scanned code fills …” (detector asked for QR too)
 *   C  in takeCode() `field.value = d.set_number` replaced by `field.value = code` → red: “a scanned
 *      code fills the set number” (the raw EAN stands in the field)
 *   D  the track loop in stopScan() removed → red: “a scanned code fills …” (camera still live)
 * Counter-check (each alone):
 *   E  initBarcodeScan() without setting #add-scan-missing → red: “without BarcodeDetector the
 *      button stays hidden and a hint says where scanning works”
 *   F  `|| !touchDevice()` dropped in initBarcodeScan() → red: “at a desk without BarcodeDetector no
 *      hint” (the phone hint stands in the desktop dialog)
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');

const EAN = '5702016370157';

/** Stubs for the next page load: a detector with the given formats, a camera from a canvas and, with
 * `coarse`, a touch screen as the only pointer.
 * @param {string[] | null} formats
 */
const stubs = (formats, coarse = false) => `(() => {
  if (${JSON.stringify(coarse)}) {
    const own = window.matchMedia.bind(window);
    window.matchMedia = q => {
      const m = own(q);
      if (/pointer:\\s*coarse/.test(q)) Object.defineProperty(m, 'matches', { value: true });
      return m;
    };
  }
  if (${JSON.stringify(formats)} === null) { delete window.BarcodeDetector; return; }
  let calls = 0;
  window.BarcodeDetector = class {
    constructor(o) { window.__scanFormats = o.formats; }
    static async getSupportedFormats() { return ${JSON.stringify(formats)}; }
    // The first frame holds no code: the loop has to look again.
    async detect() { return ++calls < 2 ? [] : [{ rawValue: '${EAN}', format: 'ean_13' }]; }
  };
  const camera = async () => {
    const c = document.createElement('canvas');
    c.width = c.height = 16;
    c.getContext('2d').fillRect(0, 0, 16, 16);
    window.__scanStream = c.captureStream(5);
    return window.__scanStream;
  };
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = camera;
  else Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: camera } });
})()`;

test('barcode scan in the add-set dialog', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `scan_${process.pid}`,
    intercept: [
      {
        pattern: '*/api/v2/sets/barcode/*',
        contains: `/api/v2/sets/barcode/${EAN}`,
        response: { success: true, set_number: '75192-1', name: 'Millennium Falcon', uncertain: false },
      },
    ],
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  /** @type {string | null} */
  let script = null;
  /** Reload with the stubs in place; the session cookie keeps the login.
   * @param {string[] | null} formats
   */
  const reloadWith = async (formats, coarse = false) => {
    if (script) await b.tab('Page.removeScriptToEvaluateOnNewDocument', { identifier: script });
    script = (await b.tab('Page.addScriptToEvaluateOnNewDocument', { source: stubs(formats, coarse) })).identifier;
    await b.tab('Page.reload', {});
    await until(
      `document.readyState === 'complete' && getComputedStyle(document.getElementById('app')).display !== 'none'`,
      'app after reload',
      300,
    );
    // The add-set dialog joins the page with its first opening (views on demand).
    await until(`!!document.querySelector('[data-click="openCapture"][data-arg="set"]')`, 'add button');
    await settle();
    await b.evaluate(`document.querySelector('[data-click="openCapture"][data-arg="set"]').click(); true`);
    await until(`document.getElementById('add-set-modal').classList.contains('open')`, 'add-set dialog open');
    await until(`typeof document.getElementById('btn-add')?.onclick === 'function'`, 'add-set dialog bound');
  };
  const buttonShown = `(() => { const el = document.getElementById('btn-add-scan');
    return !el.hidden && el.getBoundingClientRect().width > 0; })()`;

  const hintShown = `document.getElementById('add-scan-missing').checkVisibility()`;
  await t.test('without BarcodeDetector the button stays hidden and a hint says where scanning works', async () => {
    await reloadWith(null, true);
    assert.equal(await b.evaluate(`'BarcodeDetector' in window`), false, 'Precondition: no detector');
    assert.equal(await b.evaluate(buttonShown), false);
    await until(hintShown, 'hint shown');
  });

  await t.test('at a desk without BarcodeDetector no hint', async () => {
    await reloadWith(null);
    assert.equal(await b.evaluate(`matchMedia('(pointer: coarse)').matches`), false, 'Precondition: mouse');
    await settle();
    assert.equal(await b.evaluate(buttonShown), false);
    assert.equal(await b.evaluate(hintShown), false, 'the phone hint stands in the desktop dialog');
  });

  await t.test('only QR support: the button stays hidden', async () => {
    await reloadWith(['qr_code', 'code_128']);
    assert.equal(await b.evaluate(buttonShown), false);
  });

  await t.test('a scanned code fills the set number', async () => {
    await reloadWith(['qr_code', 'ean_13', 'upc_a']);
    await until(buttonShown, 'scan button shown');
    assert.equal(await b.evaluate(hintShown), false, 'no hint where scanning works');
    await b.evaluate(`document.getElementById('btn-add-scan').click(); true`);
    await until(`document.getElementById('add-num').value !== ''`, 'set number filled');
    const r = await b.evaluate(`({ num: document.getElementById('add-num').value,
      formats: window.__scanFormats,
      live: window.__scanStream.getTracks().filter(k => k.readyState === 'live').length,
      box: document.getElementById('add-scan-box').hidden })`);
    assert.equal(r.num, '75192-1');
    assert.deepEqual(r.formats, ['ean_13', 'upc_a'], 'only the box formats the browser offers');
    assert.equal(r.live, 0, 'the camera is still live after the scan');
    assert.equal(r.box, true, 'the camera preview is still shown');
  });
});
