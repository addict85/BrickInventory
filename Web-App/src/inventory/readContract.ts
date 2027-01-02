/** What the inventory reads via read building blocks: its own src/inventory/readPort.ts and the instructions of
 * the higher src/sets/readPort.ts, injected together. Without imports so that repositories may read it. */
type AccountFilter = `= $${number}` | `= ANY($${number})`;

export interface InventoryReadContract {
  setHoldings(accounts?: AccountFilter): string;
  setAcquisitions(accounts?: AccountFilter): string;
  partAcquisitions(accounts?: AccountFilter): string;
  figAcquisitions(accounts?: AccountFilter): string;
  instructions(accounts?: AccountFilter): string;
  /** The name of their table: a set's trash entry holds the whole rows. */
  instructionsTable(): string;
  setQuantityJoin(basis: string, alias?: string, accounts?: AccountFilter): string;
  quantityJoin(basis: string, kind: 'part' | 'fig', alias?: string, accounts?: AccountFilter): string;
}
