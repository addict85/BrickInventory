import { stored } from './js/core/storage.js';
import { emit } from './js/core/events.js';
import { SafeHtml } from './js/core/escaping.js';

// Minimal translation system: t('key', {name}) delivers the text. The language is remembered in localStorage
// so that nothing is delayed on the next load. Only the active language is delivered.

/**
 * Dictionary of the loaded languages. At least one is there at startup; the second one is added via loadLang().
 * @type {Record<string, Record<string,string>>}
 */
export const I18N = {};
// Each locale file sets its own global; only the active one is in the page, the others come via loadLang().
const GLOBALS = /** @type {const} */ ({ de: 'I18N_DE', en: 'I18N_EN', fr: 'I18N_FR', it: 'I18N_IT' });
for (const [lang, name] of Object.entries(GLOBALS)) if (window[name]) I18N[lang] = window[name];

/**
 * Texts of rarely used parts (administration, setup, vouchers) live in public/locales/<area>/<lang>.js and
 * come with their part, not with the page. The app entry (main.js) owns the import() of those files, so
 * that the guest page's bundle carries none of them; it registers the loader here.
 * @type {{ load: ((area: string, lang: string) => Promise<{ default: Record<string, string> }>) | null, areas: Map<string, Set<string>> }}
 */
const _areaTexts = { load: null, areas: new Map() };

/**
 * The texts the delivered dictionary leaves out: the build keeps in <lang>.js only what the signed-out pages
 * use and names a hashed module with the rest (scripts/build-frontend.js splitLocales). A dictionary read
 * from the sources is whole and names none. Pages load it as the area 'app' before the app's code.
 * @param {string} lang
 * @returns {Promise<{ default: Record<string, string> }>}
 */
export function restOfLanguage(lang) {
  const name = GLOBALS[/** @type {keyof typeof GLOBALS} */ (lang)];
  const url = name ? /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (window))[`${name}_REST`] : null;
  return typeof url === 'string' ? import(url) : Promise.resolve({ default: {} });
}

/** @param {(area: string, lang: string) => Promise<{ default: Record<string, string> }>} load */
export function registerAreaTexts(load) {
  _areaTexts.load = load;
}

/** Whether every area loaded so far has its texts in `lang`. @param {string} lang */
const areasComplete = lang => [..._areaTexts.areas.values()].every(langs => langs.has(lang));

/**
 * The texts of one area in the active language (and in every language switched to later); a part loads
 * them before its modules, so its templates never show key names. A failed fetch leaves the keys
 * visible rather than blocking the part.
 * @param {string} area
 * @returns {Promise<void>}
 */
export function loadAreaTexts(area) {
  if (!_areaTexts.areas.has(area)) _areaTexts.areas.set(area, new Set());
  return areaIn(area, LANG);
}

/** @param {string} area @param {string} lang @returns {Promise<void>} */
function areaIn(area, lang) {
  const langs = _areaTexts.areas.get(area);
  if (!langs || langs.has(lang) || !I18N[lang] || !_areaTexts.load) return Promise.resolve();
  return _areaTexts.load(area, lang).then(
    m => {
      Object.assign(/** @type {Record<string, string>} */ (I18N[lang]), m.default);
      langs.add(lang);
    },
    e => console.warn('[i18n] texts not loaded:', area, lang, e),
  );
}

/**
 * Load a language file before retranslating: otherwise key names would state there for half a second.
 * If it fails, the previous language stays — the caller checks I18N[lang]. The areas already loaded
 * follow in the same language.
 * @param {string} lang one of LANGUAGES
 * @returns {Promise<void>}
 */
