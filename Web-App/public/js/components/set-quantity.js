// The quantity of a set in its detail: a stepper for the own account, in a household one row per
// account (changeable where allowed), and the subtitle naming the owners.
import { loggedInAccount } from '../core/state.js';
import { html } from '../core/escaping.js';
import { accountDisplay } from './components.js';
import { tRaw } from '../../i18n.js';
import { isGuest } from '../core/share-mode.js';

/** In a household: does the set (also) belong to another account? @param {import('../../../frontend-types/contract').SetItem | null} set */
const inHousehold = set => (set?.owners || []).some(o => !loggedInAccount || o.id !== loggedInAccount.id);

/** A name for the UI: the logged-in account is called "me". @param {{ id: number, username: string }} o */
export const accountName = accountDisplay;

/**
 * Quantity per account from the acquisitions; the own account first. In a household each account
 * has its own stepper: a single total with "−" silently removed the own account's purchase even
 * when the other one's was meant.
 * @param {import('../../../frontend-types/contract').SetItem} set @param {import('../../../frontend-types/contract').Acquisition[]} acqs
 */
function quantitiesByAccount(set, acqs) {
  const owners = set.owners?.length
    ? set.owners
    : loggedInAccount
      ? [{ id: loggedInAccount.id, username: loggedInAccount.username }]
      : [];
  return owners
    .map(o => ({
      ...o,
      quantity: acqs
        .filter(a => (a.owner_user_id ?? loggedInAccount?.id) === o.id)
        .reduce((s, a) => s + (a.quantity || 0), 0),
    }))
    .sort((a, b) => Number(b.id === loggedInAccount?.id) - Number(a.id === loggedInAccount?.id));
}

/**
 * Without a household, the plain field; in a household, one row per account (stepper only where
 * writing is allowed). "−" on the very last copy of the whole set is missing on purpose: that is a
 * delete and goes through the "Delete" action.
 * @param {import('../../../frontend-types/contract').SetItem} set @param {import('../../../frontend-types/contract').Acquisition[]} acqs
 * @param {number[] | null} writable accounts this one may change; null: not known yet (all)
 */
export function quantityBlock(set, acqs, writable) {
  // A share's guest reads the quantity; it has no stepper to change it.
  if (isGuest()) return html`<span class="mono-strong">×${set.quantity}</span>`;
  if (!inHousehold(set))
    return html`<span class="quantity-stepper" data-feedback>
      <button class="btn bs btn-sm detail-button quantity-button" id="m-qty-dec" data-click="mQtyDec" aria-label="${tRaw('detail.qty_less')}">−</button>
      <input inputmode="numeric" type="number" id="m-qty" min="1" class="detail-field quantity-field" aria-label="${tRaw('detail.qty')}" data-change="autosaveSet" />
      <button class="btn bs btn-sm detail-button quantity-button" data-click="mQtyInc" aria-label="${tRaw('detail.qty_more')}">+</button>
      <span class="field-status" role="status"></span><span class="vh" id="m-qty-last">${tRaw('detail.qty_last')}</span></span>`;
  const accounts = quantitiesByAccount(set, acqs);
  const total = accounts.reduce((s, k) => s + k.quantity, 0);
  const rows = accounts.map(k => {
    const allowed = !writable || writable.includes(k.id);
    const name = accountName(k);
    const button = (/** @type {number} */ step, /** @type {string} */ symbol, /** @type {string} */ label) =>
      html`<button class="btn bs btn-sm detail-button quantity-button" data-click="quantityPerAccount" data-arg="${k.id}" data-arg2="${step}" aria-label="${tRaw(label)}: ${name}"${step < 0 && (k.quantity === 0 || total <= 1) ? html` disabled title="${tRaw(total <= 1 ? 'detail.qty_last' : 'detail.qty_less')}"` : ''}>${symbol}</button>`;
    return html`<div class="quantity-account" data-account="${k.id}">
      <span class="quantity-name">${name}</span>
      ${allowed ? button(-1, '−', 'detail.qty_less') : ''}<output class="quantity-number" aria-label="${tRaw('detail.qty')}: ${name}">${k.quantity}</output>${allowed ? button(1, '+', 'detail.qty_more') : ''}
    </div>`;
  });
  return html`<div class="quantity-accounts" data-feedback>${rows}
    <div class="quantity-total">${tRaw('detail.qty_together', { n: total })}</div>
    <span class="field-status" role="status"></span></div>`;
}

/** Header line: number and, in a household, ALL owners — naming only the other account read as if
 * the set belonged to them alone. @param {import('../../../frontend-types/contract').SetItem} set */
export function subtitle(set) {
  const owners = inHousehold(set)
    ? (set.owners || [])
        .slice()
        .sort((a, b) => Number(b.id === loggedInAccount?.id) - Number(a.id === loggedInAccount?.id))
    : [];
  // Only the set number in fixed width; the owners are plain flowing text like everywhere else.
  const nr = set.name ? html`<span class="setnr">${set.set_number}</span>` : '';
  const who = owners.length
    ? tRaw(owners.length > 1 ? 'detail.accounts_of' : 'detail.account_of', {
        names: owners.map(accountName).join(', '),
      })
    : '';
  return html`${nr}${nr && who ? ' · ' : ''}${who}`;
}
