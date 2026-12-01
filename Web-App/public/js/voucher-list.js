// The most recently loaded vouchers: the list view writes them, the balance lookup reads them
// to name a card and to know which carry a PIN.

/** @type {import('../../frontend-types/contract').Voucher[]} */
let _vouchers = [];
export const vouchers = () => _vouchers;
/** @param {import('../../frontend-types/contract').Voucher[]} list */
export function setVouchers(list) {
  _vouchers = list;
}
