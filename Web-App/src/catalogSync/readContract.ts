/** What the catalog sync reads from higher areas: which parts and figures are held (src/inventory/readPort.ts)
 * and whether a set counts (src/wanted/readPort.ts); startup/wiring.ts injects both. Without imports so that
 * repositories may read it. */
type AccountFilter = `= $${number}` | `= ANY($${number})`;

export interface CatalogSyncReadContract {
  partHoldings(accounts?: AccountFilter): string;
  figHoldings(accounts?: AccountFilter): string;
  setCounts(number: string): string;
}
