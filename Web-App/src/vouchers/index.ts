/** The area's public side: others import only from here, the cut below stays free. */
export type { VoucherRow } from './service';
export { readAs, masked } from './service';
export { VOUCHER_DIR } from './voucherFiles';
export { GAP_SEC } from './balanceThrottle';
export type { ParsedVoucher } from './pdfParsing';
export { MAX_PAGES } from './pdfReader';
export { TICKET_SEC } from './pdfTicket';
export { createVouchers } from './area';
export type { VoucherServices } from './area';
