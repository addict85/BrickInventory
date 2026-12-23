/**
 * The CSP as delivered holds for the real app in Chrome: from the first script on, every
 * `securitypolicyviolation` of the page is recorded while the collection loads, a set detail opens and an
 * uploaded instruction shows in the PDF viewer (PDF.js with its worker). None may occur, and the
 * policy itself carries neither `blob:` for workers nor for images.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  `img-src 'self'` without `data:` in startup/app.ts → red: “no CSP violation …” (the SVG masks of
 *      styles.css)
 * Counter-checks (planned, verify in test phase):
 *   A  in js/pdfjs-boot.js the worker built from a blob: address (fetch the file, new Blob, createObjectURL)
 *      → red: “no CSP violation …” (worker-src) and the PDF does not render
 *   C  `worker-src 'self' blob:` back in startup/app.ts → red: “the policy names no blob: …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternCollection } = require('../helpers/inventory');

const RECORD = `window.__csp = [];
  document.addEventListener('securitypolicyviolation', e => {
    window.__csp.push([e.effectiveDirective, e.blockedURI, e.sourceFile, e.lineNumber].join(' '));
  });`;

const PDF =
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';

/** @param {string} sel @param {string} name @param {string} kind @param {string} content */
const file = (sel, name, kind, content) => `(() => { const f = document.querySelector(${JSON.stringify(sel)});
  const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(kind)} }));
  f.files = dt.files; f.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;

test('CSP violations in the real app', { timeout: 180_000 }, async t => {
  const app = await startApp(t, { name: `cspv_${process.pid}`, holding: patternCollection });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle, port } = app;

  await t.test('the policy names no blob: for workers or images', async () => {
    const csp = (await fetch(`http://127.0.0.1:${port}/`)).headers.get('content-security-policy') ?? '';
    assert.match(csp, /(^|; )worker-src 'self'(;|$)/, csp);
    assert.match(csp, /(^|; )img-src 'self' data:(;|$)/, csp);
    assert.doesNotMatch(csp, /blob:/, csp);
  });

  await t.test('no CSP violation from start to an open PDF', async () => {
    await b.tab('Page.addScriptToEvaluateOnNewDocument', { source: RECORD });
    await b.tab('Page.reload');
    await until(`Array.isArray(window.__csp) && document.querySelectorAll('#gallery .sc').length > 0`, 'collection');
    await settle(10_000);
    await b.evaluate(`document.querySelector('#gallery [data-click="openModal"]').click(); true`);
    await until(`!!document.getElementById('instr-file')`, 'set detail');
    await b.evaluate(file('#instr-file', 'anleitung.pdf', 'application/pdf', PDF));
    await until(`!!document.querySelector('#set-modal [data-click="openPdfViewerLink"]')`, 'instruction uploaded');
    await b.evaluate(`document.querySelector('#set-modal [data-click="openPdfViewerLink"]').click(); true`);
    await until(`document.querySelectorAll('#pdf-viewer-pages [role="img"]').length === 1`, 'the page drawn', 200);
    await until(`!!document.querySelector('#pdf-viewer-pages canvas')`, 'canvas of the page', 100);
    await settle(5000);
    assert.equal(await b.evaluate('!!window.pdfjsLib'), true, 'PDF.js loaded');
    assert.deepEqual(await b.evaluate('window.__csp'), []);
  });
});