function loadLang(lang) {
  if (!LANGUAGES.includes(lang)) return Promise.resolve();
  // A part may register its area while the language file loads; without a second pass applyLang
  // found the area incomplete and silently kept the old language.
  const tried = new Set();
  /** @returns {Promise<void>} */
  const areas = () => {
    const next = [..._areaTexts.areas.keys()].filter(a => !tried.has(a));
    if (!next.length) return Promise.resolve();
    for (const a of next) tried.add(a);
    return Promise.all(next.map(a => areaIn(a, lang))).then(areas);
  };
  if (I18N[lang]) return areas();
  return new Promise(resolve => {
    const s = document.createElement('script');
    // The stamped address from the page: without it a deploy left the cached file of the second language.
    const listed = /** @type {HTMLTemplateElement | null} */ (document.getElementById('locale-sources'))?.content
      .querySelector(`script[data-lang="${lang}"]`)
      ?.getAttribute('src');
    s.src = listed || '/locales/' + lang + '.js';
    s.onload = () => {
      const dict = window[GLOBALS[/** @type {keyof typeof GLOBALS} */ (lang)]];
      if (dict) I18N[lang] = dict;
      areas().then(resolve);
    };
    s.onerror = () => resolve(); // Error: keep the previous language
    document.head.appendChild(s);
  });
}

// The language goes into a script URL (loadLang) and comes from localStorage or the account: only known values.
export const LANGUAGES = Object.keys(GLOBALS);

// Active language – loaded from localStorage first (instant), then from server
// The browser's list in its order, as the server reads Accept-Language (responseLanguage): both then name the same one.
const _browserLang =
  (navigator.languages ?? [navigator.language])
    .map(l => String(l).toLowerCase().split('-')[0] ?? '')
    .find(l => LANGUAGES.includes(l)) ?? 'en';
/** @param {unknown} lang */
const knownLang = lang => (typeof lang === 'string' && LANGUAGES.includes(lang) ? lang : _browserLang);

// Signed in, the server names the account's language (src/profile/indexHtml.ts): a new device then starts in
// it instead of loading the browser's language first and switching once the settings arrive.
const _accountLang = typeof document === 'undefined' ? null : document.documentElement.dataset.accountLang;
export let LANG = knownLang(stored.get('bim_lang') ?? _accountLang);

/**
 * Translate a key. Supports {placeholder} substitution. Falls back to the key itself if not found.
 */
/** The account's currency; without a matching browser region it determines the number format. */
let _currency = 'EUR';
/** @param {string | null | undefined} cur */
export function setNumbersCurrency(cur) {
  const newValue = String(cur || 'EUR').toUpperCase();
  if (newValue === _currency) return;
  _currency = newValue;
  if (typeof document !== 'undefined')
    document.querySelectorAll('[data-i18n-amount]').forEach(el => {
      writeI18n(/** @type {HTMLElement} */ (el));
    });
}

/** Where a language is spoken when the account's currency says nothing: francs mean Switzerland. */
const HOME = /** @type {Record<string, string>} */ ({ de: 'DE', fr: 'FR', it: 'IT' });

/**
 * Language and region for dates, month names and plural rules: the browser's regional form if it
 * matches the language. Otherwise the form matching the account currency: CHF writes Swiss, everything
 * else the language's home country; a browser without a region ("de") is no hint at Switzerland.
 */
export function languageLocale() {
  const browser = (typeof navigator !== 'undefined' && navigator.language) || '';
  if (new RegExp(`^${LANG}-[A-Za-z]{2}$`).test(browser)) return browser;
  if (LANG === 'en' || !HOME[LANG]) return 'en-GB';
  return `${LANG}-${_currency === 'CHF' ? 'CH' : HOME[LANG]}`;
}

/**
 * Number format (de-DE 1.097,93, de-CH 1’097.93). Switzerland writes amounts the same in every
 * language, and CLDR's fr-CH and it-CH do not ("1 097,93", no grouping): every Swiss locale takes
 * de-CH, as the Android app does (NumbersLocale.kt).
 */
export function locale() {
  const chosen = languageLocale();
  return chosen.endsWith('-CH') ? 'de-CH' : chosen;
}

