/** What the services get; separate from area.ts so no import cycle forms. */
import type { Database } from '../../db/database';
import { bindAll, type Context } from '../infra/area';
import * as minifigsList from './repository/minifigsList';
import * as minifigParts from './repository/minifigParts';
import * as manualMinifigs from './repository/manualMinifigs';
import type { SettingsServices } from '../settings';
import type { HouseholdServices } from '../household';
import type { CatalogServices, BricklinkServices, CatalogPiecesServices } from '../catalog';
import type { CatalogSyncServices } from '../catalogSync';
import type { FinancesServices } from '../finances';
import type { InventoryServices, StorageLocationsServices } from '../inventory';
import type { JobsServices } from '../jobQueue';
import type { ExternalSourcesServices } from '../externalSources';
import type { Clock } from '../infra/clock';

export interface MinifigsDependencies {
  clock: Clock;
  db: Database;
  settings: SettingsServices;
  household: HouseholdServices;
  catalog: CatalogServices;
  catalogPieces: CatalogPiecesServices;
  bricklink: BricklinkServices;
  catalogSync: CatalogSyncServices;
  finances: FinancesServices;
  inventory: InventoryServices;
  storageLocations: StorageLocationsServices;
  externalSources: ExternalSourcesServices;
  jobQueue: JobsServices;
}

export const access = (db: Database) => ({
  minifigsList: {
    ...bindAll(db, minifigsList),
  },
  minifigParts: {
    ...bindAll(db, minifigParts),
  },
  manualMinifigs: {
    ...bindAll(db, manualMinifigs),
  },
});
export type MinifigsContext = Context<MinifigsDependencies, ReturnType<typeof access>>;
