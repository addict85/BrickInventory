import { tRaw } from '../../i18n.js';

// One currency list for every picker (account, add dialog, vouchers, setup, administration), so
// that no picker offers a currency the server refuses or hides one it accepts. The server checks
// against the same list (src/contract/currencies.ts, test/collection/set-suggest-browser.test.js).

/** Same order as CURRENCY_LIST on the server, CHF first. */
export const CURRENCIES = ['CHF', 'EUR', 'USD', 'GBP', 'SEK', 'NOK', 'DKK', 'AUD', 'CAD'];
export const DEFAULT_CURRENCY = 'CHF';

/** Without a stored voucher country, the country of the account currency (as the server derives it). */
/** @type {Record<string, string>} */
export const COUNTRY_TO_CURRENCY = { CHF: 'de-CH', EUR: 'de-DE', GBP: 'en-GB', USD: 'en-US' };

/**
 * Fills every `<select data-currencies>`: "long" shows the name (i18n key currency.<code>),
 * anything else only the code. The chosen value survives a refill.
 * @param {ParentNode} [root]
 */
export function fillCurrencySelects(root = document) {
  for (const sel of /** @type {NodeListOf<HTMLSelectElement>} */ (root.querySelectorAll('select[data-currencies]'))) {
    const before = sel.value;
    const long = sel.dataset.currencies === 'long';
    sel.replaceChildren(
      ...CURRENCIES.map(code => {
        const o = document.createElement('option');
        o.value = code;
        o.textContent = long ? tRaw(`currency.${code.toLowerCase()}`) : code;
        if (long) o.dataset.i18n = `currency.${code.toLowerCase()}`;
        return o;
      }),
    );
    sel.value = CURRENCIES.includes(before) ? before : DEFAULT_CURRENCY;
  }
}

fillCurrencySelects();
