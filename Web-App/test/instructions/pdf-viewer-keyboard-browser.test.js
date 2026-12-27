/**
 * The PDF viewer in real Chrome: the pages take the focus, PageDown scrolls, and every page is called “page n of m”.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  #pdf-viewer-pages without tabindex → red: “PDF viewer” (focus not
 *      in the pages, scrollTop 0)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { AXE_RUN } = require('../helpers/layout-measurement');
/** @param {import('../helpers/app-browser').App['b']} b @param {{ key: string; code: string; windowsVirtualKeyCode: number; }} t */
const taste = async (b, t) => {
  await b.tab('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...t });
  await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...t });
};
/** @param {string} sel @param {string} name @param {string} kind @param {string} content */
const file = (sel, name, kind, content) => `(() => { const f = document.querySelector(${JSON.stringify(sel)});
  const dt = new DataTransfer(); dt.items.add(new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(kind)} }));
  f.files = dt.files; f.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`;
const PDF =
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R 4 0 R]/Count 2>>endobj\n' +
  '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj\n4 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj\n' +
  'trailer<</Root 1 0 R>>\n%%EOF\n';

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

/** @param {import('node:test').TestContext} _t @param {import('../helpers/app-browser').App} a */
async function pdfViewer(_t, a) {
  const { b, until } = a;
  await b.evaluate(
    `document.querySelector('.ntab[data-tab="gallery"]').click(); document.querySelector('#gallery [data-click="openModal"]').click(); true`,
  );
  await until(`!!document.getElementById('instr-file')`, 'Set-Detail');
  await b.evaluate(file('#instr-file', 'anleitung.pdf', 'application/pdf', PDF));
  await until(`!!document.querySelector('#set-modal [data-click="openPdfViewerLink"]')`, 'Instruction uploaded');
  await b.evaluate(`document.querySelector('#set-modal [data-click="openPdfViewerLink"]').click(); true`);
  await until(`document.querySelectorAll('#pdf-viewer-pages [role="img"]').length === 2`, 'two pages');
  await until(`document.activeElement?.id === 'pdf-viewer-pages'`, 'Focus in the pages').catch(() => {});
  const names = await b.evaluate(
    `[...document.querySelectorAll('#pdf-viewer-pages [role="img"]')].map(s => s.getAttribute('aria-label'))`,
  );
  assert.deepEqual(names, ['Seite 1 von 2', 'Seite 2 von 2']);
  assert.ok(await b.evaluate(`document.activeElement?.id === 'pdf-viewer-pages'`), 'Focus not in the pages');
  // A starved Chrome (measured with the CPU slowed 40 times) delivers the key, unprevented and with the focus
  // here, and still drops the scrolling for good in one press of five. A reader presses again, so does the test.
  for (let press = 0; press < 6; press++) {
    await taste(b, { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 });
    const scrolled = until(`document.getElementById('pdf-viewer-pages').scrollTop > 0`, 'scrolling', 30);
    if (
      await scrolled.then(
        () => true,
        () => false,
      )
    )
      break;
  }
  assert.ok(
    await b.evaluate(`document.getElementById('pdf-viewer-pages').scrollTop > 0`),
    `PageDown does not scroll: ${await b.evaluate(`(() => { const p = document.getElementById('pdf-viewer-pages'); return [p.scrollHeight, p.clientHeight, document.activeElement?.id].join(' '); })()`)}`,
  );
  assert.deepEqual(await b.evaluate(AXE_RUN), []);
}

test('PDF viewer', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r17_${process.pid}`, holding: patternHousehold, allDesigns: true });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  // The PDF viewer uploads an instruction; otherwise it would stay for the next account with the same number.
  t.after(() =>
    require('node:fs').rmSync(require('node:path').join(__dirname, '..', '..', 'data', 'uploads', String(a.uid)), {
      recursive: true,
      force: true,
    }),
  );
  await a.settle();
  await a.b.evaluate(`document.querySelector('#setup-modal.open [data-click="setupLater"]')?.click(); true`);
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['PDF viewer', pdfViewer]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
