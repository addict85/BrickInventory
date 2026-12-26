import {
  WITHOUT_BODY,
  CONDITION,
  IDENTIFIER,
  query,
  queryField,
  PAGE,
  PAGES_DETAIL,
  editConflict,
  type Route,
  CALLERS,
} from './base';
import { z } from 'zod';
import { input } from './input';
import { NewManualPart } from './manualInput';
import {
  Part,
  CsvImportResult,
  DEGRADED,
  PieceChanged,
  ManualPart,
  PartsResponse,
  UsingSetsResponse,
  MovedToTrash,
} from './shared';

export { ManualPart, PieceChanged, Part };

export const PartEditConflict = editConflict(ManualPart);

export const AddPartResponse = z.looseObject({
  success: z.boolean(),
  action: z.string(),
  part_number: z.string(),
  part_name: z.string().nullable().optional(),
  price_from_condition: z.string().nullable().optional(),
});

export const HoldingEntry = z.looseObject({
  total: z.number().int(),
  loose: z.number().int(),
});

export const HoldingResponse = z.looseObject({
  success: z.boolean(),
  holding: z.record(z.string(), HoldingEntry),
});

export const BrickColor = z.looseObject({
  id: z.number().int(),
  name: z.string(),
  hex: z.string().nullable(),
});

export const BrickColorsResponse = z.looseObject({
  success: z.boolean(),
  colors: z.array(BrickColor),
});

export const ManualPartsResponse = z.looseObject({
  success: z.boolean(),
  ...PAGES_DETAIL,
  /** The list carries no acquisitions; the detail view loads them via /acquisitions. */
  parts: z.array(ManualPart),
  degraded: DEGRADED,
});

export const PartsCategory = z.looseObject({
  category_name: z.string().nullable(),
  label: z.string().nullable(),
  unique_parts: z.number().int(),
  total_quantity: z.number().int(),
});

export const PartsCategoriesResponse = z.looseObject({
  success: z.boolean(),
  categories: z.array(PartsCategory),
});

export const PartsFilterColor = z.looseObject({
  color_name: z.string().nullable(),
  color_hex: z.string().nullable(),
  unique_parts: z.number().int(),
  total_quantity: z.number().int(),
});

export const PartsFilterColorsResponse = z.looseObject({
  success: z.boolean(),
  colors: z.array(PartsFilterColor),
});

export const PartsStats = z.looseObject({
  unique_parts: z.number().int(),
  unique_colors: z.number().int(),
  total_parts: z.number().int(),
  manual_parts: z.number().int().optional(),
});

export const PartsStatsResponse = z.looseObject({
  success: z.boolean(),
  stats: PartsStats.nullable(),
});

export const PartColorResponse = z.looseObject({
  image: z.enum(['present', 'rebrickable']).nullable(),
  success: z.boolean(),
  combined: z.boolean(),
  moved: z.number().int(),
  united: z.number().int(),
});

/** A group of the list that is gone: the list's rows are keyed by BrickLink number and color. */
export const RemovedPart = z.looseObject({
  bl_part_number: z.string(),
  color_id: z.number().int(),
});

export const PartsChangesResponse = z.looseObject({
  success: z.boolean(),
  /** true: the cursor no longer applies (another scope, no summary, too many changes): fetch the list whole. */
  reset: z.boolean(),
  /** Where the next call continues; null together with `reset`. */
  cursor: z.string().nullable(),
  parts: z.array(Part),
  removed: z.array(RemovedPart),
});

/** BrickLink color → Rebrickable color; `source` says where the table comes from. */
export const BlColorTable = z.looseObject({
  success: z.literal(true),
  source: z.string(),
  /** Rebrickable color id → BrickLink color number. */
  map: z.record(z.string(), z.number().int()),
  degraded: DEGRADED,
});

