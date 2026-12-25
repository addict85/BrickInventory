/**
 * In header and tab bar the focus ring of every control stands out at least 3:1 from the background, in
 * all eleven design states, in real Chrome.
 *
 * Counter-checks (measured 05.11.2026, each alone, bundle rebuilt):
 *   A  in noppe.css --focus-header removed → red: “focus ring” (noppe light, header 1.0:1)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp, sleep } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
/** @param {import('../helpers/app-browser').App['b']} b @param {{ key: string; code: string; windowsVirtualKeyCode: number; }} t */
const taste = async (b, t) => {
  await b.tab('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...t });
  await b.tab('Input.dispatchKeyEvent', { type: 'keyUp', ...t });
};

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;

const RING = `(() => {
  const rgba = (s) => { const m = String(s).match(/rgba?\\(([^)]+)\\)/); if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const hell = (f) => 0.2126 * lin(f.r) + 0.7152 * lin(f.g) + 0.0722 * lin(f.b);
  const kontrast = (v, h) => { const [a, b] = [hell(v), hell(h)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
  const reason = (e) => { for (let x = e; x; x = x.parentElement) { const f = rgba(getComputedStyle(x).backgroundColor); if (f && f.a >= 1) return f; } return { r: 255, g: 255, b: 255 }; };
  const findings = [];
  for (const e of document.querySelectorAll('header :is(a,button,summary,select,input), nav:not(.settings-nav) :is(a,button)')) {
    const r = e.getBoundingClientRect(); if (r.width < 1 || !e.checkVisibility()) continue;
    e.focus(); if (!e.matches(':focus-visible')) continue;
    const s = getComputedStyle(e), farbe = rgba(s.outlineColor);
    const wert = s.outlineStyle === 'none' || !farbe ? 0 : kontrast(farbe, reason(e.parentElement));
    if (wert < 3) findings.push((e.id || e.className || e.tagName) + ' ' + wert.toFixed(2) + ':1');
  }
  document.activeElement?.blur(); return findings; })()`;

/** @param {import('node:test').TestContext} _t @param {import('../helpers/app-browser').App} a */
async function fokusring(_t, a) {
  const { b } = a;
  // A real key first: afterwards Chrome shows the ring for focus() too (:focus-visible).
  await taste(b, { key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16 });
  const findings = [];
  for (const design of ['classic', 'brick', 'noppe', 'werkbank', 'farbfaecher', 'hochglanz'])
    for (const dark of [false, true]) {
      if (design === 'werkbank' && !dark) continue;
      await b.evaluate(
        `document.documentElement.setAttribute('data-theme', '${design}'); document.documentElement.toggleAttribute('data-dark', ${dark}); true`,
      );
      await sleep(50);
      for (const f of await b.evaluate(RING)) findings.push(`${design} ${dark ? 'dark' : 'hell'}: ${f}`);
    }
  assert.deepEqual(findings, []);
}

test('focus ring', { concurrency: 1, timeout: 300_000 }, async t => {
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
  const checks = [['focus ring', fokusring]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
