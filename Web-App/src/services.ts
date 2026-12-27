/** The set of services from startup/wiring.ts, here so that routes/ and jobs/ do not depend on
 * startup/, which mounts them; router factories narrow it with Pick<>. */
import type { JobsServices, JobTrackingServices, JobStateServices, JobAdminServices } from './jobQueue';
import type { InventoryServices, StorageLocationsServices, InventoryTrashServices } from './inventory';
import type { ImagesServices, ImageMissesServices } from './images';
import type { ThrottleServices } from './throttle';
import type { SettingsServices } from './settings';
import type { MinifigsServices } from './minifigs';
import type { DevicesServices } from './devices';
import type { FactorsServices } from './factors';
import type { FinancesServices, PriceAlertsServices } from './finances';
import type { ExternalSourcesServices } from './externalSources';
import type { VoucherServices } from './vouchers';
import type { HouseholdServices } from './household';
import type { IdempotencyServices } from './idempotency';
import type { CatalogServices, BricklinkServices, CatalogPiecesServices } from './catalog';
import type { CatalogSyncServices } from './catalogSync';
import type { InstructionsServices } from './instructions';
import type {
  AccountServices,
  LoginServices,
  RegistrationServices,
  AccountAdminServices,
  AccessesServices,
} from './account';
import type { MailServices } from './mail';
import type { ProfileServices } from './profile';
import type { WantedServices } from './wanted';
import type { CollectionServices } from './collection';
import type {
  SetsServices,
  SetCsvImportServices,
  SetPricesServices,
  SetChangesServices,
  SetMissingServices,
} from './sets';
import type { PartsServices } from './parts';
import type { ManagementServices, InstanceSetupServices } from './management';
import type { SharesServices, GuestViewsServices } from './shares';
import type { AppConfig } from './infra/config';
import type { Clock } from './infra/clock';
export interface Services {
  /** The configuration the startup read; routes and the HTTP edge take it from here, never from config(). */
  config: Readonly<AppConfig>;
  /** The services' time (k.clock), for the HTTP edge that measures sessions and budgets. */
  clock: Clock;
  throttle: ThrottleServices;
  settings: SettingsServices;
  mail: MailServices;
  jobQueue: JobsServices;
  jobTracking: JobTrackingServices;
  jobState: JobStateServices;
  jobAdmin: JobAdminServices;
  household: HouseholdServices;
  devices: DevicesServices;
  factors: FactorsServices;
  account: AccountServices;
  login: LoginServices;
  registration: RegistrationServices;
  accountAdmin: AccountAdminServices;
  accesses: AccessesServices;
  profile: ProfileServices;
  idempotency: IdempotencyServices;
  externalSources: ExternalSourcesServices;
  images: ImagesServices;
  imageMisses: ImageMissesServices;
  catalog: CatalogServices;
  bricklink: BricklinkServices;
  catalogPieces: CatalogPiecesServices;
  catalogSync: CatalogSyncServices;
  instructions: InstructionsServices;
  finances: FinancesServices;
  priceAlerts: PriceAlertsServices;
  inventory: InventoryServices;
  storageLocations: StorageLocationsServices;
  inventoryTrash: InventoryTrashServices;
  sets: SetsServices;
  setCsvImport: SetCsvImportServices;
  setPrices: SetPricesServices;
  setChanges: SetChangesServices;
  setMissing: SetMissingServices;
  parts: PartsServices;
  minifigs: MinifigsServices;
  wanted: WantedServices;
  vouchers: VoucherServices;
  collection: CollectionServices;
  shares: SharesServices;
  guestViews: GuestViewsServices;
  management: ManagementServices;
  instanceSetup: InstanceSetupServices;
}
