/**
 * Large font, narrow screens and the page around the views, in real Chrome in the household with a
 * sub-account: Brick at 320 px, the add form and the set detail at 200 % font, the offline band, the value
 * line's color, the page language, the finances error and the empty collection on the phone.
 *
 * Counter-checks (each alone, bundle rebuilt; measured 14.11.2026 in the former
 * keyboard-filter-large-font-browser.test.js, M again 14.12.2026 here; C names the one subtest that
 * provokes the server error):
 *   C  loadFinance shows the error in #fin-tbl again → red: “finances on a server error” (no error at the top)
 *   I  Brick .ntab back to 6px 2px → red: “Brick bei 320 px” (tabs two lines); #app back to 16 px margin →
 *      red: same place (collection choice in two rows); .hint-close back in the flow → red: same place (× own line)
 *   K  .price-with-currency without flex-wrap → red: “large font: add set” (price field 95 px)
 *   L  without @container ovl → red: “large font: set detail” (250 px content)
 *   M  rb-hint visible offline again → red: “offline band alone”
 *   N  --chart-value back to var(--chart-new) → red: “value line in the color of the amounts” (hochglanz blue)
 *   Q  (08.12.) the second button of the empty collection removed (set-cards.js) → red: “empty collection
 *      on the phone” (no import button of its own)
 *   R  (planned, verify in test phase) the phone rule hiding the collection's h1 restored (opacity 0) → red:
 *      “empty collection on the phone” (title invisible)
 *
 * The date field formats by the browser's language, not by `lang`; what is checked is only that the page
 * sets its language correctly.
 *
 * Skipped without Chrome (CHROME_BIN, google-chrome, chromium).
 * Prerequisite: test DB via TEST_DATABASE_URL.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { startApp } = require('../helpers/app-browser');
const { patternHousehold } = require('../helpers/inventory');
const { text, CLOSE, size, go } = require('../helpers/browser-steps');

const addOpenSet = `(() => { document.querySelector('#tab-gallery [data-click="openCapture"][data-arg="set"]').click(); return true; })()`;

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function brick320(_t, a) {
  const { b, until } = a;
  const previous = await b.evaluate(`document.documentElement.getAttribute('data-theme')`);
  await b.evaluate(`(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('bim_rb_hint_dismissed')) localStorage.removeItem(k);
    document.documentElement.setAttribute('data-theme', 'brick'); return true; })()`);
  await size(b, 320, true);
  try {
    await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
    await until(`document.getElementById('rb-hint').checkVisibility()`, 'Rebrickable-Hinweis');
    const m =
      await b.evaluate(`(() => { const l = document.querySelector('nav .ntab.group-active .tab-label, nav .ntab.active .tab-label');
      const r = s => document.querySelector(s).getBoundingClientRect();
      return { lines: Math.round(l.getBoundingClientRect().height / parseFloat(getComputedStyle(l).lineHeight)),
        rows: new Set([...document.querySelectorAll('#tab-gallery .collection-choice button')].map(k => Math.round(k.getBoundingClientRect().top))).size,
        closed: r('#rb-hint .hint-close').top, button: r('#rb-hint .btn.btn-primary').top, band: r('#rb-hint').height,
        breit: document.documentElement.scrollWidth }; })()`);
    assert.equal(m.lines, 1, `aktiver Reiter bricht um: ${JSON.stringify(m)}`);
    assert.equal(m.rows, 1, `Sammlungswahl zweireihig: ${JSON.stringify(m)}`);
    assert.ok(Math.abs(m.closed - m.button) < 2 && m.band < 70, `× in its own row: ${JSON.stringify(m)}`);
    assert.ok(m.breit <= 320, `Page wider than the window: ${m.breit}`);
  } finally {
    await b.evaluate(
      `document.documentElement.setAttribute('data-theme', ${JSON.stringify(previous || 'classic')}); true`,
    );
    await size(b, 1280, false);
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function addLargeFont(_t, a) {
  const { b, until } = a;
  await size(b, 320, true);
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  try {
    await b.evaluate(`document.documentElement.style.fontSize = '32px'; true`);
    await b.evaluate(addOpenSet);
    await until(`document.getElementById('add-set-modal').classList.contains('open')`, 'Dialog');
    await a.settle(1000);
    const m = await b.evaluate(`(() => { const r = id => document.getElementById(id).getBoundingClientRect();
      return { price: r('add-price').width, upper: r('add-price').top, currency: r('add-currency').top }; })()`);
    assert.ok(m.price >= 200, `Preisfeld zu schmal: ${JSON.stringify(m)}`);
    assert.ok(m.currency > m.upper, `Currency not below the price: ${JSON.stringify(m)}`);
  } finally {
    await b.evaluate(`${CLOSE}; document.documentElement.style.fontSize = ''; true`);
    await size(b, 1280, false);
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function largeFontDetail(_t, a) {
  const { b, until } = a;
  await size(b, 320, true, 700);
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc[data-arg="21318-1"]')`, 'Sammlung');
  try {
    await b.evaluate(`document.documentElement.style.fontSize = '32px'; true`);
    await b.evaluate(`document.querySelector('#gallery .sc[data-arg="21318-1"]').click(); true`);
    await until(`!!document.querySelector('#m-sparkline-content svg')`, 'Set-Detail');
    await a.settle(1000);
    const m = await b.evaluate(`(() => { const m = document.querySelector('#set-modal .modal').getBoundingClientRect();
      const k = document.querySelector('#set-modal .mhd').getBoundingClientRect(), f = document.querySelector('#set-modal .mfooter').getBoundingClientRect();
      return { content: Math.round(Math.min(f.top, m.bottom) - k.bottom), modal: Math.round(m.height) }; })()`);
    assert.ok(m.content >= 400, `Header and footer leave too little to the content: ${JSON.stringify(m)}`);
  } finally {
    await b.evaluate(`${CLOSE}; document.documentElement.style.fontSize = ''; true`);
    await size(b, 1280, false);
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function offlineBand(_t, a) {
  const { b, until } = a;
  await size(b, 390, true);
  await b.evaluate(
    `(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('bim_rb_hint_dismissed')) localStorage.removeItem(k); return true; })()`,
  );
  await go(a, '#/sammlung', `!!document.querySelector('#gallery .sc')`, 'Sammlung');
  await b.tab('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
  try {
    await b.evaluate(`document.getElementById('gsort').dispatchEvent(new Event('change')); true`);
    await until(`!document.getElementById('offline-band').hidden`, 'Offline-Band');
    const m = await b.evaluate(`({ rb: document.getElementById('rb-hint').checkVisibility(),
      band: document.getElementById('offline-band').getBoundingClientRect().height })`);
    assert.equal(m.rb, false, 'Rebrickable hint next to the offline band');
    assert.ok(m.band < 60, `Offline-Band ${m.band} px`);
  } finally {
    await b.tab('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await size(b, 1280, false);
  }
  await b.evaluate(`document.getElementById('gsort').dispatchEvent(new Event('change')); true`);
  await until(`document.getElementById('offline-band').hidden`, 'connected again', 300).catch(() => {});
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function valueLine(_t, a) {
  const { b } = a;
  await go(a, '#/finanzen', `!!document.querySelector('#portfolio-chart svg polyline')`, 'Wertdiagramm');
  const previous = await b.evaluate(`document.documentElement.getAttribute('data-theme')`);
  try {
    // Werkbank deliberately draws the line in brass (round 11).
    for (const design of ['classic', 'brick', 'farbfaecher', 'noppe', 'hochglanz']) {
      const m = await b.evaluate(`(() => { document.documentElement.setAttribute('data-theme', '${design}');
        return { line: getComputedStyle(document.querySelector('#portfolio-chart svg polyline')).stroke,
          amount: getComputedStyle(document.getElementById('portfolio-current')).color,
          bar: getComputedStyle(document.querySelector('#fin-sum .fstat.hi')).borderTopColor }; })()`);
      assert.equal(m.line, m.amount, `${design}: value line not in the color of the amounts`);
      if (design === 'noppe' || design === 'hochglanz') assert.equal(m.bar, m.line, `${design}: Marktwert-Leiste`);
    }
  } finally {
    await b.evaluate(
      `document.documentElement.setAttribute('data-theme', ${JSON.stringify(previous || 'classic')}); true`,
    );
  }
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function language(_t, a) {
  const m = await a.b.evaluate(`({ lang: document.documentElement.lang,
    own: document.getElementById('add-date').closest('[lang]')?.tagName })`);
  assert.deepEqual(m, { lang: 'de', own: 'HTML' });
}

/** @param {import('node:test').TestContext} _t
 * @param {import('../helpers/app-browser').App} a
 */
