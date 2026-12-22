import { tText, locale } from '../../i18n.js';
import { byId } from './dom.js';
import { toast } from './messages.js';
import { readAmount, amountExample, todayIso, browserWritesDateHowApp, fmtDate } from './format.js';
import { PASSWORD_MIN_CHARS } from '../../password-rule.js';
import { fieldError } from './field-error.js';
export { fieldError } from './field-error.js';

// Messages at the field, password rules, amounts: one version so screen readers react the same everywhere.

/**
 * The web app checked the length at none of the five places that set a password, and ran into the
 * server error where the app does not even enable the button. Here it is asked beforehand.
 * @param {unknown} p
 */
function passwordToShort(p) {
  return String(p ?? '').length < PASSWORD_MIN_CHARS;
}

/** The matching message — the same in five places. */
function passwordToShortText() {
  return tText('settings.password.too_short', { n: PASSWORD_MIN_CHARS });
}

/** The same limit as PASSWORD_MAX_CHARS in the server (src/account/credentials/passwordRule.ts). */
const PASSWORD_MAX_CHARS = 1024;

/**
 * What the browser can check before submitting, as a message, otherwise null. Only the server knows the list of
 * common passwords; its message comes back.
 * @param {string} p
 */
export function passwordRuleText(p) {
  if (passwordToShort(p)) return passwordToShortText();
  if (String(p).length > PASSWORD_MAX_CHARS) return tText('settings.password.too_long', { n: PASSWORD_MAX_CHARS });
  return null;
}

/**
 * Digits with an optional letter prefix (llca30) and version suffix (-1), so "abc" never becomes "abc-1".
 * @param {string} input
 */
export function isSetNumber(input) {
  return /^[A-Za-z]{0,12}\d{1,8}[A-Za-z0-9]{0,8}(-\d{1,3})?$/.test(String(input ?? '').trim());
}

// ── REQUIRED FIELDS ──────────────────────────────────────────────────────
// One rule for every form: an empty required field is reported at the field before anything is sent, so no
// form waits for the server to say what the page already knows.
const REQUIRED = 'input[required], select[required], textarea[required], [aria-required="true"]';

/** A field the user can see and fill; a waiver names a file field whose file may deliver the value.
 * @param {HTMLInputElement} f */
function requiredNow(f) {
  if (!f.id || f.disabled || f.closest('[hidden], [inert]')) return false;
  const waiver = f.getAttribute('data-required-unless-file');
  const file = waiver ? /** @type {HTMLInputElement | null} */ (byId(waiver)) : null;
  return !file?.files?.length;
}

/** @param {HTMLInputElement} f */
const emptyField = f => !String(f.value ?? '').trim();

/** The field's own message (data-required-message names its key), else the common one. @param {Element} f */
const requiredText = f => tText(f.getAttribute('data-required-message') || 'form.required');

/**
 * Checks every required field below `root`: each empty one gets its message at the field, the first one the
 * focus. @param {ParentNode} root @returns {boolean} whether all are filled
 */
export function requiredFilled(root) {
  const missing = /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll(REQUIRED)]).filter(
    f => requiredNow(f) && emptyField(f),
  );
  for (const f of missing) fieldError(f.id, requiredText(f), { focus: false });
  missing[0]?.focus();
  return !missing.length;
}

/** The scope a submit button checks: its form, or the block a form-less button names with data-checks-required.
 * @param {EventTarget | null} target */
function submitScope(target) {
  const btn = target instanceof Element ? target.closest('button, input[type="submit"]') : null;
  if (!(btn instanceof HTMLButtonElement || btn instanceof HTMLInputElement)) return null;
  if (btn.hasAttribute('data-checks-required')) return btn.closest('[data-form]');
  return btn.type === 'submit' && btn.form && !btn.form.hasAttribute('data-no-required-check') ? btn.form : null;
}