/**
 * Escape HTML special characters — twin of esc() from js/core/escaping.js.
 *
 * Deliberately duplicated here and not imported: i18n.js is loaded BEFORE the core modules (see the
 * script order in index.html), so esc() does not exist yet at the time of the first t() calls.
 * @param {unknown} v
 * @returns {string}
 */
function _i18nEsc(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Plural according to the language's rules: if {n} or {count} is a number and "key_one" (or
 * _few, _many …) exists, that form applies. Fixed forms like "{n} Typen" otherwise yielded "1 Typen".
 * @param {Record<string,string>} dict
 * @param {string} key
 * @param {Record<string, unknown>} [vars]
 */
function pluralKey(dict, key, vars) {
  const number = vars ? (vars.n ?? vars.count) : undefined;
  if (typeof number !== 'number' || !Number.isFinite(number)) return key;
  const form = key + '_' + new Intl.PluralRules(languageLocale()).select(number);
  return dict[form] || I18N.de?.[form] ? form : key;
}

/**
 * Get translated text as markup: the values are escaped and the result is SafeHtml, so that tsc
 * reports when it ends up in textContent, toast() or a dialog text — there it would show "&amp;". For
 * plain text there is tText().
 * @param {string} key
 * @param {Record<string, unknown>} [vars]
 * @returns {SafeHtml}
 */
export function t(key, vars) {
  // Both may be missing (only one language file loaded) — {} as the last level, then the fallback to
  // the key itself applies.
  const dict = I18N[LANG] || I18N.de || I18N.en || {};
  // I18N['de'] is NOT guaranteed to exist — with the English UI only locales/en.js is loaded. The
  // fallback therefore only applies if German is actually there; otherwise the key itself stays as
  // the last level.
  const k = pluralKey(dict, key, vars);
  let str = dict[k] || I18N.de?.[k] || key;
  if (vars) {
    Object.keys(vars).forEach(k => {
      str = str.replaceAll('{' + k + '}', _i18nEsc(vars[k]));
    });
  }
  return new SafeHtml(str);
}

/**
 * Like t(), but WITHOUT escaping the variables.
 *
 * For plain text: textContent, attributes via setAttribute, toast() and dialog texts. In html`` the
 * result is escaped there.
 *
 * @param {string} key
 * @param {Record<string, unknown>} [vars]
 * @returns {string}
 */
export function tText(key, vars) {
  // Both may be missing (only one language file loaded) — {} as the last level, then the fallback to
  // the key itself applies.
  const dict = I18N[LANG] || I18N.de || I18N.en || {};
  // I18N['de'] is NOT guaranteed to exist — with the English UI only locales/en.js is loaded. The
  // fallback therefore only applies if German is actually there; otherwise the key itself stays as
  // the last level.
  const k = pluralKey(dict, key, vars);
  let str = dict[k] || I18N.de?.[k] || key;
  if (vars) {
    Object.keys(vars).forEach(k => {
      str = str.replaceAll('{' + k + '}', String(vars[k] ?? ''));
    });
  }
  return str;
}

// The most recently applied language. checkAuth() and showApp() call applyLang() at startup with the same value;
// without this guard the retranslation including the rebuild of the active list ran twice.
/** @type {string | null} */
let _langApplied = null;

// Colour names are translated only in the display: data and BrickLink queries need the English names.
// The vocabulary is generated from shared/color-words.json, the same source as the app's.

