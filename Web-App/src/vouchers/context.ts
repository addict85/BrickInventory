/** What the services get; kept apart from area.ts so no import cycle forms. */
import type { ThrottleServices } from '../throttle';
import type { Db } from '../../db/database';
import { asSystem, bound, type Context } from '../infra/area';
import * as balanceThrottle from './repository/balanceThrottle';
import * as vouchers from './repository/vouchers';
import * as pdfTickets from './repository/pdfTickets';
import type { SettingsServices } from '../settings';
import type { AccountAdminServices } from '../account';
import type { JobsServices } from '../jobQueue';
import type { ExternalSourcesServices } from '../externalSources';
import type { Compartments } from '../infra/cache';
import type { Clock } from '../infra/clock';

export interface VoucherDependencies {
  clock: Clock;
  db: Db;
  settings: SettingsServices;
  accountAdmin: AccountAdminServices;
  throttle: ThrottleServices;
  externalSources: ExternalSourcesServices;
  /** For the nightly run: each account's cards under that account's row security. */
  jobQueue: JobsServices;
  /** Sessions of balance lookups of this set of services. */
  compartments: Compartments;
}

export const access = (db: Db) => ({
  balanceThrottle: {
    openThrottle: bound(db)(balanceThrottle.openThrottle),
    lockThrottle: bound(db)(balanceThrottle.lockThrottle),
  },
  vouchers: {
    rememberBalance: bound(db)(vouchers.rememberBalance),
    voucher: bound(db)(vouchers.voucher),
    changeVoucher: bound(db)(vouchers.updateVoucher),
    createVoucher: bound(db)(vouchers.insertVoucher),
    replaceVoucher: bound(db)(vouchers.replaceVoucher),
    lockedVoucher: bound(db)(vouchers.lockedVoucher),
    markDeleted: bound(db)(vouchers.markVoucherDeleted),
    restore: bound(db)(vouchers.restoreVoucherRow),
    purgeDeleted: bound(db)(vouchers.purgeDeletedVoucherRows),
    rememberVoucherPdf: bound(db)(vouchers.rememberVoucherPdf),
    vouchersOfAccount: bound(db)(vouchers.vouchersOfAccount),
    accountsWithCards: asSystem(db, 'nightly voucher balances: accounts with cards', vouchers.accountsWithCards),
    reencryptAllVouchers: bound(db)(vouchers.reencryptAllVouchers),
    reencryptCopies: bound(db)(vouchers.reencryptCopies),
    reencryptNumbers: bound(db)(vouchers.reencryptNumbers),
  },
  pdfTickets: {
    insert: bound(db)(pdfTickets.insertTicket),
    take: bound(db)(pdfTickets.takeTicket),
    deleteExpired: bound(db)(pdfTickets.deleteExpiredTickets),
  },
});
export type VoucherContext = Context<VoucherDependencies, ReturnType<typeof access>>;
