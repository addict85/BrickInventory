import { LANG, languageLocale, locale, tText } from '../../i18n.js';
import { whenIdle } from '../core/main-thread.js';
import { accountCurrency } from '../core/state.js';

// Numbers, amounts and dates in the notation of the UI language, one version for all views.

/** @type {Map<string, Intl.NumberFormat>} */
const _numberFormats = new Map();
/** @type {Map<string, Intl.DateTimeFormat>} */
const _dateFormats = new Map();

/**
 * Building an Intl formatter costs far more than formatting with it, and a list formats hundreds of
 * values: one formatter per locale and options.
 * @param {string} tag @param {Intl.NumberFormatOptions} [o]
 */
export function numberFormat(tag, o = {}) {
  const key = `${tag}|${JSON.stringify(o)}`;
  const known = _numberFormats.get(key);
  if (known) return known;
  const made = new Intl.NumberFormat(tag, o);
  _numberFormats.set(key, made);
  return made;
}

/** @type {Map<string, Intl.Collator>} */
const _collators = new Map();

/** The same for sorting text: localeCompare builds a collator per comparison. @param {string} [tag] */
export function collator(tag) {
  const key = tag ?? '';
  const known = _collators.get(key);
  if (known) return known;
  const made = new Intl.Collator(tag);
  _collators.set(key, made);
  return made;
}

/** The same for dates. @param {string} tag @param {Intl.DateTimeFormatOptions} [o] */
export function dateFormat(tag, o = {}) {
  const key = `${tag}|${JSON.stringify(o)}`;
  const known = _dateFormats.get(key);
  if (known) return known;
  const made = new Intl.DateTimeFormat(tag, o);
  _dateFormats.set(key, made);
  return made;
}

/**
 * A money amount in the user's currency. Without a value the configured currency applies, not a fixed EUR: otherwise
 * "EUR" silently stood there for francs. test/finances/money-format.test.js ensures that no call omits it.
 * @param {number | string | null | undefined} v
 * @param {string} [cur]
 */
export function fmtN(v, cur) {
  if (!v || Number(v) === 0) return '—';
  return numberFormat(locale(), {
    style: 'currency',
    currency: cur || accountCurrency || 'EUR',
    minimumFractionDigits: 2,
  }).format(Number(v));
}

/**
 * Amount with ISO code instead of symbol ("260,66 USD"): for foreign currencies whose symbol is ambiguous.
 * @param {unknown} v @param {string} cur
 */
export function fmtMoneyCode(v, cur) {
  if (v === null || v === undefined || String(v).trim() === '' || !Number.isFinite(Number(v))) return '—';
  return numberFormat(locale(), {
    style: 'currency',
    currency: cur,
    currencyDisplay: 'code',
    minimumFractionDigits: 2,
  }).format(Number(v));
}

/**
 * A captured purchase price of 0 is a gift; if it is missing (null), it is unknown.
 * @param {unknown} purchase
 */
export function isGift(purchase) {
  return purchase !== null && purchase !== undefined && String(purchase).trim() !== '' && Number(purchase) === 0;
}

/**
 * Amount for which 0 is a value (purchase price): "0,00 €" instead of "—".
 * @param {number | string | null | undefined} v
 * @param {string} [cur]
 */
export function fmtMoney(v, cur) {
  if (v === null || v === undefined || String(v).trim() === '' || !Number.isFinite(Number(v))) return '—';
  return Number(v) === 0
    ? numberFormat(locale(), {
        style: 'currency',
        currency: cur || accountCurrency || 'EUR',
        minimumFractionDigits: 2,
      }).format(0)
    : fmtN(v, cur);
}

/** Which sign separates the decimals: with only one kind of sign several times, or one sign that is the
 * locale's group sign before exactly three digits, there is none. @param {string} s @param {number} last */
function decimalSign(s, last) {
  const divider = s.match(/[.,]/g) || [];
  if (!divider.length) return null;
  if (new Set(divider).size === 1 && divider.length > 1) return null;
  if (divider.length === 1) {
    const group = numberFormat(locale())
      .formatToParts(1000)
      .find(p => p.type === 'group')?.value;
    if (divider[0] === group && /^\d{3}$/.test(s.slice(last + 1)) && !/^0[.,]/.test(s)) return null;
  }
  return s[last];
}

/**
 * Comma and dot are decimal separators, spaces and ' group thousands; one separator with three digits
 * groups if the language does. NaN for non-numbers, so "149,95" is reported, not cut to 149.
 * @param {unknown} raw
 * @returns {number|null}
 */
export function readAmount(raw) {
  const s = String(raw ?? '')
    .replace(/[\s  \x27’]/g, '')
    .replace(/^[€$£]|[€$£]$/g, '');
  if (!s) return null;
  if (!/^[\d.,]*\d[\d.,]*$/.test(s)) return NaN;
  const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  const decimal = decimalSign(s, last);
  const whole = decimal ? s.slice(0, last) : s,
    fraction = decimal ? s.slice(last + 1) : '';
  if (/[.,]/.test(fraction) || (decimal && whole.includes(decimal))) return NaN;
  const groups = whole.split(/[.,]/);
  if (groups.length > 1 && (!/^\d{1,3}$/.test(groups[0]) || groups.slice(1).some(g => !/^\d{3}$/.test(g)))) return NaN;
  return Number((groups.join('') || '0') + (fraction ? '.' + fraction : ''));
}

