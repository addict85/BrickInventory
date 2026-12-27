/** Here, so that no route imports another. In chunks through a cursor: the caller holds the transaction. */
import { csvChunks } from '../contract/csvFormat';
import { amountForCsv } from '../contract/csvValues';
import type { InventoryContext } from './context';

export function partsCsvChunks(k: InventoryContext, uid: number) {
  // No fallback: if the query fails, the error should become visible.
  return csvChunks(
    ['part_number', 'quantity', 'color_id', 'color_name', 'unit_price', 'condition', 'acquired_at'],
    k.holdingExport.partsCsvBatches(uid),
    r => ({ ...r, unit_price: amountForCsv(r.unit_price) }),
  );
}

export function minifigsCsvChunks(k: InventoryContext, uid: number) {
  return csvChunks(
    ['fig_number', 'bl_fig_number', 'quantity', 'unit_price', 'condition', 'acquired_at'],
    k.holdingExport.minifigsCsvBatches(uid),
    r => ({ ...r, unit_price: amountForCsv(r.unit_price) }),
  );
}
