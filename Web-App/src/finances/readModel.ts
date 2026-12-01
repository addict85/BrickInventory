/** What the finances read from the inventory and the wanted list, as data. Finances sit below those
 * areas, so they declare the shape here and the owners implement it next to their tables
 * (src/inventory/repository/financeReadModel.ts, src/wanted/repository/financeReadModel.ts);
 * startup/wiring.ts injects both. No SQL of a foreign table lives in this area; without imports, so
 * that the owners' repositories may read it (a leaf, .dependency-cruiser.cjs). */

/** A set purchase, purchase price in the account currency (`id` breaks ties of equal timestamps). */
export interface SetEntryRow {
  id: number;
  user_id: number;
  set_number: string;
  quantity: number;
  purchase_price: number | null;
  purchase_price_foreign: boolean;
  original_purchase_price: number | null;
  purchase_price_converted: boolean;
  currency: string | null;
  price_estimated: boolean;
  condition: string;
  created_at: Date | null;
}

/** An acquisition of a manual part or a figure, purchase price in the account currency. */
export interface ManualEntry {
  id: number;
  user_id: number;
  part_number?: string;
  color_id?: number | null;
  fig_number?: string;
  quantity: number;
  unit_price: string | null;
  purchase_price_foreign: boolean;
  purchase_price_converted: boolean;
  currency: string;
  price_estimated: boolean;
  condition: string;
  created_at: Date;
}

/** A held set per account, quantity from the acquisitions. */
export interface ValuedSet {
  user_id: number;
  set_number: string;
  name: string | null;
  year: number | null;
  quantity: number;
  image_local: string | null;
  image_url: string | null;
  added_at: Date | null;
}

/** A held set across all accounts of the scope: the purchases merged per set number. */
export interface HeldSet {
  set_number: string;
  name: string | null;
  year: number | null;
  quantity: number;
  image_local: string | null;
  image_url: string | null;
  added_at: Date;
  acq_count: number;
  used_count: number;
}

export interface ManualMinifig {
  id: number;
  user_id: number;
  set_number: string | null;
  fig_number: string;
  bl_fig_number: string | null;
  quantity: number;
  source: string;
  storage_id: number | null;
  fig_name: string | null;
  image_url: string | null;
  image_local: string | null;
}

export interface ManualPart {
  id: number;
  user_id: number;
  set_number: string | null;
  part_number: string;
  bl_part_number: string | null;
  color_id: number | null;
  quantity: number;
  source: string;
  storage_id: number | null;
  added_at: Date | null;
  part_name: string | null;
  category_name: string | null;
  color_name: string | null;
  color_hex: string | null;
  image_url: string | null;
  image_local: string | null;
}

/** Which account holds or wants which set: the price run fetches per such place. */
export interface PriceSpace {
  user_id: number;
  set_number: string;
}

/** Conditions of a set or of an item's purchases. */
export type StateRow = { set_number: string; c: string | null };
/** A manual item under the user's own number; parts with their colour. */
export type ItemKey = { kind: 'part'; number: string; color: number } | { kind: 'fig'; number: string };
export type EntryState = { any_used: number | null; cnt: string };

/** Read from the inventory (src/inventory). */
export interface HoldingsReadModel {
  /** `only`: just these set numbers (a gallery page). */
  setsWithEntries(uids: number[], only?: string[]): Promise<HeldSet[]>;
  loadSetEntries(uids: number[], currency: string, only?: string[]): Promise<SetEntryRow[]>;
  setsToValuation(uids: number[]): Promise<ValuedSet[]>;
  manualEntries(kind: 'part' | 'fig', uids: number[], currency: string): Promise<ManualEntry[]>;
  manualMinifigsToValuation(uids: number[]): Promise<ManualMinifig[]>;
  manualPartsToValuation(uids: number[]): Promise<ManualPart[]>;
  setEntriesToValue(userId: number, setNumber: string): Promise<{ quantity: number; condition: string | null }[]>;
  setStateCounter(uids: number[], setNumber: string): Promise<{ acq_count: string; used_count: string } | undefined>;
  partEntryState(userId: number, partNumber: string, colorId: number): Promise<EntryState | undefined>;
  minifigEntryState(userId: number, figNumber: string): Promise<EntryState | undefined>;
  /** Set numbers held by any account of the scope. */
  ownedSetNumbers(uids: number[]): Promise<string[]>;
  inventoryPlaces(): Promise<PriceSpace[]>;
  recordedStates(userId: number, setNumbers: string[]): Promise<StateRow[]>;
  firstPurchaseOfSets(
    uids: number[],
    setNumber: string,
    currency: string,
  ): Promise<{ purchase_price: number | null; added_day: string } | undefined>;
  purchaseAverageOfSets(
    uids: number[],
    setNumber: string,
    currency: string,
  ): Promise<{ condition: string; avg_purchase: number | null; qty: string }[]>;
  /** Per condition, the quantity-weighted purchase price of one manual part (number and colour) or figure. */
  purchaseAveragesOfItem(
    key: ItemKey,
    uids: number[],
    currency: string,
  ): Promise<{ condition: string; avg_purchase: number | null }[]>;
}

/** Read from the wanted list (src/wanted). */
export interface WantedReadModel {
  wantedListsPlaces(): Promise<PriceSpace[]>;
  desiredStates(userId: number, setNumbers: string[]): Promise<StateRow[]>;
}

export type FinancesReadModel = HoldingsReadModel & WantedReadModel;