/**
 * An amount for an input field in the language's notation ("129,99" de-DE), without thousands.
 * @param {number | string | null | undefined} v
 */
export function amountForField(v) {
  if (v === null || v === undefined || String(v).trim() === '' || !Number.isFinite(Number(v))) return '';
  return numberFormat(locale(), {
    useGrouping: false,
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(Number(v));
}

/**
 * An amount as the active locale writes it in a field hint ("1’299.00" de-CH, "1.299,00" de-DE), so the
 * example in an error matches the amounts the user sees everywhere else.
 * @param {number} v
 */
export function amountExample(v) {
  return numberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v);
}

/**
 * French sets the percent sign apart with a narrow no-break space ("+16,1 %"), whatever the number
 * format's region writes; CLDR has none for fr-CH and a wide one for fr-FR. Same rule as the app.
 * @param {string} text
 */
function percentSpacing(text) {
  return LANG === 'fr' ? text.replace(/\s*%/u, '\u202f%') : text;
}

/**
 * In the UI's notation, like the amounts from fmtN().
 * @param {number|string} v percentage value (51.1, not 0.511)
 * @param {{sign?: boolean, places?: number}} [o]
 */
export function fmtPct(v, o = {}) {
  const n = parseFloat(String(v));
  if (!Number.isFinite(n)) return '—';
  const places = o.places ?? 1;
  return percentSpacing(
    numberFormat(locale(), {
      style: 'percent',
      minimumFractionDigits: places,
      maximumFractionDigits: places,
      signDisplay: o.sign === false ? 'auto' : 'exceptZero',
    }).format(n / 100),
  );
}

/**
 * Count in the UI language, abbreviated only from one million ("1,2 Mio."). Below that exact in all languages:
 * en showed "10.8K" where de showed "10.828".
 * @param {number | string | null | undefined} n
 */
export function fmtBig(n) {
  const v = Number(n) || 0;
  if (v < 1e6) return numberFormat(locale()).format(v);
  return numberFormat(locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(v);
}

/**
 * An <input type="date"> shows the date in the browser's language. If that is the same as the app's,
 * no second notation is needed next to it.
 * @param {string} iso  YYYY-MM-DD
 */
export function browserWritesDateHowApp(iso) {
  if (!iso) return true;
  const d = new Date(iso + 'T00:00:00');
  /** @type {Intl.DateTimeFormatOptions} */
  const o = { day: '2-digit', month: '2-digit', year: 'numeric' };
  try {
    return d.toLocaleDateString(navigator.language, o) === d.toLocaleDateString(languageLocale(), o);
  } catch {
    return false;
  }
}

/** A time alone read as today, even if the run was only tomorrow or three days ago. @param {Date} d */
function whenText(d) {
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  const time = fmtDate(d, 'time');
  if (days === 0) return time;
  if (days === 1) return tText('time.morgen', { time });
  if (days === -1) return tText('time.yesterday', { time });
  return fmtDate(d, 'datetime');
}

/** English with month names: "03/11/2026" reads as 11 March in the USA. German always 24 hours, even
 * with a browser defaulting to 12 h. @param {string} kind @returns {Intl.DateTimeFormatOptions} */
function dateOptions(kind) {
  /** @type {Intl.DateTimeFormatOptions} */
  const tag =
    LANG === 'en'
      ? { day: 'numeric', month: 'short', year: 'numeric' }
      : { day: '2-digit', month: '2-digit', year: 'numeric' };
  /** @type {Intl.DateTimeFormatOptions} */
  const time =
    LANG === 'en' ? { hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  if (kind === 'time') return time;
  if (kind === 'datetime') return { ...tag, ...time };
  if (kind === 'lang') return { day: 'numeric', month: 'long', year: 'numeric' };
  return tag;
}

/**
 * The same everywhere, not the browser's toLocaleDateString().
 * @param {string|number|Date|null|undefined} v
 * @param {'tag'|'time'|'datetime'|'lang'|'when'} [kind] lang: "1. Juni 2026"; when: "10:03" today,
 *   otherwise "tomorrow 10:03", "yesterday 10:03" or date with time
 * @returns {string}
 */
export function fmtDate(v, kind = 'tag') {
  if (v === null || v === undefined || v === '') return '';
  const d =
    v instanceof Date ? v : new Date(typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v + 'T00:00:00' : v);
  if (Number.isNaN(d.getTime())) return '';
  if (kind === 'when') return whenText(d);
  return dateFormat(languageLocale(), dateOptions(kind)).format(d);
}

/** Today as YYYY-MM-DD in the device's calendar. */
export function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * "1 Set", "3 Sets": a counted word in the plural form of its number, the number written as in the UI
 * language. `key` is one of the common.n_* keys of the language files.
 * @param {string} key
 * @param {number} n
 */
export function counted(key, n) {
  return tText(key, { n, shown: n.toLocaleString(locale()) });
}

/** The browser's first number and first date formatter are slow to make. Made at the start while the main thread
 * waits for the lists, they do not add to the task that draws the first view. */
export async function warmFormats() {
  await whenIdle();
  fmtBig(0);
  await whenIdle();
  fmtDate(new Date());
}
