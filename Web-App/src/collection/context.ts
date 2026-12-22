/** What the services get; separate from area.ts so no import cycle forms. */
import type { Database } from '../../db/database';
import { bindAll, bound, type Context } from '../infra/area';
import * as setAcquisitions from './repository/setAcquisitions';
import * as importJournal from './repository/importJournal';
import type { HouseholdServices } from '../household';
import type { JobsServices, JobTrackingServices } from '../jobQueue';
import type { CatalogServices, BricklinkServices } from '../catalog';
import type { FinancesServices, PriceAlertsServices } from '../finances';
import type { InventoryServices, InventoryTrashServices } from '../inventory';
import type { SetsServices, SetCsvImportServices } from '../sets';
import type { PartsServices } from '../parts';
import type { MinifigsServices } from '../minifigs';
import type { WantedServices } from '../wanted';
import type { Clock } from '../infra/clock';

export interface CollectionDependencies {
  clock: Clock;
  db: Database;
  household: HouseholdServices;
  jobQueue: JobsServices;
  jobTracking: JobTrackingServices;
  catalog: CatalogServices;
  bricklink: BricklinkServices;
  finances: FinancesServices;
  priceAlerts: PriceAlertsServices;
  inventory: InventoryServices;
  inventoryTrash: InventoryTrashServices;
  sets: SetsServices;
  setCsvImport: SetCsvImportServices;
  parts: PartsServices;
  minifigs: MinifigsServices;
  wanted: WantedServices;
}

export const access = (db: Database) => ({
  setAcquisitions: { inScope: bound(db)(setAcquisitions.setAcquisitionsInScope) },
  importJournal: bindAll(db, importJournal),
});
export type CollectionContext = Context<CollectionDependencies, ReturnType<typeof access>>;