async function financesError(_t, a) {
  const { b, until } = a;
  await size(b, 390, true);
  const { identifier } = await b.tab('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__echt = window.fetch; window.__fehler = true;
      window.fetch = (u, o) => window.__fehler && /finance\\/valuation/.test(String(u))
        ? Promise.resolve(new Response(JSON.stringify({ success: false, error: 'Interner Fehler' }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }))
        : window.__echt(u, o);`,
  });
  try {
    await b.evaluate(`location.hash = '#/finanzen'; window.__alt = true; location.reload(); true`);
    await until(
      `!window.__alt && !!document.querySelector('#portfolio-chart .error-state button, #fin-tbl .error-state button')`,
      'Error',
      300,
    );
    await a.settle();
    const m = await b.evaluate(`(() => { const k = document.querySelector('.tab.active .error-state button');
      return { inBox: !!k?.closest('#portfolio-chart'), lower: k?.getBoundingClientRect().bottom, height: innerHeight,
        karten: document.getElementById('fin-sum').checkVisibility(), strich: [...document.querySelectorAll('#fin-sum .fval')].filter(f => f.checkVisibility() && f.textContent.trim() === '—').length }; })()`);
    assert.ok(m.inBox, `Error not in the chart box: ${JSON.stringify(m)}`);
    assert.ok(m.lower <= m.height, `„Erneut versuchen“ not in the first screen: ${JSON.stringify(m)}`);
    assert.equal(m.karten, false, 'Cards without a number are above the error');
    await b.evaluate(
      `window.__fehler = false; document.querySelector('#portfolio-chart .error-state button').click(); true`,
    );
    await until(
      `document.getElementById('fin-sum').checkVisibility() && /€/.test(${text('#fin-cost-basis')})`,
      'after „Erneut versuchen“',
    );
  } finally {
    await b.tab('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await size(b, 1280, false);
  }
}

/** @param {import('node:test').TestContext} _t @param {number} kid
 * @param {import('../helpers/app-browser').App} a
 */
async function emptyCollection(_t, a, kid) {
  const { b } = a;
  await a.db.run('DELETE FROM set_acquisitions WHERE user_id = ANY($1)', [[a.uid, kid]]);
  await a.db.run('DELETE FROM sets WHERE user_id = ANY($1)', [[a.uid, kid]]);
  await size(b, 390, true);
  try {
    await go(a, '#/finanzen', `document.getElementById('tab-finance').classList.contains('active')`, 'Finanzen');
    await go(a, '#/sammlung', `!!document.querySelector('#gallery .empty p')`, 'leere Sammlung');
    const m =
      await b.evaluate(`(() => { const s = document.querySelector('#tab-gallery .import-menu > summary').getBoundingClientRect();
      const w = document.querySelector('#tab-gallery .collection-choice').getBoundingClientRect();
      const imp = document.querySelector('#gallery .empty [data-click="importInto"]');
      return { text: ${text('#gallery .empty p')}, button: imp?.checkVisibility() ? imp.textContent.trim() : '', right: innerWidth - s.right, upper: s.top - w.top,
        title: document.querySelector('#tab-gallery .ph h1').checkVisibility({ opacityProperty: true }) }; })()`);
    assert.equal(m.title, true, 'the page title is visible on the phone');
    assert.match(m.text, /CSV-Datei/);
    assert.equal(m.button, 'Importieren', 'no import button of its own in the empty state');
    await b.evaluate(`document.querySelector('#gallery .empty [data-click="importInto"]').click(); true`);
    await a.until(
      `document.querySelector('#tab-gallery details.import-menu').open`,
      'import menu from the empty state',
    );
    assert.ok(m.right < 40 && Math.abs(m.upper) < 20, `••• not at the top right: ${JSON.stringify(m)}`);
  } finally {
    await size(b, 1280, false);
  }
}

test('large font, narrow screens and the page frame', { concurrency: 1, timeout: 600_000 }, async t => {
  const name = `r24f_${process.pid}`;
  let kid = 0;
  const a = await startApp(t, {
    name,
    allDesigns: true,
    holding: async (db, uid) => {
      kid = await patternHousehold(db, uid);
      await db.run(`INSERT INTO jobs (type, due_at) VALUES ('exchange_rates', NOW() + interval '6 hours')`);
    },
  });
  if (a.reason) {
    t.skip(a.reason);
    return;
  }
  t.after(() => a.db.run(`DELETE FROM jobs WHERE type = 'exchange_rates' AND status = 'pending'`).catch(() => {}));
  await a.settle();
  /** @type {[string, (t: import('node:test').TestContext, a: import('../helpers/app-browser').App, kid: number) => Promise<void>][]} */
  const checks = [
    ['Brick bei 320 px', brick320],
    ['large font: add set', addLargeFont],
    ['large font: set detail', largeFontDetail],
    ['offline band alone', offlineBand],
    ['value line in the color of the amounts', valueLine],
    ['language of the page', language],
    // Reloads the page and thereby loses the other design stylesheets: after the design checks.
    ['finances on a server error', financesError],
    ['empty collection on the phone', emptyCollection],
  ];
  for (const [title, fn] of checks)
    await t.test(title, () => fn(t, /** @type {import('../helpers/app-browser').App} */ (a), kid));
});
