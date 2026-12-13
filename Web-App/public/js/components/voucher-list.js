// The most recently loaded vouchers and what several voucher modules share: the list view writes
// the list, the balance lookup reads it; number grouping, the card currency and the plain
// number and PIN fetched on demand.
import { api } from '../generic/api.js';
import { html } from '../core/escaping.js';
import { G } from '../generic/dom.js';
import { accountCurrency, settingsSnapshot } from '../core/state.js';
import { toast } from '../generic/messages.js';
import { tRaw } from '../../i18n.js';
import { viewState } from '../core/view-state.js';
import { withStepUp } from '../generic/confirm-prompt.js';

const voucherListState = viewState(() => ({
  /** @type {import('../../../frontend-types/contract').Voucher[]} */
  vouchers: [],
}));
export const vouchers = () => voucherListState.vouchers;
/** @param {import('../../../frontend-types/contract').Voucher[]} list */
export function setVouchers(list) {
  voucherListState.vouchers = list;
}

/** Number and PIN in plaintext per id: the server's list only carries the mask,
 * the plaintext is fetched (and logged) once per voucher and page. */
export const _plaintext = new Map();

/**
 * @param {number} id
 */
export async function fetchPlaintext(id) {
  if (_plaintext.has(id)) return _plaintext.get(id);
  const d = await revealing(proof => api('POST', `/v2/vouchers/${id}/plaintext`, proof));
  if (d === null) return null;
  if (!d?.success) {
    if (d) toast(d.error || tRaw('vouchers.load_error'), 'error');
    return null;
  }
  _plaintext.set(id, { number: d.number, pin: d.pin });
  return _plaintext.get(id);
}

/**
 * The server asks for a proof once per window (src/account/http/revealRelease.ts); inside it the call goes through.
 * @template T @param {(proof: Record<string, unknown>) => Promise<T>} call @returns {Promise<T | null>} null when cancelled
 */
export function revealing(call) {
  return withStepUp(call, 'password', 'code', {
    title: tRaw('vouchers.release_title'),
    text: tRaw('vouchers.release_text'),
    confirm: tRaw('vouchers.release_confirm'),
  });
}

/**
 * The copy icon — two sheets, as everywhere else.
 *
 * Inline and not as a font character: an emoji looks different on every system and is missing entirely with some
 * fonts. `currentColor` lets it adopt the button's color, i.e. also in dark mode.
 */
export const COPY_ICON_SVG = html`<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13"
  height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;

/** "6123-4567-8901" and "612345678901" → "6123 4567 8901". */
/** @param {unknown} raw */
export function groupNumber(raw) {
  return String(raw ?? '')
    .replace(/[\s-]/g, '')
    .replace(/(\d{4})(?=\d)/g, '$1 ');
}

/** The currency of the issuing country's cards; without a country that of the account. */
/** @type {Record<string, string>} */
const COUNTRY_CURRENCY = {
  'de-CH': 'CHF',
  'de-DE': 'EUR',
  'de-AT': 'EUR',
  'fr-FR': 'EUR',
  'it-IT': 'EUR',
  'nl-NL': 'EUR',
  'en-GB': 'GBP',
  'en-US': 'USD',
};
export function countryCurrency() {
  const country = G('voucher-country')?.value || settingsSnapshot?.voucher_country || '';
  return COUNTRY_CURRENCY[country] || accountCurrency;
}
