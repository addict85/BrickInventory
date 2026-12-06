/** What the catalog reads from higher areas, implemented by their read ports (src/inventory, src/wanted,
 * src/sets readPort.ts; startup/wiring.ts injects them). Without imports so that repositories may read it. */
type AccountFilter = `= $${number}` | `= ANY($${number})`;

export interface CatalogReadContract {
  setHoldings(accounts?: AccountFilter): string;
  partHoldings(accounts?: AccountFilter): string;
  figHoldings(accounts?: AccountFilter): string;
  setCounts(number: string): string;
  setQuantityJoin(basis: string, alias?: string, accounts?: AccountFilter): string;
  quantityFrom(alias?: string, isMissing?: 0 | 1): string;
  aliasMatches(setNumberColumn: string, param: string): string;
}