if (typeof window !== 'undefined') {
  // Capture on the window runs before every handler of the button, including onclick and the dispatcher.
  window.addEventListener(
    'click',
    ev => {
      const scope = submitScope(ev.target);
      if (!scope || requiredFilled(scope)) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
    },
    true,
  );
  // Leaving a field the user has typed in and emptied says so at once; a field merely tabbed past stays quiet.
  document.addEventListener('input', ev => {
    if (ev.target instanceof HTMLElement && ev.target.matches(REQUIRED)) ev.target.dataset.touched = '1';
  });
  document.addEventListener(
    'focusout',
    ev => {
      const f = /** @type {HTMLInputElement} */ (ev.target);
      if (!(f instanceof HTMLElement) || !f.matches(REQUIRED) || f.dataset.touched !== '1') return;
      if (requiredNow(f) && emptyField(f)) fieldError(f.id, requiredText(f), { focus: false });
    },
    true,
  );
}

/**
 * A code that belongs to a field shows there (like fieldError), otherwise as a toast.
 * @param {object | null | undefined} d response of api()
 * @param {Record<string, string>} fields error code → field ID
 * @param {string} fallback text if the response has none
 */
export function responseError(d, fields, fallback) {
  const a = /** @type {{ code?: string, error?: string | null }} */ (d ?? {});
  const id = a.code ? fields[a.code] : null;
  if (id && byId(id)) fieldError(id, a.error || fallback);
  else toast(a.error || fallback, 'error');
}

/**
 * Checks the set number field before submitting; reports at the field and says whether to continue.
 * @param {string} id
 * @param {string} value
 */
export function setNumberFieldValid(id, value) {
  const v = value ?? (byId(id)?.value || '').trim();
  if (!v) {
    fieldError(id, tText('common.enter_set_number'));
    return false;
  }
  if (!isSetNumber(v)) {
    fieldError(id, tText('gallery.add.number_invalid', { num: v }));
    return false;
  }
  fieldError(id, '');
  return true;
}

/** Upper bound of the piece count per acquisition; the same as `input.piece-number()` in the server (src/infra/validate.ts). */
const QUANTITY_MAX = 10_000;

/**
 * Reads a quantity field: only a whole number from 1 to QUANTITY_MAX goes out. Everything else (empty, 0, 1.5,
 * negative, too large) is reported at the field instead of silently becoming 1 or only coming back as a toast.
 * @param {string} id
 * @returns {{ ok: boolean, value: number }}
 */
export function quantityFromField(id) {
  const raw = (byId(id)?.value ?? '').trim();
  const value = /^\d+$/.test(raw) ? Number(raw) : NaN;
  if (!(value >= 1 && value <= QUANTITY_MAX)) {
    fieldError(id, tText('common.qty_invalid', { max: QUANTITY_MAX.toLocaleString(locale()) }));
    return { ok: false, value: 1 };
  }
  if (byId(id + '-error')) fieldError(id, '');
  return { ok: true, value };
}

/**
 * Checks a purchase date: empty is allowed, a day after today is not. The field gets the same as `max`,
 * so that the browser's picker does not offer any future at all; typed in it still works.
 * @param {string} id
 * @returns {boolean}
 */
export function purchaseDateValid(id) {
  const field = /** @type {HTMLInputElement | null} */ (byId(id));
  if (!field) return true;
  const today = todayIso();
  field.max = today;
  if (field.value && field.value > today) {
    fieldError(id, tText('common.date_future'));
    return false;
  }
  if (byId(id + '-error')) fieldError(id, '');
  return true;
}

/**
 * Not a number or negative: the message stands at the field, `ok` is false and nothing is sent.
 * @param {string|HTMLInputElement} field ID or element
 * @param {string} [negative] key of the message for a negative amount (default: purchase price)
 * @returns {{ ok: boolean, value: number|null }}
 */
export function amountFromField(field, negative = 'common.amount_negative') {
  const el = typeof field === 'string' ? byId(field) : field;
  if (!el) return { ok: true, value: null };
  const raw = el.value.trim();
  const value = readAmount(raw);
  if (value !== null && !(value >= 0)) {
    // "-5" is readable, just not allowed: "is not an amount" was misleading there.
    const minus = /^[-−]/.test(raw) && Number.isFinite(readAmount(raw.slice(1)));
    const message = minus
      ? tText(negative)
      : tText('common.amount_invalid', {
          value: raw,
          example: tText('common.amount_example', { a: amountExample(149.95), b: amountExample(1299) }),
        });
    if (el.id) fieldError(el.id, message);
    else toast(message, 'error');
    return { ok: false, value: null };
  }
  if (el.id && byId(el.id + '-error')) fieldError(el.id, '');
  return { ok: true, value };
}

