/**
 * The own scrollbar (js/generic/scrollbar.js) for mouse users and in contrast mode, measured in Chrome.
 * It stays because the owner asked for an own bar and it scrolls the page (no scroll box); the
 * check records that it is visible and usable while doing so.
 *
 * Counter-checks (measured 08.11.2026, each on its own):
 *   A  the thumb in styles.css again `background:var(--s400)` → red: “thumb stands out in every
 *      design (3:1)” (classic light 2.45:1, brick light 1.72:1)
 *   B  the forced-colors rules removed in styles.css (hiding the browser bar unconditional
 *      again) → red: “contrast mode: the browser's bar stays” (own build visible,
 *      browser bar 0 px)
 *   C  the `mousedown` listening removed in scrollbar.js → red: “dragging the thumb scrolls the page”
 *
 * Without Chrome (CHROME_BIN, google-chrome, chromium) it is skipped.
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { holdsSet } = require('../helpers/inventory');

const DESIGNS = ['classic', 'brick', 'werkbank', 'farbfaecher', 'noppe', 'hochglanz'];

test('scrollbars: visible and usable', { concurrency: 1, timeout: 300_000 }, async t => {
  const app = await startApp(t, {
    name: `scrollbalken_${process.pid}`,
    allDesigns: true,
    // Enough tiles that the page is taller than the window.
    holding: async (db, uid) => {
      for (let i = 0; i < 40; i++) await holdsSet(db, uid, `${10000 + i}-1`, 1, { price: 10 });
    },
  });
  if (app.reason) {
    t.skip(app.reason);
    return;
  }
  const { b, until, settle } = app;
  await b.tab('Emulation.setDeviceMetricsOverride', { width: 1280, height: 600, deviceScaleFactor: 1, mobile: false });
  await b.evaluate(
    `(() => { const s = document.createElement('style'); s.textContent = '*{transition:none!important}'; document.head.append(s); return true; })()`,
  );
  await settle();
  await until(
    `document.documentElement.scrollHeight > innerHeight + 500 && getComputedStyle(document.getElementById('app-scrollbar')).display !== 'none'`,
    'Balken sichtbar',
  );

  await t.test('thumb stands out in every design (3:1)', async () => {
    const values = [];
    for (const design of DESIGNS)
      for (const dark of design === 'werkbank' ? [true] : [false, true]) {
        await b.evaluate(
          `document.documentElement.setAttribute('data-theme', '${design}'); document.documentElement.${dark ? `setAttribute('data-dark', '')` : `removeAttribute('data-dark')`}; true`,
        );
        const k = await b.evaluate(`(() => { const f = s => (s.match(/[\\d.]+/g) || []).slice(0, 3).map(Number);
        const l = ([r, g, b]) => { const c = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
        const [x, y] = [l(f(getComputedStyle(document.getElementById('app-scrollbar-thumb')).backgroundColor)),
                        l(f(getComputedStyle(document.body).backgroundColor))].sort((p, q) => q - p);
        return Math.round((x + 0.05) / (y + 0.05) * 100) / 100; })()`);
        values.push({ design: `${design} ${dark ? 'dark' : 'hell'}`, kontrast: k });
      }
    await b.evaluate(
      `document.documentElement.setAttribute('data-theme', 'classic'); document.documentElement.removeAttribute('data-dark'); true`,
    );
    assert.equal(values.length, 11);
    assert.deepEqual(
      values.filter(w => w.kontrast < 3),
      [],
      'thumb too pale against the page background',
    );
  });

  await t.test('dragging the thumb scrolls the page', async () => {
    await b.evaluate(`scrollTo(0, 0); true`);
    const g =
      await b.evaluate(`(() => { const r = document.getElementById('app-scrollbar-thumb').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    /** @param {string} type @param {number} y */
    const mouse = (type, y) =>
      b.tab('Input.dispatchMouseEvent', {
        type,
        x: g.x,
        y,
        button: 'left',
        buttons: type === 'mouseReleased' ? 0 : 1,
        clickCount: 1,
      });
    await mouse('mouseMoved', g.y);
    await mouse('mousePressed', g.y);
    await mouse('mouseMoved', g.y + 150);
    const during = await b.evaluate(
      `({ y: scrollY, zieht: document.getElementById('app-scrollbar').classList.contains('dragging') })`,
    );
    await mouse('mouseReleased', g.y + 150);
    const afterwards =
      await b.evaluate(`({ zieht: document.getElementById('app-scrollbar').classList.contains('dragging'),
      label: getComputedStyle(document.getElementById('app-scrollbar-label')).display })`);
    assert.ok(during.y > 300, `page scrolled by only ${during.y} px`);
    assert.equal(during.zieht, true);
    assert.equal(afterwards.zieht, false, 'the bar stays in the dragging state');
    assert.equal(afterwards.label, 'none', 'the label stays after releasing');
  });

  await t.test("contrast mode: the browser's bar stays", async () => {
    const state = () =>
      b.evaluate(`({ own: getComputedStyle(document.getElementById('app-scrollbar')).display,
      browserBar: innerWidth - document.documentElement.clientWidth })`);
    const normal = await state();
    assert.equal(normal.own, 'block', 'precondition: the custom scrollbar is there');
    assert.equal(normal.browserBar, 0, "precondition: the browser's bar is hidden");
    await b.tab('Emulation.setEmulatedMedia', {
      features: [
        { name: 'forced-colors', value: 'active' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    });
    await until(
      `getComputedStyle(document.getElementById('app-scrollbar')).display === 'none'`,
      'Eigenbau im Kontrastmodus weg',
    );
    const kontrast = await state();
    await b.tab('Emulation.setEmulatedMedia', {
      features: [
        { name: 'forced-colors', value: 'none' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    });
    assert.equal(kontrast.own, 'none', 'the custom scrollbar stays visible although the system sets the colours');
    assert.ok(kontrast.browserBar > 0, `the browser's bar is missing (${kontrast.browserBar} px)`);
  });
});
