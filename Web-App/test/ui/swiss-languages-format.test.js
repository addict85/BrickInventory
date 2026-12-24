/**
 * French and Italian pages write numbers like the Swiss app (de-CH amounts in every Swiss language),
 * French sets a narrow no-break space before the percent sign, and plurals and month names follow
 * the language, not the number format. Checked on the real format.js and i18n.js in jsdom.
 *
 * Counter-checks (seen red, each alone):
 *   A  percentSpacing() returns the text unchanged → red “French sets the percent sign apart …”
 *   B  locale() returns languageLocale() unchanged (no de-CH for Swiss locales) → red “Swiss French
 *      and Italian write amounts like de-CH” (fr-CH “1’234.50 CHF”) and “French sets the percent
 *      sign apart …” (fr-CH “+16,1 %”)
 *   C  pluralKey() with locale() instead of languageLocale() → red “French counts zero as one”
 *      (“0 sets”: de-CH's rules have no singular for 0)
 *   D  fmtDate() with locale() instead of languageLocale() → red “month names in the page language”
 *      (“1. Juni 2026”)
 *   E  start-box.js back to `pct + '%'` for the main number → red “the startup box and the PDF zoom …”
 *      (“50%”); the sub number alone back to `subPct[1] + '%'` → red there (“42%”)
 *   F  pdfviewer.js back to `Math.round(zoom * 100) + '%'` → red “the startup box and the PDF zoom …”
 * Counter-check (planned, verify in test phase):
 *   G  startupOver() returning before the texts whenever the server is ready, the box shown or not → red
 *      “the startup box and the PDF zoom …” (empty percent)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { moduleWindow } = require('../helpers/bundle');

const LOCALES = path.join(__dirname, '..', '..', 'public', 'locales');

/** @param {string} lang @param {string} browser */
const setLanguage = (lang, browser) => (/** @type {any} */ win) => {
  for (const l of ['fr', 'it']) win.eval(fs.readFileSync(path.join(LOCALES, `${l}.js`), 'utf8'));
  win.localStorage.setItem('bim_lang', lang);
  Object.defineProperty(win.navigator, 'language', { value: browser });
};

/** format.js with the page in `lang` and the browser set to `browser`.
 * @param {string} lang
 * @param {string} browser
 */
function page(lang, browser) {
  const w = moduleWindow(
    { format: 'generic/format.js', i18n: '../i18n.js' },
    {
      before: win => {
        for (const l of ['fr', 'it']) win.eval(fs.readFileSync(path.join(LOCALES, `${l}.js`), 'utf8'));
        win.localStorage.setItem('bim_lang', lang);
        Object.defineProperty(win.navigator, 'language', { value: browser });
      },
    },
  );
  return { ...w.__modules.format, ...w.__modules.i18n, close: () => w.close() };
}

test('French sets the percent sign apart with a narrow no-break space', () => {
  for (const [browser, expected] of [
    ['fr-CH', '+16.1 %'],
    ['fr-FR', '+16,1 %'],
  ]) {
    const p = page('fr', browser);
    try {
      assert.equal(p.fmtPct(16.1), expected, browser);
      assert.equal(p.fmtPct(-4.25, { places: 2 }), expected.startsWith('+16.1') ? '-4.25 %' : '-4,25 %');
    } finally {
      p.close();
    }
  }
  // Only French: Italian and German keep their own form.
  const it = page('it', 'it-CH');
  const de = page('de', 'de-CH');
  try {
    assert.equal(it.fmtPct(16.1), '+16.1%');
    assert.equal(de.fmtPct(16.1), '+16.1%');
  } finally {
    it.close();
    de.close();
  }
});

test('Swiss French and Italian write amounts like de-CH', () => {
  const swiss = page('de', 'de-CH');
  const expected = swiss.fmtN(1234.5, 'CHF');
  swiss.close();
  assert.match(expected, /1.234\.50/, expected);
  for (const [lang, browser] of [
    ['fr', 'fr-CH'],
    ['it', 'it-CH'],
  ]) {
    const p = page(lang, browser);
    try {
      assert.equal(p.locale(), 'de-CH', browser);
      assert.equal(p.languageLocale(), browser);
      assert.equal(p.fmtN(1234.5, 'CHF'), expected, browser);
    } finally {
      p.close();
    }
  }
});

test('French counts zero as one, in its own words', () => {
  const p = page('fr', 'fr-CH');
  try {
    assert.equal(p.counted('common.n_sets', 0), '0 set');
    assert.equal(p.counted('common.n_sets', 2), '2 sets');
    assert.equal(p.tText('common.n_parts', { n: 1, shown: '1' }), '1 pièce');
  } finally {
    p.close();
  }
});

test('month names in the page language', () => {
  /** @type {[string, string, RegExp][]} */
  const cases = [
    ['fr', 'fr-CH', /^1(er)? juin 2026$/],
    ['it', 'it-CH', /^1 giugno 2026$/],
  ];
  for (const [lang, browser, expected] of cases) {
    const p = page(lang, browser);
    try {
      assert.match(p.fmtDate('2026-06-01', 'lang'), expected, lang);
    } finally {
      p.close();
    }
  }
});

test('the startup box and the PDF zoom write percent like fmtPct', async () => {
  let polls = 0;
  const startup = moduleWindow(
    { startBox: 'components/start-box.js' },
    {
      html: `<!doctype html><body><div id="startup-screen" hidden><span id="startup-step"></span>
        <div id="startup-bar"></div><span id="startup-pct"></span><div id="startup-sub-label" hidden></div>
        <div id="startup-sub-wrap" hidden><div id="startup-sub-bar"></div><span id="startup-sub"></span>
        <span id="startup-sub-pct"></span></div></div></body>`,
      before: setLanguage('fr', 'fr-CH'),
      // Still starting at the first poll, so the box shows (a box never shown writes nothing).
      fetch: () => {
        polls++;
        return { ready: polls > 1, progress: 1, total: 2, step_parts: [], sub: '42%' };
      },
    },
  );
  try {
    await startup.__modules.startBox.waitForStartup();
    const d = startup.document;
    assert.equal(d.getElementById('startup-pct').textContent, '50\u202f%');
    assert.equal(d.getElementById('startup-sub-pct').textContent, '42\u202f%');
    assert.equal(d.getElementById('startup-sub-bar').style.width, '42%');
  } finally {
    startup.close();
  }
  const viewer = moduleWindow(
    { viewer: 'generic/pdfviewer.js', registry: 'core/registry.js' },
    {
      html: '<!doctype html><body><button id="pdf-viewer-zoom">100%</button><div id="pdf-viewer-pages"></div></body>',
      before: setLanguage('fr', 'fr-CH'),
    },
  );
  try {
    viewer.__modules.registry.resolveAction('pdfZoomIn')();
    const zoom = viewer.document.getElementById('pdf-viewer-zoom');
    assert.match(zoom.textContent ?? '', /^\d+\u202f%$/);
    assert.match(zoom.getAttribute('aria-label') ?? '', /^\d+\u202f% – /);
  } finally {
    viewer.close();
  }
});
