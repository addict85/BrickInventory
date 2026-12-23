/**
 * The collection pages in real Chrome, in the household (patternHousehold): the path names where you are, tiles carry a usable delete symbol only where
 * it belongs and name several purchases, and the day axis of the chart is short.
 *
 * Counter-checks (measured 12.11.2026, each on its own, bundle rebuilt):
 *   A  .delbtn again with font-size var(--fs-1) → red: “path, tiles, axis” (symbol too small)
 *   B  tile trash can again only hidden at (hover:none) and (pointer:coarse)
 *      → red: same place („Papierkorb auf jeder Kachel“)
 *   C  tile without „n Käufe, zuletzt“ → red: same place („Gekauft 02.06.2026“)
 *   D  path removed from #tab-parts → red: same place ('' instead of „Sammlung ›
 *      Teile“)
 *   E  day axis again { day: 'numeric', month: 'short' } → red: same place
 *      („13. Sept. | 27. Sept. …“)
 *   F  `.ca .delbtn{display:none}` in styles.css (13.11.2026) → red: same place
 *      („Symbol zu klein (0 px)“)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');

const CLOSE = `(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  document.querySelectorAll('.ovl.open').forEach(o => o.classList.remove('open')); return true; })()`;
/** @param {string} sel */
const text = sel => `(document.querySelector(${JSON.stringify(sel)})?.textContent || '').replace(/\\s+/g, ' ').trim()`;

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function pathTilesAxis(_t, a) {
  const { b, until, settle } = a;
  await b.evaluate(`document.querySelector('.ntab[data-tab="parts"]').click(); true`);
  // The parts page comes with its part: active first, its markup a moment later.
  await until(
    `document.getElementById('tab-parts').classList.contains('active') && !!document.querySelector('#tab-parts .breadcrumb')`,
    'Teile',
  );
  assert.equal(await b.evaluate(text('#tab-parts .breadcrumb')), 'Sammlung › Teile');
  assert.ok(await b.evaluate(`document.querySelector('#tab-parts .breadcrumb').checkVisibility()`), 'path invisible');
  await b.evaluate(`document.querySelector('#tab-parts .breadcrumb a').click(); true`);
  await until(`document.getElementById('tab-gallery').classList.contains('active')`, 'Pfad führt zur Sammlung');

  await until(`!!document.querySelector('#gallery [data-arg="21318-1"] .tile-date')`, 'Kachel Tree House');
  assert.equal(await b.evaluate(text('#gallery [data-arg="21318-1"] .tile-date')), '2 Käufe, zuletzt 02.06.2026');
  // Trash can: without hovering (Chrome headless reports hover: none, like a touch device) it does not stand on
  // the tile. With a mouse it appears on hover; that cannot be emulated here, so it is shown for
  // size and contrast: symbol ≥ 16 px, in the dark ≥ 3:1 to the surface.
  const basket = `document.querySelector('#gallery [data-arg="21318-1"] .delbtn')`;
  assert.equal(await b.evaluate(`matchMedia('(hover: none)').matches`), true, 'test setup: hover possible');
  assert.equal(await b.evaluate(`${basket}.checkVisibility()`), false, 'trash can on every tile');
  // Show and measure in one step: if the gallery redraws in between (job done,
  // status stream), the second access would be a new, hidden again element with 0 px.
  const width = await b.evaluate(
    `(() => { const k = ${basket}; const c = k.parentElement; c.style.display = 'block'; c.style.opacity = '1';
      return k.querySelector('svg').getBoundingClientRect().width; })()`,
  );
  assert.ok(width >= 16, `icon too small (${width} px)`);
  await b.evaluate(`document.documentElement.toggleAttribute('data-dark', true); true`);
  const contrastMode = await b.evaluate(`(() => { const rgb = s => s.match(/[\\d.]+/g).slice(0, 3).map(Number);
    const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const L = f => 0.2126 * lin(f[0]) + 0.7152 * lin(f[1]) + 0.0722 * lin(f[2]);
    const reason = e => { for (let x = e; x; x = x.parentElement) { const f = getComputedStyle(x).backgroundColor; if (!/rgba\\(.*, 0\\)|transparent/.test(f)) return rgb(f); } return [255, 255, 255]; };
    const k = ${basket}; const [h, d] = [L(rgb(getComputedStyle(k).color)), L(reason(k))].sort((x, y) => y - x); return (h + 0.05) / (d + 0.05); })()`);
  await b.evaluate(
    `document.documentElement.toggleAttribute('data-dark', false); ${basket}.parentElement.removeAttribute('style'); true`,
  );
  assert.ok(contrastMode >= 3, `trash can in the dark ${contrastMode.toFixed(2)}:1`);

  await b.evaluate(`document.querySelector('#gallery [data-click="openModal"][data-arg="10294-1"]').click(); true`);
  await until(`document.querySelectorAll('#m-sparkline-content svg text').length > 3`, 'Diagramm');
  await settle();
  const texts = await b.evaluate(
    `[...document.querySelectorAll('#m-sparkline-content svg text')].map(t => t.textContent.trim())`,
  );
  assert.ok(
    texts.some((/** @type {string} */ t) => /^\d{2}\.\d{2}\.$/.test(t)),
    `no day labels like „13.09.“: ${texts.join(' | ')}`,
  );
  assert.deepEqual(
    texts.filter((/** @type {string} */ t) => /\d\. ?[A-Za-zÄÖÜäöü]/.test(t)),
    [],
    'axis with month names',
  );
}

test('path, tiles, axis', { concurrency: 1, timeout: 300_000 }, async t => {
  const a = await startApp(t, { name: `r19_${process.pid}`, holding: patternHousehold });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App) => Promise<void>][]} */
  const checks = [['path, tiles, axis', pathTilesAxis]];
  for (const [name, fn] of checks) {
    await a.b.evaluate(CLOSE);
    await t.test(name, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a)));
  }
});
