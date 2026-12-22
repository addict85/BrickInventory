/**
 * PDF.js loads only with the first PDF, not at the start, in Chrome with a real server.
 *
 * Counter-checks (measured 12.11.2026, each on its own, bundle rebuilt):
 *   A  <template id="pdfjs-source"> again as <script type="module"> → red:
 *      “PDF.js only with the first PDF” (pdf.min.mjs already at the start)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');
const { emptyOverview } = require('../helpers/overview');

const PDF =
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
const EMPTY = {
  success: true,
  currency: 'EUR',
  value_total: 0,
  sets: /** @type {unknown[]} */ ([]),
  parts: /** @type {unknown[]} */ ([]),
  figs: /** @type {unknown[]} */ ([]),
  total: 0,
};
/** @param {string} part */
const loaded =
  part => `performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes(${JSON.stringify(part)}))
  .map(n => new URL(n).pathname)`;

test('PDF.js', { timeout: 300_000 }, async t => {
  const a = await startApp(t, {
    name: `uxr_${process.pid}`,
    holding: patternCollection,
    intercept: [
      { pattern: '*finance/*valuation*', contains: '/finance/valuation', response: { ...EMPTY, totals: {} } },
      { pattern: '*finance/*valuation*', contains: '/finance/parts-valuation', response: EMPTY },
      { pattern: '*finance/*valuation*', contains: '/finance/minifigs-valuation', response: EMPTY },
      // The overview brings the valued parts and figures along (pieces=1); empty like the valuations.
      {
        pattern: '*finance/overview*',
        contains: '/finance/overview',
        response: { ...emptyOverview(), pieces: { parts: [], figs: [] } },
      },
    ],
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  const { b, until, settle } = a;
  t.after(() =>
    fs.rmSync(path.join(__dirname, '..', '..', 'data', 'uploads', String(a.uid)), { recursive: true, force: true }),
  );
  await settle();
  await b.evaluate(`document.querySelector('#setup-modal.open [data-click="setupLater"]')?.click(); true`);

  await t.test('PDF.js only with the first PDF', async () => {
    assert.deepEqual(await b.evaluate(loaded('/vendor/pdfjs/')), [], 'loaded at start');
    await b.evaluate(
      `document.querySelector('.ntab[data-tab="gallery"]').click(); document.querySelector('#gallery [data-click="openModal"]').click(); true`,
    );
    await until(`!!document.getElementById('instr-file')`, 'Set-Detail');
    await b.evaluate(`(() => { const f = document.getElementById('instr-file');
      const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(PDF)}], 'anleitung.pdf', { type: 'application/pdf' }));
      f.files = dt.files; f.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await until(`!!document.querySelector('#set-modal [data-click="openPdfViewerLink"]')`, 'Anleitung hochgeladen');
    await b.evaluate(`document.querySelector('#set-modal [data-click="openPdfViewerLink"]').click(); true`);
    await until(`document.querySelectorAll('#pdf-viewer-pages [role="img"]').length === 1`, 'Seite gezeichnet', 200);
    assert.deepEqual((await b.evaluate(loaded('/vendor/pdfjs/pdf.min.mjs'))).length, 1);
    await b.evaluate(`document.querySelector('#pdf-viewer-modal [data-click="closePdfViewer"]')?.click();
      document.querySelector('#set-modal [data-click="closeModal"]')?.click(); true`);
  });
});
