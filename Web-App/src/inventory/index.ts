/** The public face of the area; whatever needs the database is a service (`t.bestand`). */

export {
  MAX_PAGE_SIZE,
  SET_PARTS_MAX_PAGE_SIZE,
  UNPAGED_LIMIT,
  clampPageSize,
  conditionFromAcquisitions,
  conditionsFromAcquisitions,
} from './shared';
export { normalizeLocation } from './storageLocation';
export { quantityRequest } from './manualQuantity';
export { withVersionCheck, stillAt, type EntryState, type IfMatch, type VersionedEntry } from './editVersion';
export { acquisitionTotals } from './acquisitions';
export { createInventory } from './area';
export { financeReadModel as inventoryFinanceReadModel } from './repository/financeReadModel';
export type { InventoryServices, InventoryContext } from './area';
