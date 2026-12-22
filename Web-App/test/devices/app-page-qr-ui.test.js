/**
 * The QR area of the app page takes room only once it holds a code, on the real bundle in jsdom with styles.css.
 *
 * Counter-checks (measured 02.11.2026, each on its own):
 *   A  #qr-code:empty rule removed → red: “QR area …”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { openUi, viewMounted } = require('../helpers/ui');

const STYLE = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'styles.css'), 'utf8');
const withStyle = (/** @type {import('../helpers/ui').UiWindow} */ w) =>
  w.document.addEventListener('DOMContentLoaded', () => {
    const s = w.document.createElement('style');
    s.textContent = STYLE;
    w.document.head.append(s);
  });

test('QR area only with a code', async () => {
  const o = await openUi({}, { before: withStyle });
  try {
    await viewMounted(o.w, 'app');
    const f = o.d.getElementById('qr-code');
    assert.equal(o.w.getComputedStyle(f).display, 'none');
    f.innerHTML = '<canvas></canvas>';
    assert.notEqual(o.w.getComputedStyle(f).display, 'none');
  } finally {
    o.w.close();
  }
});
