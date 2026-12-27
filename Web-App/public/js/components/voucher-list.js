// The last loaded vouchers and what the voucher modules share (grouping, currency, revealed number and PIN).
import { api } from '../generic/api.js';
import { html } from '../core/escaping.js';
import { byId } from '../generic/dom.js';
import { accountCurrency, settingsSnapshot } from '../core/state.js';
import { toast } from '../generic/messages.js';
import { tText } from '../../i18n.js';
import { viewState } from '../core/view-state.js';
import { withStepUp } from '../generic/confirm-prompt.js';

const voucherListState = viewState(() => ({
  /** @type {import('../../../frontend-types/contract').Voucher[]} */
  vouchers: [],
  /** Whether this server asks LEGO for balances (operator and administrator can both switch it off). */
  balanceLookup: true,
}));
export const vouchers = () => voucherListState.vouchers;
export const balanceLookup = () => voucherListState.balanceLookup;
/** @param {import('../../../frontend-types/contract').Voucher[]} list @param {boolean} asksLego */
export function setVouchers(list, asksLego) {
  voucherListState.vouchers = list;
  voucherListState.balanceLookup = asksLego;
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
    if (d) toast(d.error || tText('vouchers.load_error'), 'error');
    return null;
  }
  _plaintext.set(id, { number: d.number, pin: d.pin });
  return _plaintext.get(id);
}

/**
 * The server asks for a proof once per window (src/account/http/revealApproval.ts); inside it the call goes through.
 * @template T @param {(proof: Record<string, unknown>) => Promise<T>} call @returns {Promise<T | null>} null when cancelled
 */
export function revealing(call) {
  return withStepUp(call, 'password', 'code', {
    title: tText('vouchers.release_title'),
    text: tText('vouchers.release_text'),
    confirm: tText('vouchers.release_confirm'),
  });
}

/** Inline, not an emoji (looks different everywhere); `currentColor` follows the button, dark mode too. */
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
  const country = byId('voucher-country')?.value || settingsSnapshot?.voucher_country || '';
  return COUNTRY_CURRENCY[country] || accountCurrency;
}