// ── FORMS ─────────────────────────────────────────────────────────────────
/**
 * aria-invalid and aria-describedby tie the message to the fields, and focus jumps to the first.
 * Without text, message and markings go.
 * @param {HTMLElement} box the message field (role=alert)
 * @param {string} text
 * @param {string[]} [fields] IDs of the affected fields
 */
export function formError(box, text, fields = []) {
  box.textContent = text;
  box.hidden = !text;
  box.parentElement?.querySelectorAll('[aria-invalid="true"]').forEach(f => {
    fieldValid(f, box.id);
  });
  const targets = /** @type {HTMLElement[]} */ (fields.map(id => byId(id)).filter(Boolean));
  for (const f of targets) {
    f.setAttribute('aria-invalid', 'true');
    const ids = new Set((f.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    ids.add(box.id);
    f.setAttribute('aria-describedby', [...ids].join(' '));
  }
  if (text && targets[0]) targets[0].focus();
}

/** @param {Element} f @param {string} boxId */
function fieldValid(f, boxId) {
  f.removeAttribute('aria-invalid');
  const rest = (f.getAttribute('aria-describedby') || '').split(/\s+/).filter(x => x && x !== boxId);
  if (rest.length) f.setAttribute('aria-describedby', rest.join(' '));
  else f.removeAttribute('aria-describedby');
}

// Whoever types in the marked field is correcting: the marking goes, the message stays.
if (typeof document !== 'undefined')
  document.addEventListener('input', ev => {
    const f = ev.target instanceof Element ? ev.target : null;
    if (f?.getAttribute('aria-invalid') === 'true') f.removeAttribute('aria-invalid');
  });

// maxlength cut silently ("…Weihnachtss"); data-counter says from ten characters before the limit how many remain.
if (typeof document !== 'undefined')
  document.addEventListener('input', ev => {
    const f = ev.target instanceof HTMLInputElement && ev.target.hasAttribute('data-counter') ? ev.target : null;
    const max = f ? Number(f.getAttribute('maxlength')) : 0;
    if (!f || !max) return;
    let hint =
      f.nextElementSibling instanceof HTMLElement && f.nextElementSibling.classList.contains('char-counter')
        ? f.nextElementSibling
        : null;
    if (!hint) {
      hint = document.createElement('span');
      hint.className = 'char-counter';
      hint.setAttribute('aria-live', 'polite');
      f.insertAdjacentElement('afterend', hint);
    }
    const n = f.value.length;
    hint.hidden = n < max - 10;
    hint.textContent = n >= max ? tText('form.char_limit', { n, max }) : tText('form.char', { n, max });
  });

/**
 * A date field writes in the browser's language; data-date-echo repeats the date in the app's, hidden
 * when both agree.
 * @param {HTMLInputElement} f
 */
export function echoDate(f) {
  const id = `${f.id}-echo`;
  let line = /** @type {HTMLElement | null} */ (document.getElementById(id));
  if (!line) {
    line = document.createElement('span');
    line.id = id;
    line.className = 'date-echo';
    f.insertAdjacentElement('afterend', line);
    const described = new Set((f.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    described.add(id);
    f.setAttribute('aria-describedby', [...described].join(' '));
  }
  const text = f.value && !browserWritesDateHowApp(f.value) ? fmtDate(f.value, 'lang') : '';
  line.textContent = text;
  line.hidden = !text;
}

if (typeof document !== 'undefined')
  for (const kind of ['input', 'change'])
    document.addEventListener(kind, ev => {
      if (ev.target instanceof HTMLInputElement && ev.target.hasAttribute('data-date-echo')) echoDate(ev.target);
    });

/**
 * Show or re-hide a masked field (the eye button): passwords, keys of the server, the PIN of a voucher.
 * @param {string} id
 */
export function toggleSecret(id) {
  const field = /** @type {HTMLInputElement | null} */ (byId(id));
  const btn = document.querySelector(`[data-click="toggleSecret"][data-arg="${id}"]`);
  if (!field || !btn) return;
  const reveal = field.type === 'password';
  field.type = reveal ? 'text' : 'password';
  btn.setAttribute('aria-pressed', String(reveal));
  btn.querySelector('use')?.setAttribute('href', reveal ? '#i-eye-close' : '#i-eye');
}
