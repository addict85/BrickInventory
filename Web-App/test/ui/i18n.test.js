/**
 * i18n consistency: German and English must have exactly the same keys
 * (otherwise missing translations only show up in the UI as a raw key),
 * and placeholders ({name}) must match in both languages.
 *
 * Runs without a browser: i18n.js is executed in a sandbox context; the
 * display of the color names on the real bundle in jsdom.
 *
 * Counter-checks (measured 08.11.2026, each alone):
 *   A  in renderColorDropdown `${c.name}` instead of colorName(c.name) → red:
 *      “color names: displayed in German, stored in English”
 *   B  the parts group heading back to `${g.color}` → red: the same check
 *   C  colorName() without `if (LANG !== 'de') return en;` → red: the same
 *      check (English UI)
 *   D  openManDetail with `imgUrl(rawImgSrc, true)` (preview) instead of
 *      imgUrl(fullUrl(…), false) → red: “the purchase price detail dialog …”.
 *      `fullUrl(rawImgSrc)` alone stays green: fullUrl() now routes a
 *      CDN address via the proxy itself (bilder-proxy-oberflaeche D).
 *   E  (30.11.2026) de.js reset.invalid_token back to “Ungültiger Token.” → red: “the German texts the page loads speak plain language, not jargon”
 *   G  (02.12.2026) categoryLabel() returns `label` instead of categoryName(label) → red: “category names: …”
 *      (de); categoryName() without `if (LANG !== 'de') return en;` → red: the same check (en);
 *      `', '` for a comma replaced by `' , '` → red: the same check (de, „Stangen, Leitern …“)
 *   F  (16.11.2026) users.role.user (de) back to “Benutzer” → red: “the roles are called …”; maillink.cancel.ok back to “übrigen Verwalter”, FEHLER.admins_only (de)
 *      back to “Nur für Admins”, settings.admins_only (en) back to “Admins only” → each red: “the roles are called …”
 *   I  partName() without `if (LANG !== 'de') return en;` → red: “part names: …” (en); the tile back to
 *      p.part_name → red: the same check (de)
 *   H  (13.12.2026) loadLang() without the LANGUAGES check and LANG/applyLang without knownLang() → red:
 *      “a stored language outside de/en loads no script” (the script /locales/x"><img….js was added)
 *   J  (02.01.2027) csv.waiting (fr) back to “ …”, or net.offline (de) back to “ – ” → each red: “one dash and one
 *      ellipsis in every text”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, switchTab, waitFor } = require('../helpers/ui');

// Since the split the dictionaries live in public/locales/{de,en}.js —
// index.html only loads the active language, loadLang() fetches the rest.
// The helper joins both so that the check here can stay unchanged.
const { loadTranslations } = require('../helpers/sources');

const PLACEHOLDER = /\{(\w+)\}/g;
/** @param {string} s */
const placeholders = s => [...String(s).matchAll(PLACEHOLDER)].map(m => m[1]).sort();

// Two dashes and two ellipses stood side by side on one page (docs/ui-glossary.md, rules).
test('one dash and one ellipsis in every text', () => {
  const { dictionary } = require('../../scripts/generate/locales');
  for (const lang of ['de', 'en', 'fr', 'it'])
    for (const [key, text] of Object.entries(/** @type {Record<string, string>} */ (dictionary(lang)))) {
      assert.doesNotMatch(text, / – /, `${lang} ${key}: “ — ” in sentences`);
      assert.doesNotMatch(text, /\s…/, `${lang} ${key}: no space before “…”`);
    }
});

test('DE and EN have identical key sets', () => {
  const { de, en } = loadTranslations();
  const deKeys = Object.keys(de).sort();
  const enKeys = Object.keys(en).sort();
  const onlyDe = deKeys.filter(k => !(k in en));
  const onlyEn = enKeys.filter(k => !(k in de));
  assert.deepEqual(onlyDe, [], `Only present in DE: ${onlyDe.join(', ')}`);
  assert.deepEqual(onlyEn, [], `Only present in EN: ${onlyEn.join(', ')}`);
});

test('placeholders match between DE and EN', () => {
  const { de, en } = loadTranslations();
  for (const k of Object.keys(de)) {
    if (!(k in en)) continue; // is reported by the parity test
    assert.deepEqual(
      placeholders(de[k]),
      placeholders(en[k]),
      `Placeholders differ at "${k}": DE=${de[k]}  EN=${en[k]}`,
    );
  }
});

/**
 * The same text in both languages means: not translated.
 */

