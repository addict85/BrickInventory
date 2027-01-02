import { z } from 'zod';
import { AccountName, time, outdated, PERCENT_TEXT, NEXT_CURSOR } from './base';

/** A set tile's numbers, computed by the server (tileValues): price shown, its source, P&L and market
 * value of the whole quantity. The same in /sets, the set detail and /finance/pnl, so both clients only
 * display them. */
export const TILE_VALUES = {
  tile_price: z.number().nullable(),
  tile_pnl_pct: z.number().nullable(),
  tile_source: z.enum(['market', 'purchase']).nullable(),
  tile_value_total: z.number().nullable(),
};

const ComponentHeader = z.looseObject({
  number: z.string(),
  name: z.string().nullable().optional(),
  color_id: z.number().int().nullable().optional(),
  color_name: z.string().nullable().optional(),
  color_hex: z.string().nullable().optional(),
  category_name: z.string().nullable().optional(),
  image_local: z.string().nullable().optional(),
  image_url: z.string().nullable().optional(),
  is_spare: z.boolean(),
  storage: z.string().nullable().optional(),
  owner_ids: z.array(z.number().int()),
  total_quantity: z.number().int(),
});

export const BrickLinkRef = z.looseObject({
  type: z.string(),
  number: z.string(),
  url: z.string().nullable().optional(),
  exact: z.boolean(),
  resolved: z.boolean(),
});

/** A row in an import's report; which fields it carries depends on the source. */
export const ImportRow = z.looseObject({
  set_number: z.string().optional(),
  row: z.number().int().optional(),
  success: z.boolean().optional(),
  action: z.string().optional(),
  isWarning: z.boolean().optional(),
  error: z.string().nullable().optional(),
  code: z.string().optional(),
  quantity: z.number().int().optional(),
  catalog_pending: z.boolean().optional(),
  part_number: z.string().optional(),
  fig_number: z.string().optional(),
  fig_name: z.string().nullable().optional(),
  condition: z.string().optional(),
  vars: z.record(z.string(), z.unknown()).optional(),
  currency_adjusted: z.boolean().optional(),
  file_currency: z.string().optional(),
  account_currency: z.string().optional(),
  /** A failed row of the set import as the file had it, under the template's column names. */
  source: z.record(z.string(), z.string()).optional(),
});

export const CsvImportResult = z.looseObject({
  success: z.boolean(),
  total: z.number().int(),
  added: z.number().int(),
  updated: z.number().int(),
  errors: z.number().int(),
  results: z.array(ImportRow),
  skipped: z.number().int().optional(),
  skipped_hint: z.string().optional(),
  currency_note: z.string().nullable().optional(),
  /** For POST /imports/undo; only when the run wrote something it can take back. */
  import_id: z.string().optional(),
});

export const ValuationAcquisition = z.looseObject({
  id: z.number().int(),
  condition: z.string(),
  quantity: z.number().int(),
  purchase_price: z.number().nullable(),
  /** purchase_price for the quantity, rounded once by the server. */
  purchase_total: z.number().nullable(),
  avg_price: z.number().nullable(),
  total_avg: z.string().nullable(),
  value_total: z.number().nullable(),
  pnl_pct: PERCENT_TEXT,
  pnl_percent: z.number().nullable(),
  created_at: time.nullable(),
  original_purchase_price: z.number().optional(),
  original_purchase_total: z.number().optional(),
  purchase_currency: z.string().optional(),
  price_estimated: z.boolean().optional(),
});

