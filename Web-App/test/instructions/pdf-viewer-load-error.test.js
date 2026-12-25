/**
 * When PDF.js gets an HTTP error for the file, the viewer says in German what it means,
 * instead of PDF.js's “Unexpected server response (500) while retrieving PDF …”.
 *
 * Counter-check (seen red on 05.12.2026): the `catch` in openPdfViewer (pdfviewer.js) again
 * shows `${tText('pdf.error')}: ${e.message}` → red: all three cases (the English PDF.js
 * sentence appears, the German text is missing).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { moduleWindow } = require('../helpers/bundle');
const { sleep } = require('../helpers/time');

/** The real viewer; PDF.js rejects like its ResponseException (message, status).
 * @param {number} status
 */
async function shownFor(status) {
  const w = moduleWindow(
    { viewer: 'generic/pdfviewer.js' },
    {
      html: `<!doctype html><html><body><div id="pdf-viewer-modal" style="display:none">
      <div id="pdf-viewer-title"></div><button id="pdf-viewer-zoom-out"></button>
      <button id="pdf-viewer-zoom">100%</button><button id="pdf-viewer-zoom-in"></button>
      <a id="pdf-viewer-download" download href="#"></a>
      <div id="pdf-viewer-loading"></div><div id="pdf-viewer-pages"></div></div></body></html>`,
      // The users read German; jsdom would otherwise pick English from its navigator.
      before: w => w.localStorage.setItem('bim_lang', 'de'),
    },
  );
  const url = '/data/instructions/7824-1_brickinstructions.pdf';
  w.pdfjsLib = {
    getDocument: () => {
      const e = Object.assign(new Error(`Unexpected server response (${status}) while retrieving PDF "${url}".`), {
        status,
      });
      return { promise: Promise.reject(e) };
    },
  };
  await w.__modules.viewer.openPdfViewer(url, 'Anleitung');
  await sleep(10);
  return w.document.getElementById('pdf-viewer-loading').textContent;
}

test('the PDF viewer explains HTTP errors in German', async t => {
  await t.test('404: the file is missing or unreadable, “Anleitungen neu laden” helps', async () => {
    const text = await shownFor(404);
    assert.match(text, /nicht vorhanden oder nicht lesbar/);
    assert.match(text, /Anleitungen neu laden/);
    assert.doesNotMatch(text, /Unexpected server response/);
  });

  await t.test('500: the server could not deliver it, with the number', async () => {
    const text = await shownFor(500);
    assert.match(text, /Der Server konnte die Datei nicht liefern \(Fehler 500\)/);
    assert.doesNotMatch(text, /Unexpected server response/);
  });

  await t.test('503 counts as a server error as well', async () => {
    assert.match(await shownFor(503), /Fehler 503/);
  });
});
