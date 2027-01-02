/** What the services receive; separate from area.ts so that no import cycle arises. */
import type { Database, DbInterface } from '../../db/database';
import { bindAllWithContract, bindAll, bound, type Context } from '../infra/area';
import type { InventoryReadContract } from './readContract';
import * as holdingExport from './repository/inventoryExport';
import * as shared from './repository/shared';
import * as purchaseAcquisitions from './repository/purchaseAcquisitions';
import * as metrics from './repository/metrics';
import * as storage from './repository/storageLocation';
import * as manualQuantities from './repository/manualQuantities';
import * as backfill from './repository/backfill';
import * as trash from './repository/trash';
import type { SettingsServices } from '../settings';
import type { HouseholdServices } from '../household';
import type { AccountServices } from '../account';
import type { CatalogServices, BricklinkServices } from '../catalog';
import type { CatalogSyncServices } from '../catalogSync';
import type { FinancesServices } from '../finances';
import type { Clock } from '../infra/clock';

export interface InventoryDependencies {
  clock: Clock;
  db: Database;
  settings: SettingsServices;
  household: HouseholdServices;
  account: AccountServices;
  catalog: CatalogServices;
  bricklink: BricklinkServices;
  catalogSync: CatalogSyncServices;
  finances: FinancesServices;
  readContract: InventoryReadContract;
  /** Writes the instructions of a restored set back; their table belongs to the sets (src/sets), which sit above. */
  restoreInstructions: (tx: DbInterface, rows: Record<string, unknown>[]) => Promise<void>;
}

export const access = (db: Database, l: InventoryReadContract) => ({
  holdingExport: {
    ...bindAllWithContract(db, l, holdingExport),
  },
  shared: {
    ...bindAllWithContract(db, l, shared, ['entryMetrics', 'setsWithComponent']),
  },
  purchaseAcquisitions: {
    inCurrencyOfAccount: bound(db)(purchaseAcquisitions.inCurrencyOfAccount),
  },
  metrics: {
    ...bindAllWithContract(db, l, metrics),
  },
  storage: {
    ...bindAll(db, storage, ['otherLocationSameNamed', 'removeLocation', 'insertLocation', 'locationOfAccount']),
    ...bindAllWithContract(db, l, storage, ['locationOccupancy']),
    storageByName: bound(db)(storage.locationByName),
    ...bindAll(db, storage, ['locationName', 'accountLocations', 'writeLocationNames']),
    ...bindAllWithContract(db, l, storage, ['locationsWithInventory']),
  },
  manualQuantities: {
    sumEntries: bound(db)(manualQuantities.sumEntries),
  },
  backfill: {
    ...bindAllWithContract(db, l, backfill),
  },
  trash: {
    ...bindAll(db, trash, ['entries', 'countEntries', 'removeOlder', 'removeAll', 'removeEntryOfAccount']),
  },
});
export type InventoryContext = Context<InventoryDependencies, ReturnType<typeof access>>;