const PIECE = {
  id: z.number().int().nullable(),
  quantity: z.number().int(),
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  purchase_price: z.number().nullable(),
  avg_price: z.number().nullable(),
  condition: z.string().nullable(),
  conditions: z.array(z.string()),
  user_id: z.number().int().nullable(),
  /** Only in the household (attachOwners); alone there are no owners to name. */
  owners: z.array(AccountName).optional(),
};
const VALUED = {
  /** The price details are missing without an acquisition (no condition to value); ausstehend only while one is missing. */
  pending: z.boolean().optional(),
  from_cache: z.boolean().optional(),
  max_price: z.number().nullable().optional(),
  min_price: z.number().nullable().optional(),
  purchase_total: z.number().nullable(),
  // compat: contract-outdated-fields
  qty_avg_price: outdated(z.number().nullable(), 'avg_price'),
  pnl_pct: PERCENT_TEXT,
  pnl_percent: z.number().nullable(),
  // compat: contract-outdated-fields
  display_value: outdated(z.string().nullable(), 'value_total'),
  // compat: contract-outdated-fields
  total_value: outdated(z.string(), 'value_total'),
  value_total: z.number().nullable(),
  acquisitions: z.array(ValuationAcquisition),
};
/** Opaque version token of a manual entry (migration 0147); clients send it back unchanged in If-Match. */
const ENTRY_VERSION = z.string();
/** The inventory (manual lists): counters, storage location; the detail loads the purchases via /acquisitions. */
const IN_INVENTORY = {
  acq_count: z.number().int().nullable(),
  used_count: z.number().int().nullable(),
  avg_purchase_price: z.number().nullable(),
  storage: z.string().nullable(),
};
const MINIFIG = {
  fig_number: z.string(),
  bl_fig_number: z.string().nullable(),
  fig_name: z.string().nullable(),
  set_number: z.string().nullable(),
  source: z.string().nullable(),
  storage_id: z.number().int().nullable(),
};
const PART = {
  part_number: z.string(),
  bl_part_number: z.string().nullable(),
  part_name: z.string().nullable(),
  color_id: z.number().int(),
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
  unit_price: z.number().nullable(),
};

export const FigValuationItem = z.looseObject({ ...PIECE, ...MINIFIG, ...VALUED });
export const ManualMinifig = z.looseObject({
  ...PIECE,
  ...MINIFIG,
  ...IN_INVENTORY,
  unit_price: z.number().nullable(),
  version: ENTRY_VERSION,
});

export const GenericAdminResponse = z.looseObject({ success: z.boolean() });

const SetAggregate = z.looseObject({
  set_number: z.string(),
  condition: z.string(),
  acq_count: z.number().int(),
  used_count: z.number().int(),
  conditions: z.array(z.string()),
  max_purchase_price: z.number().nullable(),
  avg_purchase_price: z.number().nullable(),
  purchase_total: z.number().nullable(),
});

/** Parts of the response that carry only substitute values after an error (src/infra/result.ts). */
export const DEGRADED = z.array(z.string()).optional();

/** The plain confirmation; whoever says more extends it (otherwise every field of every route became optional everywhere). */
export const GenericResponse = z.looseObject({ success: z.boolean() });

/** A changed or deleted acquisition. Which fields come depends on the path (other account,
 * quantity, deletion; for the set the condition aggregate), hence they are optional. */
export const AcquisitionReply = GenericResponse.extend({
  new_quantity: z.number().int().optional(),
  /** With its last purchase the item itself went to the trash: the entries an undo restores. */
  trash: z.array(z.number().int()).optional(),
  from_user_id: z.number().int().optional(),
  to_user_id: z.number().int().optional(),
  merged: z.boolean().optional(),
  unchanged: z.boolean().optional(),
  acquisitions: z.number().int().optional(),
  instructions: z.number().int().optional(),
  set: SetAggregate.nullable().optional(),
  parts: z.number().int().optional(),
  minifigs: z.number().int().optional(),
  source_emptied: z.boolean().optional(),
  quantity: z.number().int().nullable().optional(),
  /** Parts of the response that carry only substitute values after an error (e.g. `purchase-price`). */
  degraded: z.array(z.string()).optional(),
});

/** A new quantity leaves price and condition of the purchases as they are, also when the request carries them: the
 * apps send along what they show. Without a quantity, with the quantity as it stands or a step of 0 they are
 * written to the newest purchase. */
export const PieceChanged = GenericResponse.extend({
  quantity: z.number().int().optional(),
  ignored: z.array(z.enum(['unit_price', 'condition'])).optional(), // sent with a new quantity, not written
  /** The entry's version after the change: the next queued edit of the same entry names it in If-Match. */
  version: ENTRY_VERSION,
  degraded: DEGRADED,
});

export const Minifig = z.looseObject({
  id: z.number().int().nullable(),
  in_sets: z.string().nullable(),
  set_number: z.string().nullable(),
  storage: z.string().nullable(),
  unit_price: z.number().nullable(),
  fig_number: z.string(),
  condition: z.string().nullable(),
  conditions: z.array(z.string()),
  /** Only in the household (attachOwners); alone there are no owners to name. */
  owners: z.array(AccountName).optional(),
  owner_ids: z.array(z.number().int()).optional(),
  avg_purchase_price: z.number().nullable().optional(),
  fig_name: z.string().nullable(),
  quantity: z.number().int(),
  total_quantity: z.number().int().nullable(),
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  source: z.string(),
  set_added_at: time.nullable(),
});