test('the roles are called Standard and Administrator, also in server error texts', () => {
  const { de, en } = loadTranslations();
  assert.equal(de['users.role.user'], 'Standard');
  assert.equal(de['users.role.admin'], 'Administrator');
  assert.equal(en['users.role.user'], 'Standard');
  assert.equal(en['users.role.admin'], 'Administrator');
  const { ERRORS } = require('../helpers/sources').buildAndRequire()('src/infra/errorTexts.js');
  const { EN } = require('../helpers/sources').buildAndRequire()('src/i18n/errorMessagesEn.js');
  assert.match(ERRORS.last_admin, /Administrator/, 'Server error text without role names — code renamed?');
  const serverDe = Object.fromEntries(Object.entries(ERRORS).map(([k, v]) => [`fehler.${k}`, v]));
  const serverEn = Object.fromEntries(Object.entries(EN).map(([k, v]) => [`fehler.${k}`, v]));
  const previous = [
    ...Object.entries({ ...de, ...serverDe }).filter(([, v]) => /Verwalter|\bAdmins?\b|Admin-/.test(v)),
    // keys/start-password/admin.txt is a file name, not a role.
    ...Object.entries({ ...en, ...serverEn }).filter(([, v]) => /\b[Aa]dmins?\b(?!\.txt)/.test(v)),
  ].map(([k, v]) => `${k} = ${v}`);
  assert.deepEqual(previous, [], 'Alter Rollenname „Verwalter“ bzw. „Admin“');
});

test('catalog keys present', () => {
  const { de } = loadTranslations();
  for (const k of [
    'nav.catalog',
    'catalog.title',
    'catalog.filter.year_from',
    'catalog.filter.year_to',
    'catalog.buy_bricklink',
    'catalog.add_to_gallery',
  ]) {
    assert.ok(k in de, `Key is missing: ${k}`);
  }
});

const GRAY = 'Dark Bluish Gray';
const SLOPED = 'Bricks Sloped';
const BARS = 'Bars, Ladders and Fences';
const COLORS = {
  '/v2/parts': {
    success: true,
    total: 1,
    page: 1,
    page_size: 100,
    parts: [
      {
        part_number: '3001',
        part_name: 'Brick 2 x 4',
        color_id: 72,
        color_name: GRAY,
        color_hex: '6C6E68',
        category_name: SLOPED,
        total_quantity: 2,
      },
    ],
  },
  '/v2/parts/colors': {
    success: true,
    colors: [{ color_name: GRAY, color_hex: '6C6E68', unique_parts: 1, total_quantity: 2 }],
  },
  '/v2/parts/brick-colors': { success: true, colors: [{ id: 72, name: GRAY, hex: '6C6E68' }] },
  '/v2/parts/categories': {
    success: true,
    categories: [
      { category_name: SLOPED, label: SLOPED, unique_parts: 1, total_quantity: 2 },
      { category_name: BARS, label: BARS, unique_parts: 0, total_quantity: 0 },
    ],
  },
};

test('color names: displayed in German, stored and filtered in English', async () => {
  for (const [language, visible] of [
    ['de', 'Dunkelbläulichgrau'],
    ['en', GRAY],
  ]) {
    const { w, d } = await openUi(COLORS, { language });
    try {
      await switchTab(w, 'parts');
      assert.ok(
        await waitFor(
          () => d.querySelector('#ap-color-select option[data-name]') && d.querySelector('#parts-main .group-title'),
        ),
      );
      const option = d.querySelector('#ap-color-select option[data-name]');
      // data-name goes to the backend and to BrickLink on saving: English.
      assert.deepEqual([option.textContent.trim(), option.dataset.name], [visible, GRAY], language);
      assert.equal(
        d.querySelector('#parts-main .group-title').textContent.trim(),
        visible,
        `${language}: group heading`,
      );
      assert.match(d.querySelector('#parts-main .part-color').textContent, new RegExp(visible), `${language}: tile`);
      const filter = [...d.querySelectorAll('#parts-color option')].find(o => o.value === GRAY);
      assert.ok(filter, 'The filter value stays English');
      assert.match(filter.textContent, new RegExp(`^${visible} `), `${language}: Filterbeschriftung`);
    } finally {
      w.close();
    }
  }
});

test('category names: displayed in German, filtered in English', async () => {
  for (const [language, visible] of /** @type {[string, string[]][]} */ ([
    ['de', ['Steine schräg', 'Stangen, Leitern und Zäune']],
    ['en', [SLOPED, BARS]],
  ])) {
    const { w, d } = await openUi(COLORS, { language });
    try {
      await switchTab(w, 'parts');
      assert.ok(await waitFor(() => d.querySelectorAll('#parts-cat option').length > 2));
      const options = [...d.querySelectorAll('#parts-cat option')].filter(o => o.value);
      // The filter value goes to the comparison with the English data.
      assert.deepEqual(
        options.map(o => [o.value, o.textContent.trim()]),
        [
          [SLOPED, visible[0]],
          [BARS, visible[1]],
        ],
        language,
      );
    } finally {
      w.close();
    }
  }
});

