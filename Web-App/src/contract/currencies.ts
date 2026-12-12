/** The currencies an account, a purchase and a voucher may carry, CHF first: the product is
 * Swiss, and every picker shows this order. public/js/generic/currencies.js holds the same list
 * (test/collection/set-suggest-browser.test.js). */
export const CURRENCY_LIST = ['CHF', 'EUR', 'USD', 'GBP', 'SEK', 'NOK', 'DKK', 'AUD', 'CAD'] as const;
export type Currency = (typeof CURRENCY_LIST)[number];

/** Without an own choice and without an administrator default (global key default_currency). */
export const DEFAULT_CURRENCY: Currency = 'CHF';
