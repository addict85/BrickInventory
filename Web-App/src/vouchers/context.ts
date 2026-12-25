/** What the services get; kept apart from area.ts so no import cycle forms. */
import type { ThrottleServices } from '../throttle';
import type { Database } from '../../db/database';
import { bindAll, asSystem, bound, type Context } from '../infra/area';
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
  db: Database;
  settings: SettingsServices;
  accountAdmin: AccountAdminServices;
  throttle: ThrottleServices;
  externalSources: ExternalSourcesServices;
  /** For the nightly run: each account's cards under that account's row security. */
  jobQueue: JobsServices;
  /** Sessions of balance lookups of this set of services. */
  compartments: Compartments;
}

export const access = (db: Database) => ({
  balanceThrottle: {
    ...bindAll(db, balanceThrottle, ['openThrottle', 'lockThrottle']),
  },
  vouchers: {
    ...bindAll(db, vouchers, ['rememberBalance', 'voucher']),
    changeVoucher: bound(db)(vouchers.updateVoucher),
    createVoucher: bound(db)(vouchers.insertVoucher),
    ...bindAll(db, vouchers, ['replaceVoucher', 'lockedVoucher']),
    markDeleted: bound(db)(vouchers.markVoucherDeleted),
    restore: bound(db)(vouchers.restoreVoucherRow),
    purgeDeleted: bound(db)(vouchers.purgeDeletedVoucherRows),
    ...bindAll(db, vouchers, ['rememberVoucherPdf', 'vouchersOfAccount', 'unmeasuredPdfs', 'setPdfBytes']),
    accountsWithCards: asSystem(db, 'nightly voucher balances: accounts with cards', vouchers.accountsWithCards),
    ...bindAll(db, vouchers, ['reencryptAllVouchers', 'reencryptCopies', 'reencryptNumbers']),
  },
  pdfTickets: {
    insert: bound(db)(pdfTickets.insertTicket),
    take: bound(db)(pdfTickets.takeTicket),
    deleteExpired: bound(db)(pdfTickets.deleteExpiredTickets),
  },
});
export type VoucherContext = Context<VoucherDependencies, ReturnType<typeof access>>;
