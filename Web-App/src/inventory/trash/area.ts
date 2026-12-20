/** The trash facade: deleted sets, parts and figures with their purchases, restore and final delete. */
import type { Db } from '../../../db/database';
import { bound, buildArea, type Inspect } from '../../infra/area';
import { access, type InventoryContext, type InventoryDependencies } from '../context';
import * as trashService from './trash';

export function createInventoryTrash(a: InventoryDependencies, inspect?: Inspect<InventoryContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: InventoryContext) => ({
      putInTrash: bound(k)(trashService.putInTrash),
      putPurchasesInTrash: bound(k)(trashService.putPurchasesInTrash),
      trashEverything: bound(k)(trashService.trashEverything),
      listTrash: bound(k)(trashService.listTrash),
      restore: bound(k)(trashService.restore),
      deleteFinal: bound(k)(trashService.deleteFinal),
      emptyTrash: bound(k)(trashService.emptyTrash),
      cleanTrashOn: bound(k)(trashService.cleanTrashOn),
    }),
    inspect,
  );
}

export type InventoryTrashServices = ReturnType<typeof createInventoryTrash>;