test('part names: German word by word on the tile, the English name as its tooltip', async () => {
  for (const [language, visible, title] of [
    ['de', 'Stein 2 x 4', 'Brick 2 x 4'],
    ['en', 'Brick 2 x 4', ''],
  ]) {
    const { w, d } = await openUi(COLORS, { language });
    try {
      await switchTab(w, 'parts');
      assert.ok(await waitFor(() => d.querySelector('#parts-main .part-name')));
      const name = d.querySelector('#parts-main .part-name');
      assert.ok(name.textContent.includes(visible), `${language}: ${name.textContent}`);
      assert.equal(name.getAttribute('title') ?? '', title, `${language}: tooltip`);
    } finally {
      w.close();
    }
  }
});

/**
 * Counter-check: partName() with /\p{L}+/gu instead of PART_WORD → red („Solid Noppe“).
 */
test('part names: an adjective before its noun becomes one German word', async () => {
  const [part] = COLORS['/v2/parts'].parts;
  const named = { ...COLORS['/v2/parts'], parts: [{ ...part, part_name: 'Plate Round 1 x 1 with Solid Stud' }] };
  const { w, d } = await openUi({ ...COLORS, '/v2/parts': named }, { language: 'de' });
  try {
    await switchTab(w, 'parts');
    assert.ok(await waitFor(() => d.querySelector('#parts-main .part-name')));
    assert.match(d.querySelector('#parts-main .part-name').textContent, /Platte rund 1 x 1 mit Vollnoppe/);
  } finally {
    w.close();
  }
});

test('the purchase price detail dialog loads the part image in full size via the proxy', async () => {
  const CDN = 'https://cdn.rebrickable.com/media/parts/elements/300121.jpg';
  const { w, d } = await openUi({
    ...COLORS,
    '/v2/parts/manual': {
      success: true,
      parts: [
        {
          part_number: '3002',
          part_name: 'Brick 2 x 3',
          color_id: 72,
          color_name: GRAY,
          color_hex: '6C6E68',
          quantity: 1,
          image_url: CDN,
        },
      ],
    },
  });
  try {
    await switchTab(w, 'parts');
    assert.ok(await waitFor(() => d.querySelector('#manual-parts-list [data-click="openManDetail"]')));
    d.querySelector('#manual-parts-list [data-click="openManDetail"]').click();
    assert.ok(await waitFor(() => d.getElementById('man-detail-img').getAttribute('src')));
    assert.equal(
      d.getElementById('man-detail-img').getAttribute('src'),
      `/api/v2/img-proxy?url=${encodeURIComponent(CDN)}`,
    );
    assert.match(d.getElementById('man-detail-sub').textContent, /Dunkelbläulichgrau/);
  } finally {
    w.close();
  }
});

test('the German texts the page loads speak plain language, not jargon', async () => {
  // Terms a user should not have to know (UX review 30.11.2026). Exceptions name a field the way
  // BrickLink labels it on its own page, so that the value lands in the right field.
  const JARGON = /\bToken\b|\bHTTP\b|Timeout|Konsole|\bJobs?\b|Job-|\(Code \d|Material You|Verarbeite:/;
  const BRICKLINK_LABELS = new Set(['settings.bl.tv', 'settings.bl.ts']);
  // “Jobs” is the name of the administrator's page; elsewhere the word stays out.
  const PAGE_NAME = new Set([
    'catalog.to_sync',
    'catalog.empty_hint',
    'nav.monitoring',
    'list.server_error_admin',
    'more.monitor',
  ]);
  const o = await openUi({}, { language: 'de' });
  try {
    await o.waitFor(() => o.d.documentElement.lang === 'de');
    const texts = Object.entries(o.w.I18N_DE ?? {});
    assert.ok(texts.length > 1000, `only ${texts.length} texts loaded — does the page still load de.js?`);
    const hits = texts
      .filter(
        ([k, v]) =>
          !BRICKLINK_LABELS.has(k) && JARGON.test(PAGE_NAME.has(k) ? String(v).replace(/\bJobs\b/, '') : String(v)),
      )
      .map(([k]) => k);
    assert.deepEqual(hits, []);
    assert.deepEqual(
      [...BRICKLINK_LABELS].filter(k => !JARGON.test(String(o.w.I18N_DE[k]))),
      [],
      'an exception without its jargon is no exception any more',
    );
  } finally {
    o.w.close();
  }
});

test('a stored language outside de/en loads no script', async () => {
  const forged = 'x"><img src=y onerror=alert(1)>/../evil';
  const { w, d } = await openUi({}, { language: forged });
  try {
    await new Promise(r => setTimeout(r, 200));
    const scripts = [...d.querySelectorAll('script[src]')].map(s => s.getAttribute('src'));
    assert.deepEqual(
      scripts.filter(src => src.includes('evil') || src.includes('img')),
      [],
      'no script URL carries the stored value',
    );
    assert.ok(['de', 'en'].includes(d.documentElement.lang), `page language: ${d.documentElement.lang}`);
  } finally {
    w.close();
  }
});
