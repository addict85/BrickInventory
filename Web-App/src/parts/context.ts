/** What the services get; separate from area.ts so no import cycle forms. */
import type { Database } from '../../db/database';
import type { Compartments } from '../infra/cache';
import { bindAll, bound, type Context } from '../infra/area';
import * as manualParts from './repository/manualParts';
import * as partsList from './repository/partsList';
import * as summary from './repository/summary';
import * as partColor from './repository/partColor';
import type { JobsServices } from '../jobQueue';
import type { SettingsServices } from '../settings';
import type { HouseholdServices } from '../household';
import type { CatalogServices, BricklinkServices, CatalogPiecesServices } from '../catalog';
import type { CatalogSyncServices } from '../catalogSync';
import type { ExternalSourcesServices } from '../externalSources';
import type { FinancesServices } from '../finances';
import type { InventoryServices, StorageLocationsServices } from '../inventory';
import type { Clock } from '../infra/clock';

export interface PartsDependencies {
  clock: Clock;
  db: Database;
  /** State per access (rebuilding the parts summary); createParts sets it up. */
  compartments: Compartments;
  settings: SettingsServices;
  jobQueue: JobsServices;
  household: HouseholdServices;
  catalog: CatalogServices;
  catalogPieces: CatalogPiecesServices;
  bricklink: BricklinkServices;
  catalogSync: CatalogSyncServices;
  externalSources: ExternalSourcesServices;
  finances: FinancesServices;
  inventory: InventoryServices;
  storageLocations: StorageLocationsServices;
}

export const access = (db: Database) => ({
  manualParts: {
    ...bindAll(db, manualParts),
  },
  partsList: {
    ownedMinifigs: bound(db)(partsList.ownedMinifigs),
    ownedParts: bound(db)(partsList.ownedParts),
    ...bindAll(db, partsList, [
      'stockColors',
      'usedManualParts',
      'hasUnseenBlNumber',
      'inventoryAsParts',
      'categories',
      'stats',
    ]),
    ...bindAll(db, partsList, ['manualParts', 'manualPartsCount']),
    ...bindAll(db, partsList, ['pageFromSummary', 'pageLive', 'changeHorizon', 'changedGroups']),
  },
  summary: {
    ...bindAll(db, summary, ['rawState', 'summaryState']),
  },
  partColor: {
    rbColor: bound(db)(partColor.rbColor),
  },
});
export type PartsContext = Context<PartsDependencies, ReturnType<typeof access>>;
