/** What the catalog search reads from higher areas: held sets and their quantities (src/inventory/readPort.ts),
 * renumbered sets (src/sets/readPort.ts); startup/wiring.ts injects them. Without imports so that repositories
 * may read it. */
type AccountFilter = `= $${number}` | `= ANY($${number})`;

export interface CatalogReadContract {
  setHoldings(accounts?: AccountFilter): string;
  setQuantityJoin(basis: string, alias?: string, accounts?: AccountFilter): string;
  quantityFrom(alias?: string, isMissing?: 0 | 1): string;
  aliasMatches(setNumberColumn: string, param: string): string;
}
