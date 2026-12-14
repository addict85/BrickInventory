/** What the renumbering reads from the wanted list above (src/wanted/readPort.ts): whether a set number
 * still counts spans holdings, wanted list and price alerts. startup/wiring.ts injects it. Without
 * imports so that repositories may read it. */
type AccountFilter = `= $${number}` | `= ANY($${number})`;

export interface SetsReadContract {
  countedSets(accounts?: AccountFilter): string;
  accountsCounting(): string;
}
