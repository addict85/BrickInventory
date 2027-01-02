import type { Database } from '../../db/database';
import { bindAll, bound, buildArea, type Inspect } from '../infra/area';
import * as acquisitions from './acquisitions';
import * as inventoryExportService from './inventoryExport';
import * as sharedService from './shared';
import * as content from './content';
import * as metricsService from './metrics';
import * as manualQuantity from './manualQuantity';
import * as purchasePriceBackfill from './purchasePriceBackfill';
import { createStorageLocations } from './storage';
import { createInventoryTrash } from './trash';
import { writePaths } from './writePaths';
import * as renumber from './repository/renumber';
import * as missingParts from './repository/missingParts';
import { access, type InventoryDependencies, type InventoryContext } from './context';

export type { InventoryDependencies, InventoryContext } from './context';

/** One callback per facade name, so a test can look into each facade's context. */
type InspectFacade = (facade: string) => Inspect<InventoryContext> | undefined;

/** Holdings, purchases and write paths; storage locations and the trash are facades of their own. */
export function createInventory(a: InventoryDependencies, inspect?: InspectFacade) {
  return {
    inventory: createInventoryCore(a, inspect?.('inventory')),
    storageLocations: createStorageLocations(a, inspect?.('storageLocations')),
    inventoryTrash: createInventoryTrash(a, inspect?.('inventoryTrash')),
  };
}

function createInventoryCore(a: InventoryDependencies, inspect?: Inspect<InventoryContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readContract),
    (k: InventoryContext) => ({
      ...bindAll(k.db, renumber),
      bookDailyEntry: bound(k)(acquisitions.addPurchaseOnDay),
      purchaseOnSameDay: bound(k)(acquisitions.purchaseOnSameDay),
      setEstimatedPrice: bound(k)(acquisitions.setEstimatedPrice),
      acquisitionsInAccountCurrency: bound(k)(acquisitions.acquisitionsInAccountCurrency),
      ...bindAll(k, inventoryExportService),
      ...bindAll(k, sharedService, ['usingSets', 'deleteManual']),
      setContent: {
        ...bindAll(k, content, ['enterParts', 'enterMinifigs']),
        remove: bound(k)(content.removeContent),
        copy: bound(k)(content.copy),
      },
      missingParts: bindAll(k.db, missingParts),
      manual: {
        ...bindAll(k, content, ['createRow', 'recolorPartRow']),
      },
      setManualCondition: bound(k)(sharedService.setManualCondition),
      inventoryMetrics: bound(k)(metricsService.getStats),
      ...bindAll(k, manualQuantity, ['quantityMarketPrice', 'adjustManualQuantity', 'withoutCarriedFields']),
      backfillPurchasePrices: bound(k)(purchasePriceBackfill.run),
      ...writePaths(k),
    }),
    inspect,
  );
}

export type InventoryServices = ReturnType<typeof createInventory>['inventory'];
export type { StorageLocationsServices } from './storage';
export type { InventoryTrashServices } from './trash';
