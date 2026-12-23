import {
  WITHOUT_BODY,
  TEXT,
  CONDITION,
  query,
  queryField,
  PAGE,
  PAGES_DETAIL,
  KEYSET,
  NEXT_CURSOR,
  editConflict,
  type Route,
  CALLERS,
} from './base';
import { z } from 'zod';
import { input } from './input';
import { NewManualMinifig } from './manualInput';
import {
  CsvImportResult,
  DEGRADED,
  ManualMinifig,
  PieceChanged,
  Minifig,
  MinifigsResponse,
  UsingSetsResponse,
  MovedToTrash,
} from './shared';

export { ManualMinifig, PieceChanged };

export const MinifigEditConflict = editConflict(ManualMinifig);

export const AddMinifigResponse = z.looseObject({
  success: z.boolean(),
  action: z.string(),
  fig_number: z.string(),
  fig_name: z.string().nullable().optional(),
  price_from_condition: z.string().nullable().optional(),
});

export const ManualFigsResponse = z.looseObject({
  success: z.boolean(),
  ...PAGES_DETAIL,
  ...NEXT_CURSOR,
  /** The list carries no acquisitions; the detail view loads them via /acquisitions. */
  figs: z.array(ManualMinifig),
  degraded: DEGRADED,
});

export const MinifigStats = z.looseObject({
  unique_figs: z.number().int(),
  types: z.number().int(),
  total_quantity: z.number().int(),
  manual: z.number().int(),
});

export const MinifigStatsResponse = z.looseObject({
  success: z.boolean(),
  stats: MinifigStats,
});

/** A figure's parts from the Rebrickable catalog; `source` says from where. */
export const MinifigPartRow = z.looseObject({
  part_number: z.string(),
  bl_part_number: z.string(),
  part_name: z.string().nullable(),
  color_id: z.number().int(),
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
  is_spare: z.boolean(),
  quantity: z.number().int(),
  image_url: z.string().nullable(),
});
export const MinifigParts = z.looseObject({
  success: z.literal(true),
  source: z.string(),
  parts: z.array(MinifigPartRow),
});

/** A group that left the list: groups are keyed by LOWER(TRIM(fig_number)) and source. */
export const RemovedFig = z.looseObject({
  fig_key: z.string(),
  source: z.string(),
});

export const MinifigsChangesResponse = z.looseObject({
  success: z.boolean(),
  /** true: the cursor no longer applies (another scope, too many changes, a catalog run): fetch the list whole. */
  reset: z.boolean(),
  /** Where the next call continues; null together with `reset`. */
  cursor: z.string().nullable(),
  figs: z.array(Minifig),
  removed: z.array(RemovedFig),
});

export const routes = {
  'GET /api/v2/minifigs': {
    access: 'login',
    conditional: true,
    response: MinifigsResponse,
    query: query({
      accounts: queryField.accounts,
      search: queryField.text(),
      source: queryField.text(20),
      set_number: queryField.text(64),
      page: queryField.number(),
      page_size: queryField.number(),
      ...KEYSET,
      /** Also answer `changes_cursor`, the start for GET /minifigs/changes (the app's offline list). */
      changes: queryField.toggle,
    }),
  },
  'GET /api/v2/minifigs/changes': {
    access: 'login',
    clients: CALLERS.appOfflineSync,
    // Bounded without pages: above the cap in changes.ts the answer is a reset and the app fetches the list.
    small: true,
    response: MinifigsChangesResponse,
    query: query({ accounts: queryField.accounts, since: queryField.text(200), source: queryField.text(20) }),
  },
  'GET /api/v2/minifigs/:figNumber/sets': {
    access: 'login',
    small: true,
    response: UsingSetsResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'GET /api/v2/minifigs/manual': {
    access: 'login',
    conditional: true,
    response: ManualFigsResponse,
    query: query({ accounts: queryField.accounts, search: queryField.text(), ...PAGE, ...KEYSET }),
  },
  'GET /api/v2/minifigs/stats': {
    access: 'login',
    response: MinifigStatsResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'POST /api/v2/minifigs': { access: 'login', response: AddMinifigResponse, input: NewManualMinifig },
  'PUT /api/v2/minifigs/:figNumber': {
    access: 'login',
    query: query({ owner: queryField.account }),
    input: z.strictObject({
      quantity: input.quantityOrNothing(0, 100_000).optional(),
      quantity_delta: input.quantitiesDelta(),
      unit_price: input.money('unit_price'),
      condition: CONDITION.nullable().optional(),
      // Only bounded: the app sends the stored number back with every edit, and numbers imported
      // before the format check (input.optionalItemNumber) must not block a quantity change.
      bl_fig_number: TEXT(40).nullable().optional(),
    }),
    response: PieceChanged,
    precondition: MinifigEditConflict,
  },
  'DELETE /api/v2/minifigs/:figNumber': {
    access: 'login',
    input: WITHOUT_BODY,
    response: MovedToTrash,
    query: query({ owner: queryField.account }),
    precondition: MinifigEditConflict,
  },
  'POST /api/v2/minifigs/import/csv': { access: 'login', form: true, response: CsvImportResult },
  'GET /api/v2/minifigs/:figNumber/parts': {
    access: 'login',
    clients: CALLERS.webFeature,
    small: true,
    response: MinifigParts,
  },
} satisfies Record<string, Route>;
