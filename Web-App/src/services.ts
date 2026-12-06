/** The set of services from startup/wiring.ts, here so that routes/ and jobs/ do not depend on
 * startup/, which mounts them; router factories narrow it with Pick<>. */
import type { JobsServices } from './jobQueue';
import type { InventoryServices } from './inventory';
import type { ImagesServices } from './images';
import type { ThrottleServices } from './throttle';
import type { SettingsServices } from './settings';
import type { MinifigsServices } from './minifigs';
import type { DevicesServices } from './devices';
import type { FactorsServices } from './factors';
import type { FinancesServices } from './finances';
import type { ExternalSourcesServices } from './externalSources';
import type { VoucherServices } from './vouchers';
import type { HouseholdServices } from './household';
import type { IdempotencyServices } from './idempotency';
import type { CatalogServices } from './catalog';
import type { AccountServices } from './account';
import type { MailServices } from './mail';
import type { ProfileServices } from './profile';
import type { WantedServices } from './wanted';
import type { CollectionServices } from './collection';
import type { SetsServices } from './sets';
import type { PartsServices } from './parts';
import type { ManagementServices } from './management';
export interface Services {
  throttle: ThrottleServices;
  settings: SettingsServices;
  mail: MailServices;
  jobQueue: JobsServices;
  household: HouseholdServices;
  devices: DevicesServices;
  factors: FactorsServices;
  account: AccountServices;
  profile: ProfileServices;
  idempotency: IdempotencyServices;
  externalSources: ExternalSourcesServices;
  images: ImagesServices;
  catalog: CatalogServices;
  finances: FinancesServices;
  inventory: InventoryServices;
  sets: SetsServices;
  parts: PartsServices;
  minifigs: MinifigsServices;
  wanted: WantedServices;
  vouchers: VoucherServices;
  collection: CollectionServices;
  management: ManagementServices;
}
