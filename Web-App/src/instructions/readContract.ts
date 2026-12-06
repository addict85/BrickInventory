/** What the instructions read from the higher inventory: which sets are held (src/inventory/readPort.ts),
 * injected by startup/wiring.ts. Without imports so that repositories may read it. */
type AccountFilter = `= $${number}` | `= ANY($${number})`;

export interface InstructionsReadContract {
  setHoldings(accounts?: AccountFilter): string;
}