export const routes = {
  'GET /api/v2/parts': {
    access: 'login',
    conditional: true,
    response: PartsResponse,
    query: query({
      accounts: queryField.accounts,
      search: queryField.text(),
      /** A second text for the same search, found by either: clients show part names translated. */
      search_also: queryField.text(),
      color: queryField.text(64),
      category: queryField.text(),
      page: queryField.number(),
      page_size: queryField.number(),
      set_number: queryField.text(64),
      exclude_manual: queryField.toggle,
      spare: z.enum(['0', '1', '']),
      with_sets: queryField.toggle,
      storage: queryField.text(),
      order: z.enum(['color', 'name', 'quantity', 'category']),
      /** Keyset pages: empty for the first page, then next_cursor of the previous one. */
      cursor: queryField.text(2000),
      /** With a cursor: count again instead of carrying the first page's total. */
      with_total: queryField.toggle,
      /** Also answer `changes_cursor`, the start for GET /parts/changes (the app's offline list). */
      changes: queryField.toggle,
    }),
  },
  'GET /api/v2/parts/changes': {
    access: 'login',
    clients: CALLERS.appOfflineSync,
    // Bounded without pages: above the cap in changes.ts the answer is a reset and the app fetches the list.
    small: true,
    response: PartsChangesResponse,
    query: query({ accounts: queryField.accounts, since: queryField.text(200) }),
  },
  'GET /api/v2/parts/:partNumber/:colorId/sets': {
    access: 'login',
    small: true,
    response: UsingSetsResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'GET /api/v2/parts/stats': {
    access: 'login',
    response: PartsStatsResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'GET /api/v2/parts/brick-colors': { access: 'login', small: true, response: BrickColorsResponse },
  'GET /api/v2/parts/colors': {
    access: 'login',
    small: true,
    response: PartsFilterColorsResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'GET /api/v2/parts/categories': {
    access: 'login',
    small: true,
    response: PartsCategoriesResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'GET /api/v2/parts/manual': {
    access: 'login',
    conditional: true,
    response: ManualPartsResponse,
    query: query({
      accounts: queryField.accounts,
      search: queryField.text(),
      search_also: queryField.text(),
      storage: queryField.text(),
      ...PAGE,
    }),
  },
  'PUT /api/v2/parts/:partNumber/:colorId/color': {
    access: 'login',
    response: PartColorResponse,
    query: query({ owner: queryField.account }),
    input: z.strictObject({
      color_id: IDENTIFIER.nullable().optional(),
      color_name: input.text(100),
      color_hex: input.colorCode(),
    }),
  },
  'POST /api/v2/parts/owned': {
    access: 'login',
    response: HoldingResponse,
    query: query({ accounts: queryField.accounts }),
    input: z.strictObject({
      parts: z
        .array(
          z.looseObject({
            part_number: z.union([z.string(), z.number()]).optional(),
            color_id: z.union([z.string(), z.number()]).nullable().optional(),
          }),
        )
        .optional(),
    }),
  },
  'POST /api/v2/parts': { access: 'login', response: AddPartResponse, input: NewManualPart },
  'PUT /api/v2/parts/:partNumber/:colorId': {
    access: 'login',
    query: query({ owner: queryField.account }),
    input: z.strictObject({
      quantity: input.quantityOrNothing(0, 100_000).optional(),
      quantity_delta: input.quantitiesDelta(),
      unit_price: input.money('unit_price'),
      condition: CONDITION.nullable().optional(),
    }),
    response: PieceChanged,
    precondition: PartEditConflict,
  },
  'DELETE /api/v2/parts/:partNumber/:colorId': {
    access: 'login',
    input: WITHOUT_BODY,
    response: MovedToTrash,
    query: query({ owner: queryField.account }),
    precondition: PartEditConflict,
  },
  'POST /api/v2/parts/import/csv': { access: 'login', form: true, response: CsvImportResult },
  'GET /api/v2/parts/bl-color-map': {
    access: 'login',
    clients: CALLERS.webFeature,
    small: true,
    response: BlColorTable,
  },
} satisfies Record<string, Route>;
