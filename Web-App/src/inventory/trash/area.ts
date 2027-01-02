/** The trash facade: deleted sets, parts and figures with their purchases, restore and final delete. */
import type { Database } from '../../../db/database';
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import { access, type InventoryContext, type InventoryDependencies } from '../context';
import * as trashService from './trash';

export function createInventoryTrash(a: InventoryDependencies, inspect?: Inspect<InventoryContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readContract),
    (k: InventoryContext) => ({
      ...bindAll(k, trashService, [
        'putInTrash',
        'putPurchasesInTrash',
        'trashEverything',
        'listTrash',
        'restore',
        'deleteFinal',
        'emptyTrash',
        'cleanUpTrash',
        'removeUnusedUploads',
      ]),
    }),
    inspect,
  );
}

export type InventoryTrashServices = ReturnType<typeof createInventoryTrash>;
