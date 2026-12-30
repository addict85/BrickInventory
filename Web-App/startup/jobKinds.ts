// The job kinds every area registers, checked at startup against the declared ones.
import path from 'node:path';
import type { JobKindRegistration, JobKind } from '../src/jobQueue';
import type { Services } from '../src/services';

// The catalog import runs in a process of its own; its entry point lives in the build under jobs/.
const IMPORT_PROCESS = path.join(__dirname, '..', 'jobs', 'csvImportWorker.js');

/** Every declared kind (JobPayloads): the compiler requires each here, startup checks their registration.
 * @internal only tests read it */
export const DECLARED_KINDS: Record<JobKind, true> = {
  account_files: true,
  brickowl: true,
  brickowl_ids: true,
  brickset: true,
  catalog_followup: true,
  cleanup: true,
  cleanup_daily: true,
  csv_import: true,
  csv_sync: true,
  exchange_rates: true,
  followup: true,
  image_demand: true,
  image_followup: true,
  images: true,
  images_reload: true,
  instruction_pdf: true,
  instructions: true,
  parts_summary: true,
  pdf: true,
  price_refresh: true,
  prices: true,
  revocation_list: true,
  rework: true,
  sign_in_notices: true,
  voucher_balances: true,
};

class JobKindNotRegistered extends Error {}

/** The queue knows no kinds; every area registers its own. */
export function registerJobKinds(d: Services): void {
  const kinds: JobKindRegistration[] = [
    ...d.images.jobKinds(),
    ...d.account.jobKinds(),
    ...d.instructions.jobKinds(),
    ...d.catalogSync.jobKinds(IMPORT_PROCESS),
    ...d.finances.jobKinds(),
    ...d.sets.jobKinds(),
    ...d.collection.jobKinds(),
    ...d.parts.jobKinds(),
    ...d.vouchers.jobKinds(),
    ...d.management.jobKinds(),
  ];
  for (const a of kinds) d.jobQueue.registerKind(a);
  const registered = new Set(d.jobQueue.registeredKinds().map(a => a.kind));
  const isMissing = Object.keys(DECLARED_KINDS).filter(a => !registered.has(a as JobKind));
  if (isMissing.length) throw new JobKindNotRegistered(`job kinds not registered: ${isMissing.join(', ')}`);
}
