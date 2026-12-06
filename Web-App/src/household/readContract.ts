/** What the household reads from higher-level areas: account names, owners of an acquisition
 * (src/account/readPort.ts, src/inventory/readPort.ts). */
export interface HouseholdReadContract {
  ACCOUNTS: string;
  setAcquisitions(): string;
  partAcquisitions(): string;
  figAcquisitions(): string;
}
