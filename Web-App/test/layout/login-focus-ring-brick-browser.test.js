/**
 * Brick theme login: a focused field shows a ring of at least 2px with 3:1
 * against the card — light and dark — measured with the real stylesheets.
 *
 * Counter-check: `outline:none` back into `.lcard input:focus` in
 * themes/brick.css → red: „Fokusring brick hell: 0px none“ (both modes).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { chrome } = require('../helpers/app-browser');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const STYLES = ['vendor/fonts/fonts.css', 'tokens.css', 'styles.css', 'themes/brick.css'];

function testPage() {
  const css = STYLES.map(s => `<link rel="stylesheet" href="file://${path.join(PUBLIC, s)}">`).join('\n');
  return `<!doctype html><html lang="de"><head><meta charset="utf-8">${css}
<style>*{transition:none!important}</style></head><body>
<section data-theme="brick"><div class="lcard" data-mode="brick hell"><input type="email" aria-label="E-Mail"></div></section>
<section data-theme="brick" data-dark><div class="lcard" data-mode="brick dunkel"><input type="email" aria-label="E-Mail"></div></section>
<pre id="result"></pre>
<script>
function rgb(s){ return (s.match(/[\\d.]+/g)||[]).slice(0,3).map(Number); }
function lum([r,g,b]){ const f=c=>{c/=255;return c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4)}; return .2126*f(r)+.7152*f(g)+.0722*f(b); }
window.addEventListener('load', () => {
  const ring = [...document.querySelectorAll('[data-mode]')].map(card => {
    const input = card.querySelector('input'); input.focus();
    const cs = getComputedStyle(input);
    const a = lum(rgb(cs.outlineColor)), b = lum(rgb(getComputedStyle(card).backgroundColor));
    return { name: card.dataset.mode, width: parseFloat(cs.outlineWidth), style: cs.outlineStyle,
             ratio: Math.round(((Math.max(a,b)+.05)/(Math.min(a,b)+.05))*100)/100 };
  });
  document.getElementById('result').textContent = 'RESULT' + JSON.stringify(ring) + 'END';
});
</script></body></html>`;
}

test('brick login: focused field keeps a visible ring', t => {
  const bin = chrome();
  if (!bin) {
    t.skip('no Chrome found');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-ring-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'page.html');
  fs.writeFileSync(file, testPage());
  const dom = execFileSync(
    bin,
    [
      '--headless',
      '--no-sandbox',
      '--disable-gpu',
      '--allow-file-access-from-files',
      '--window-size=1200,800',
      '--virtual-time-budget=3000',
      '--dump-dom',
      `file://${file}`,
    ],
    { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'ignore'] },
  );
  const m = /RESULT(.*?)END/s.exec(dom);
  assert.ok(m, 'The test page wrote no result');
  const ring = JSON.parse((m[1] ?? '').replace(/&quot;/g, '"'));
  assert.equal(ring.length, 2);
  for (const r of ring) {
    assert.ok(r.style !== 'none' && r.width >= 2, `Fokusring ${r.name}: ${r.width}px ${r.style}`);
    assert.ok(r.ratio >= 3, `Fokusring ${r.name}: only ${r.ratio}:1 against the card`);
  }
});