/** Rewrite an element with data-i18n. @param {HTMLElement} el */
function writeI18n(el) {
  const key = el.dataset.i18n;
  const attr = el.dataset.i18nAttr; // optional: 'placeholder', 'title', etc.
  // optional: data-i18n-vars='{"n":"4000"}' for parameterized static texts
  let vars;
  if (el.dataset.i18nVars) {
    try {
      vars = JSON.parse(el.dataset.i18nVars);
    } catch (_) {}
  }
  // data-i18n-amount: an example amount in the UI's number format ("e.g. 79.99").
  if (el.dataset.i18nAmount)
    vars = {
      ...vars,
      amount: new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, useGrouping: false }).format(
        Number(el.dataset.i18nAmount),
      ),
    };
  const val = tText(key ?? '', vars);
  if (attr) el.setAttribute(attr, val);
  else if (el.dataset.ico) {
    // Icon before the text: data-ico names it, the text stays translatable.
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ico');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-' + el.dataset.ico);
    svg.appendChild(use);
    const text = document.createElement('span');
    text.className = 'ico-text';
    text.textContent = val;
    el.replaceChildren(svg, text);
  } else el.textContent = val;
}

/** Append (or retranslate) the new-tab marker of a static link. @param {HTMLElement} a */
function markNewTab(a) {
  let hint = a.querySelector(':scope > .new-tab');
  if (!hint) {
    hint = document.createElement('span');
    hint.className = 'new-tab';
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'ico');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-extern');
    svg.appendChild(use);
    const text = document.createElement('span');
    text.className = 'vh';
    hint.append(svg, text);
    a.appendChild(hint);
  }
  const text = hint.querySelector('.vh');
  if (text) text.textContent = tText('common.new_tab');
}

/**
 * Rewrite the statically translated places under root: the page at a language switch, a template
 * from views/ when a part mounts it (generic/templates.js).
 * @param {ParentNode} root
 */
export function translateWithin(root) {
  /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('[data-i18n]')).forEach(writeI18n);
  // A second attribute per element, usually the name of a field next to its placeholder.
  /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('[data-i18n-aria]')).forEach(el => {
    el.setAttribute('aria-label', tText(el.dataset.i18nAria ?? ''));
  });
  // Static links into a new tab get the same marker as rendered ones (newTabHint in js/generic/dom.js);
  // the pass runs after data-i18n because that replaces the link's children.
  /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('a[target="_blank"]')).forEach(markNewTab);
}

/**
 * Apply the language and rewrite all statically translated places.
 * @param {string} lang one of LANGUAGES
 * @param {boolean} persist also save it on the account
 */
export function applyLang(lang, persist) {
  lang = knownLang(lang);
  // Language not loaded yet: load it and start over. A silent return would mean that clicking
  // English does nothing. Synchronous, so that the roughly twenty call sites stay as they are.
  if (!I18N[lang] || !areasComplete(lang)) {
    loadLang(lang).then(() => {
      if (I18N[lang] && areasComplete(lang)) applyLang(lang, persist);
    });
    return;
  }
  if (_langApplied === lang && !persist) return; // nichts zu tun
  const isRealSwitch = _langApplied !== null && _langApplied !== lang;
  _langApplied = lang;
  LANG = lang;
  stored.set('bim_lang', lang);

  // Update <html lang="..."> for accessibility / browser spellcheck
  document.documentElement.lang = lang;

  translateWithin(document);

  // Re-render nav tab labels
  /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.ntab[data-i18n-tab]')).forEach(el => {
    const label = el.querySelector('.tab-label');
    if (label) label.textContent = tText(el.dataset.i18nTab ?? '');
    // On a narrow screen with large text the bar shows icons only; the name stays the link's name.
    el.setAttribute('aria-label', tText(el.dataset.i18nTab ?? ''));
  });

  // Sync the language dropdown in settings (if rendered)
  const sel = /** @type {HTMLSelectElement | null} */ (document.getElementById('lang-select'));
  if (sel) sel.value = lang;

  // Saving (account.js) and reloading the open tab (navigation.js) listen to this
  // event: the translation itself knows no view.
  emit('languageChanged', { language: lang, save: !!persist, realSwitch: !!isRealSwitch });
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * Set the active language without applyLang()'s retranslation: session.js adopts the stored value
 * at startup, before the UI is in place, and an imported binding cannot be assigned.
 * @param {string} lang
 */
export function setLangValue(lang) {
  LANG = knownLang(lang);
}
