import type { SetsConfig } from '../infra/config';
import type { Database } from '../../db/database';
import type { JobsServices, JobStateServices, JobTrackingServices } from '../jobQueue';
import type { ExternalSourcesServices } from '../externalSources';
import type { ImagesServices } from '../images';
import type { InventoryServices, StorageLocationsServices, InventoryTrashServices } from '../inventory';
import type { FinancesServices, PriceAlertsServices } from '../finances';
import type { HouseholdServices } from '../household';
import type { CatalogServices, BricklinkServices, CatalogPiecesServices } from '../catalog';
import type { CatalogSyncServices } from '../catalogSync';
import type { InstructionsServices } from '../instructions';
import type { SettingsServices } from '../settings';
import type { AccountServices } from '../account';
import type { Context } from '../infra/area';
import type { Clock } from '../infra/clock';
import type { Compartments } from '../infra/cache';
import type { SetsReadContract } from './readContract';

/** What the area gets from outside, so that a test can give it its own access; that
 * all areas use the same one is ensured by buildServices (startup/wiring.ts). */
export interface SetsDependencies {
  clock: Clock;
  config: Readonly<SetsConfig>;
  /** Process state of the area: the barcode lookups still running (barcode.ts). */
  compartments: Compartments;
  db: Database;
  externalSources: ExternalSourcesServices;
  images: ImagesServices;
  catalog: CatalogServices;
  catalogPieces: CatalogPiecesServices;
  bricklink: BricklinkServices;
  catalogSync: CatalogSyncServices;
  instructions: InstructionsServices;
  finances: FinancesServices;
  priceAlerts: PriceAlertsServices;
  household: HouseholdServices;
  jobQueue: JobsServices;
  jobTracking: JobTrackingServices;
  jobState: JobStateServices;
  inventory: InventoryServices;
  inventoryTrash: InventoryTrashServices;
  storageLocations: StorageLocationsServices;
  settings: SettingsServices;
  account: AccountServices;
  readContract: SetsReadContract;
}
export type SetsContext = Context<SetsDependencies, object>;