/** A figure from a set's contents (minifigListForSet): the same shape without inventory. */
const SetMinifig = z.looseObject({
  fig_number: z.string(),
  fig_name: z.string(),
  quantity: z.number().int(),
  total_quantity: z.number().int(),
  image_url: z.string().nullable(),
  source: z.string(),
  conditions: z.array(z.string()),
  owners: z.array(AccountName),
});

export const MinifigsResponse = z.looseObject({
  success: z.boolean(),
  total: z.number().int(),
  figs: z.array(Minifig),
  ...NEXT_CURSOR,
  /** Only with `changes=1`: where GET /minifigs/changes continues after this list. */
  changes_cursor: z.string().nullable().optional(),
});

/** `source` names the origin of the list; `error` why the source was disrupted. */
export const SetMinifigsResponse = z.looseObject({
  success: z.boolean(),
  source: z.string(),
  figs: z.array(SetMinifig),
  error: z.string().optional(),
});

const PART_IN_LIST = {
  part_number: z.string(),
  bl_part_number: z.string().nullable(),
  part_name: z.string().nullable(),
  color_id: z.number().int(),
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
  image_url: z.string().nullable(),
  total_quantity: z.number().int(),
  is_spare: z.boolean(),
};

export const Part = z.looseObject({
  ...PART_IN_LIST,
  /** Missing only in the fallback to Rebrickable (parts of a set nobody captured). */
  condition: z.string().nullable().optional(),
  storage: z.string().nullable().optional(),
  category_name: z.string().nullable(),
  /** Only with `order=category`: the category's name the list is sorted by, null without one. */
  category_label: z.string().nullable().optional(),
  image_local: z.string().nullable(),
  /** Only with a set filter: the sets the part comes from. */
  in_sets: z.string().nullable().optional(),
});

const SetPart = z.looseObject({ ...PART_IN_LIST, bl_color_id: z.number().int().nullable() });

export const PartValuationItem = z.looseObject({ ...PIECE, ...PART, ...VALUED });
export const ManualPart = z.looseObject({
  ...PIECE,
  ...PART,
  ...IN_INVENTORY,
  category_name: z.string().nullable(),
  created_at: time.nullable(),
  source: z.string().nullable(),
  version: ENTRY_VERSION,
});

export const PartsResponse = z.looseObject({
  source: z.string().nullable(),
  success: z.boolean(),
  total: z.number().int(),
  page: z.number().int(),
  page_size: z.number().int(),
  parts: z.array(Part),
  degraded: DEGRADED,
  /** Only with `cursor` in the query: the next page's cursor, null on the last page. */
  next_cursor: z.string().nullable().optional(),
  /** Only with `changes=1`: where GET /parts/changes continues after this list; null without a summary. */
  changes_cursor: z.string().nullable().optional(),
});

export const SetPartsResponse = z.looseObject({
  source: z.string().nullable(),
  success: z.boolean(),
  total: z.number().int(),
  page: z.number().int(),
  page_size: z.number().int(),
  parts: z.array(SetPart),
  error: z.string().optional(),
  /** With `error`: rebrickable_key_missing when the server has no key to ask with. */
  code: z.string().optional(),
});

const UsingSet = z.looseObject({
  set_number: z.string(),
  set_name: z.string().nullable().optional(),
  quantity: z.number().int(),
  image_local: z.string().nullable().optional(),
  image_url: z.string().nullable().optional(),
  owner_user_id: z.number().int(),
});

export const UsingSetsResponse = z.looseObject({
  success: z.boolean(),
  item: ComponentHeader.nullable().optional(),
  sets: z.array(UsingSet),
});

/** Deleting moves into the trash; the identifiers bring it back. */
export const MovedToTrash = GenericResponse.extend({ trash: z.array(z.number().int()) });

/** A sign-in's token wish plus the app's request key with its attestation (Base64 DER, leaf first), challenge from
 * POST /auth/bind-nonce: bound to the new token in the same request, answered as `request_key_bound`
 * (docs/SECURITY-DESIGN.md, “Device-bound app tokens”). */
export const withRequestKey = <T extends z.ZodRawShape>(wish: T) => ({
  ...wish,
  request_key: z.strictObject({ chain: z.array(z.string().min(1).max(8192)).min(1).max(8) }).optional(),
});
