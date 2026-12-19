import type { Db } from '../../db/database';
import { bound, buildArea, type Inspect } from '../infra/area';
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
    (db: Db) => access(db, a.readContract),
    (k: InventoryContext) => ({
      renumberHoldings: bound(k.db, renumber.renumberHoldings),
      dropRenumberedSet: bound(k.db, renumber.dropRenumberedSet),
      bookDailyEntry: bound(k)(acquisitions.addPurchaseAtTag),
      entryAtSameTag: bound(k)(acquisitions.purchaseAtSameTag),
      setEstimatedPrice: bound(k)(acquisitions.setEstimatedPrice),
      acquisitionsInAccountCurrency: bound(k)(acquisitions.acquisitionsInAccountCurrency),
      partsAsCsv: bound(k)(inventoryExportService.partsCsv),
      minifigsAsCsv: bound(k)(inventoryExportService.minifigsCsv),
      usingSets: bound(k)(sharedService.usingSets),
      deleteManual: bound(k)(sharedService.deleteManual),
      setContent: {
        enterParts: bound(k)(content.enterParts),
        enterMinifigs: bound(k)(content.enterMinifigs),
        remove: bound(k)(content.removeContent),
        copy: bound(k)(content.copy),
      },
      manual: {
        createRow: bound(k)(content.createRow),
        partsOfAccount: bound(k)(content.partsOfAccount),
        minifigsOfAccount: bound(k)(content.minifigsOfAccount),
        recolorPartRow: bound(k)(content.recolorPartRow),
      },
      setManualCondition: bound(k)(sharedService.setManualCondition),
      inventoryMetrics: bound(k)(metricsService.getStats),
      quantityMarketPrice: bound(k)(manualQuantity.quantityMarketPrice),
      adjustManualQuantity: bound(k)(manualQuantity.adjustManualQuantity),
      backfillPurchasePrices: bound(k)(purchasePriceBackfill.run),
      ...writePaths(k),
    }),
    inspect,
  );
}

export type InventoryServices = ReturnType<typeof createInventory>['inventory'];
export type { StorageLocationsServices } from './storage';
export type { InventoryTrashServices } from './trash';
