/** The storage locations facade: an account's locations, its default and who may write to them. */
import type { Db } from '../../../db/database';
import { bound, buildArea, type Inspect } from '../../infra/area';
import { access, type InventoryContext, type InventoryDependencies } from '../context';
import * as locationService from './storageLocation';
import * as setStorage from './setStorageLocation';
import * as storageRights from './storageLocationRights';

export function createStorageLocations(a: InventoryDependencies, inspect?: Inspect<InventoryContext>) {
  return buildArea(
    a,
    (db: Db) => access(db, a.readContract),
    (k: InventoryContext) => ({
      renameStorage: bound(k)(locationService.renameStorage),
      storages: bound(k)(locationService.storages),
      createStorage: bound(k)(locationService.createStorage),
      deleteStorage: bound(k)(locationService.deleteStorage),
      locationForNewEntry: bound(k)(locationService.locationForNewEntry),
      defaultOf: bound(k)(locationService.defaultOf),
      setLocation: bound(k)(setStorage.setLocation),
      setDefault: bound(k)(storageRights.setDefault),
      storageWriteAccount: bound(k)(storageRights.storageWriteAccount),
      locationsFor: bound(k)(storageRights.locationsFor),
    }),
    inspect,
  );
}

export type StorageLocationsServices = ReturnType<typeof createStorageLocations>;
