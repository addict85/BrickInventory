/** The public face of the area; whatever needs the database is a service (`t.bestand`). */

export {
  MAX_PAGE_SIZE,
  SET_PARTS_MAX_PAGE_SIZE,
  UNPAGED_LIMIT,
  clampPageSize,
  conditionFromAcquisitions,
  conditionsFromAcquisitions,
} from './shared';
export { normalizeLocation } from './storage';
export { quantityRequest, type CarriedField } from './manualQuantity';
export { kindForClient } from './trash';
export { withVersionCheck, stillAt, type IfMatch } from './editVersion';
export { acquisitionTotals } from './acquisitions';
export { createInventory } from './area';
export { financeReadModel as inventoryFinanceReadModel } from './repository/financeReadModel';
export type { InventoryServices, StorageLocationsServices, InventoryTrashServices } from './area';
