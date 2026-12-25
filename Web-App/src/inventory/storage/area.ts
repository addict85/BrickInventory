/** The storage locations facade: an account's locations, its default and who may write to them. */
import type { Database } from '../../../db/database';
import { bindAll, buildArea, type Inspect } from '../../infra/area';
import { access, type InventoryContext, type InventoryDependencies } from '../context';
import * as locationService from './storageLocation';
import * as setStorage from './setStorageLocation';
import * as storageRights from './storageLocationRights';

export function createStorageLocations(a: InventoryDependencies, inspect?: Inspect<InventoryContext>) {
  return buildArea(
    a,
    (db: Database) => access(db, a.readContract),
    (k: InventoryContext) => ({
      ...bindAll(k, locationService, [
        'renameStorage',
        'storages',
        'createStorage',
        'deleteStorage',
        'locationForNewEntry',
        'defaultOf',
      ]),
      ...bindAll(k, setStorage),
      ...bindAll(k, storageRights, ['setDefault', 'storageWriteAccount', 'locationsFor']),
    }),
    inspect,
  );
}

export type StorageLocationsServices = ReturnType<typeof createStorageLocations>;
