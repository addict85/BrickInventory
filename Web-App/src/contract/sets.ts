import { z } from 'zod';
import { LARGEST_ID } from '../infra/validate';
import { input } from './input';
import {
  AccountName,
  type Route,
  time,
  whole,
  WITHOUT_BODY,
  IDENTIFIER,
  CONDITION,
  TEXT,
  query,
  Q,
  CALLERS,
} from './base';
import {
  BrickLinkRef,
  CsvImportResult,
  DEGRADED,
  GenericResponse,
  SetMinifigsResponse,
  SetPartsResponse,
  MovedToTrash,
  TILE_VALUES,
} from './shared';

export { GenericResponse, SetMinifigsResponse, SetPartsResponse };

export const AddSetResponse = z.looseObject({
  success: z.boolean(),
  action: z.string(),
  set_number: z.string(),
  name: z.string().nullable().optional(),
  catalog_pending: z.boolean().optional(),
  /** pending: created, a job is still fetching catalog, image or market price. */
  supplement: z.enum(['pending', 'done']).optional(),
  owner_user_id: z.number().int().optional(),
  is_self: z.boolean().optional(),
});

export const BarcodeResponse = z.looseObject({
  success: z.boolean(),
  set_number: z.string(),
  name: z.string().nullable(),
  year: z.number().int().nullable(),
  pieces: z.number().int().nullable(),
  theme: z.string().nullable(),
  minifigs: z.number().int().nullable(),
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  source: z.string().nullable(),
  uncertain: z.boolean(),
});

export const Instruction = z.looseObject({
  downloaded_at: time.nullable().optional(),
  fetched_at: time.nullable().optional(),
  set_number: z.string(),
  user_id: z.number().int().nullable().optional(),
  id: z.number().int(),
  url: z.string(),
  description: z.string().nullable(),
  local_path: z.string().nullable(),
  is_manual: z.boolean(),
});

export const MoveSetResponse = z.looseObject({
  success: z.boolean(),
  set_number: z.string(),
  quantity: z.number().int(),
  acquisitions: z.number().int(),
  merged: z.boolean(),
  parts: z.number().int(),
  minifigs: z.number().int(),
  instructions: z.number().int(),
  source_emptied: z.boolean(),
  from_user_id: z.number().int(),
  to_user_id: z.number().int(),
});

export const PriceAlert = z.looseObject({
  set_number: z.string(),
  condition: z.string(),
  direction: z.string(),
  threshold: z.number(),
  currency_code: z.string(),
  triggered: z.boolean(),
  last_triggered_at: time.nullable(),
  last_price: z.number().nullable(),
  name: z.string().nullable().optional(),
  image_local: z.string().nullable().optional(),
  image_url: z.string().nullable().optional(),
  set_img_url: z.string().nullable().optional(),
  owns: z.boolean(),
});

export const PendingAlertsResponse = z.looseObject({
  success: z.boolean(),
  alerts: z.array(PriceAlert),
  now: time.nullable(),
});

export const PriceAlertResponse = z.looseObject({
  success: z.boolean(),
  alert: PriceAlert.nullable().optional(),
  removed: z.number().int().optional(),
});

export const PriceAlertsResponse = z.looseObject({
  success: z.boolean(),
  alerts: z.array(PriceAlert),
});

export const SetItem = z.looseObject({
  acq_count: z.number().int(),
  last_purchase: time.nullable().optional(),
  owner_ids: z.array(z.number().int()).optional(),
  id: z.number().int().optional(),
  storage_id: z.number().int().nullable().optional(),
  updated_at: time.nullable().optional(),
  user_id: z.number().int().optional(),
  set_number: z.string(),
  name: z.string().nullable(),
  year: z.number().int().nullable(),
  theme: z.string().nullable(),
  pieces: z.number().int().nullable(),
  minifigs: z.number().int().nullable(),
  quantity: z.number().int(),
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  added_at: time.nullable(),
  condition: z.string().nullable(),
  storage: z.string().nullable(),
  conditions: z.array(z.string()),
  /** Only in the household (attachOwners); alone there are no owners to name. */
  owners: z.array(AccountName).optional(),
  max_purchase_price: z.number().nullable(),
  avg_purchase_price: z.number().nullable(),
  purchase_price_estimated: z.boolean().nullable().optional(),
  used_count: z.number().int(),
  instructions: z.array(Instruction),
  bricklink: BrickLinkRef.nullable().optional(),
  price_comparison_url: z.string().nullable().optional(),
  /** The purchase price of the whole quantity and the tile's numbers, computed by the server. */
  purchase_total: z.number().nullable(),
  ...TILE_VALUES,
});

export const SetExistsResponse = z.looseObject({
  success: z.boolean(),
  exists: z.boolean(),
  set_number: z.string(),
  owner_user_id: z.number().int().nullable().optional(),
  /** Only if the set exists in the scope. */
  is_self: z.boolean().optional(),
});

export const SetInfoResponse = z.looseObject({
  image_local: z.string().nullable().optional(),
  image_url: z.string().nullable().optional(),
  minifigs: z.number().int().nullable().optional(),
  pieces: z.number().int().nullable().optional(),
  theme: z.string().nullable().optional(),
  year: z.number().int().nullable().optional(),
  success: z.boolean(),
  set_number: z.string(),
  name: z.string().nullable(),
  in_catalog: z.boolean(),
});

export const SetResponse = z.looseObject({
  success: z.boolean(),
  set: SetItem.nullable(),
});

/** Why a set has no automatic instructions: still searching, source unreachable, or none. A route of its
 * own, so the set detail stays the same for the app. */
export const InstructionFetch = z.looseObject({
  success: z.literal(true),
  state: z.enum(['none', 'pending', 'unreachable']),
});

export const SetsResponse = z.looseObject({
  success: z.boolean(),
  /** The rows of this response, not the matching sets: that is `total`. */
  count: z.number().int().meta({
    deprecated: true,
    description:
      'Rows in this response (sets.length), not the number of matching sets; deprecated, dropped with API version 3; use total for the matching sets or sets.length for this page instead',
  }),
  sets: z.array(SetItem),
  /** All sets matching the filter, beyond this page and beyond the unpaged limit. */
  total: z.number().int(),
  /** Only on the first page of a paged fetch. */
  themes: z.array(z.string()).optional(),
  /** Only with `cursor` in the query: the next page's cursor, null on the last page. */
  next_cursor: z.string().nullable().optional(),
  /** Only with `changes=1`: where GET /sets/changes continues after this list. */
  changes_cursor: z.string().nullable().optional(),
});

export const SetsChangesResponse = z.looseObject({
  success: z.boolean(),
  /** true: the cursor no longer applies (another scope, too many changes, a catalog or rate run): fetch the list whole. */
  reset: z.boolean(),
  /** Where the next call continues; null together with `reset`. */
  cursor: z.string().nullable(),
  sets: z.array(SetItem),
  /** Set numbers that left the list. */
  removed: z.array(z.string()),
});

/** 202: loading happens in the job process (job `instructions`); the list is the state before loading. */
export const InstructionsLoaded = z.looseObject({
  success: z.literal(true),
  count: whole,
  instructions: z.array(Instruction),
  job_id: z.string().nullable(),
});
export const PdfJob = z.looseObject({ success: z.literal(true), jobId: z.string() });

const textOrNull = (max: number) => z.string().max(max).nullish();
/** The job draws every row and loads images: number and size are limited. */
export const PdfInput = z.strictObject({
  sets: z
    .array(z.object({ set_number: z.string().trim().min(1).max(32), name: textOrNull(500) }))
    .max(1000)
    .optional(),
  parts: z
    .array(
      z.object({
        part_number: z.string().trim().min(1).max(64),
        bl_part_number: textOrNull(64),
        part_name: textOrNull(500),
        color_name: textOrNull(100),
        color_hex: z
          .string()
          .regex(/^#?[0-9A-Fa-f]{0,8}$/)
          .nullish(),
        color_id: z.number().int().min(-1).max(LARGEST_ID).nullish(),
        quantity: z.union([z.number().int().min(1).max(9999), z.string().regex(/^[1-9]\d{0,3}$/)]),
        is_fig: z.union([z.boolean(), z.number()]).nullish(),
        image_url: textOrNull(2048),
        image_local: textOrNull(512),
      }),
    )
    .max(5000)
    .optional(),
});
/** The state of a PDF job; the app polls it until it is finished. */
export const PdfState = z.looseObject({
  success: z.literal(true),
  status: z.string(),
  error: z.string().nullable(),
  etaSeconds: z.number().nullable(),
  missingImages: z.number().int().nullable(),
});

/** The set import runs in the background; right away it is known how many rows and which sets already exist. */
export const SetCsvImportStarted = z.looseObject({
  success: z.boolean(),
  total: whole,
  /** false for `check`: only counted, nothing started. */
  started: z.boolean(),
  existing: whole,
  existing_numbers: z.array(z.string()),
  skipped: whole.optional(),
  skipped_hint: z.string().optional(),
  /** Only for `check`: what the import would write, before anything is written. */
  preview: z
    .looseObject({
      new_rows: whole,
      increased_rows: whole,
      errors: z
        .array(z.looseObject({ row: whole.nullable(), set_number: z.string(), code: z.string(), error: z.string() }))
        .max(500),
    })
    .optional(),
  /** Only for `check`: lines the reader could not use at all. */
  skipped_rows: z.array(whole).max(500).optional(),
});

/** What «Import rückgängig» took back: sets the run created (now in the trash) and sets it topped up. */
export const SetCsvImportUndone = GenericResponse.extend({ sets_removed: whole, sets_reduced: whole });

/** `count` part kinds, `pieces` their total quantity. */
export const PartsLoaded = z.looseObject({ success: z.literal(true), count: whole, pieces: whole });

export const InstructionUploaded = GenericResponse.extend({
  instruction: z.looseObject({ url: z.string(), description: z.string().nullable(), local_path: z.string() }),
});

/** What a reduction removed; the UI names the purchase and offers undo via `papierkorb`. */
export const QuantityChanged = GenericResponse.extend({
  /** null: written but not read back (see degraded). */
  quantity: whole.nullable(),
  trash: z.number().int().optional(),
  degraded: DEGRADED,
  dropped: z
    .array(
      z.looseObject({
        id: whole,
        quantity: whole,
        purchase_price: z.number().nullable(),
        currency: z.string().nullable(),
        price_estimated: z.boolean(),
        condition: z.string(),
        date: z.string().nullable(),
      }),
    )
    .optional(),
});

/** A new set; the same fields for the stream (add-stream). */
const NewSet = z.strictObject({
  // Older apps send the number as a number; a missing one keeps the code acquireSet() raised.
  set_number: input.requiredText(64, 'invalid', 'set_number_required', { type: ['string', 'integer'] }),
  quantity: input.pieceCount(),
  purchase_price: input.money('purchase_price'),
  condition: CONDITION.nullable().optional(),
  owner_user_id: IDENTIFIER.nullable().optional(),
  storage: TEXT().nullable().optional(),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable()
    .optional(),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

export const routes = {
  'GET /api/v2/sets/info/:setNumber': { access: 'login', response: SetInfoResponse },
  'GET /api/v2/sets': {
    access: 'login',
    conditional: true,
    response: SetsResponse,
    query: query({
      accounts: Q.accounts,
      search: Q.text(),
      theme: Q.text(),
      sort: Q.text(40),
      page: Q.number(),
      page_size: Q.number(),
      storage: Q.text(),
      /** Keyset pages in the order of the added date or a value sort: empty for the first page, then next_cursor. */
      cursor: Q.text(2000),
      /** With a cursor: count again instead of carrying the first page's total. */
      with_total: Q.toggle,
      /** Also answer `changes_cursor`, the start for GET /sets/changes (the app's offline list). */
      changes: Q.toggle,
    }),
  },
  'GET /api/v2/sets/changes': {
    access: 'login',
    clients: CALLERS.appOfflineSync,
    response: SetsChangesResponse,
    query: query({ accounts: Q.accounts, since: Q.text(200) }),
  },
  'GET /api/v2/sets/:setNumber': { access: 'login', response: SetResponse, query: query({ accounts: Q.accounts }) },
  'GET /api/v2/sets/:setNumber/instructions/fetch': {
    access: 'login',
    clients: CALLERS.webFeature,
    small: true,
    response: InstructionFetch,
  },
  'GET /api/v2/alerts/pending': {
    access: 'login',
    small: true,
    response: PendingAlertsResponse,
    query: query({ since: Q.text(40) }),
  },
  'GET /api/v2/alerts': { access: 'login', small: true, response: PriceAlertsResponse },
  'GET /api/v2/sets/:setNumber/alert': {
    access: 'login',
    clients: CALLERS.webSingleRead,
    small: true,
    response: PriceAlertsResponse,
  },
  'GET /api/v2/sets/:setNumber/parts-list': { access: 'login', small: true, response: SetPartsResponse },
  'GET /api/v2/sets/:setNumber/minifigs-list': { access: 'login', small: true, response: SetMinifigsResponse },
  'GET /api/v2/sets/exists/:setNumber': { access: 'login', clients: CALLERS.appFeature, response: SetExistsResponse },
  'GET /api/v2/sets/barcode/:barcode': { access: 'login', response: BarcodeResponse },
  'POST /api/v2/sets/:setNumber/instructions/upload': {
    access: 'login',
    response: InstructionUploaded,
    form: true,
    input: z.strictObject({ description: TEXT(500).optional() }),
  },
  'DELETE /api/v2/sets/:setNumber/instructions/:id': {
    access: 'login',
    input: WITHOUT_BODY,
    response: GenericResponse,
  },
  'POST /api/v2/sets': { access: 'login', clients: CALLERS.appDevice, response: AddSetResponse, input: NewSet },
  'PUT /api/v2/sets/:setNumber': {
    access: 'login',
    input: z.strictObject({
      quantity: input.quantityOrNothing(0, 100_000).optional(),
      quantity_delta: input.quantitiesDelta(),
      purchase_price: input.money('purchase_price'),
      condition: CONDITION.nullable().optional(),
      owner_user_id: IDENTIFIER.nullable().optional(),
    }),
    response: QuantityChanged,
  },
  'DELETE /api/v2/sets/:setNumber': {
    access: 'login',
    input: WITHOUT_BODY,
    response: MovedToTrash,
    query: query({ accounts: Q.accounts }),
  },
  'PUT /api/v2/sets/:setNumber/alert': {
    access: 'login',
    input: z.strictObject({
      direction: z.enum(['below', 'above']),
      threshold: input.money('threshold', { nullable: false }),
      condition: CONDITION.optional(),
    }),
    response: PriceAlertResponse,
  },
  'DELETE /api/v2/sets/:setNumber/alert': {
    access: 'login',
    input: WITHOUT_BODY,
    response: PriceAlertResponse,
    query: query({ condition: z.enum(['N', 'U', 'n', 'u']) }),
  },
  'POST /api/v2/sets/:setNumber/move': {
    access: 'login',
    clients: CALLERS.appFeature,
    input: z.strictObject({
      from_user_id: IDENTIFIER.nullable().optional(),
      to_user_id: IDENTIFIER,
      acquisition_ids: z.array(IDENTIFIER).max(10_000).nullable().optional(),
    }),
    response: MoveSetResponse,
  },
  'POST /api/v2/sets/import/csv': {
    access: 'login',
    form: true,
    response: SetCsvImportStarted,
    query: query({ check: Q.toggle }),
  },
  'POST /api/v2/sets/import/csv/undo': {
    access: 'login',
    clients: CALLERS.webFeature,
    input: WITHOUT_BODY,
    response: SetCsvImportUndone,
  },
  'POST /api/v2/alerts/import/csv': { access: 'login', form: true, response: CsvImportResult },
  'POST /api/v2/sets/:setNumber/instructions': {
    access: 'login',
    clients: CALLERS.webFeature,
    input: WITHOUT_BODY,
    response: InstructionsLoaded,
  },
  'POST /api/v2/sets/partslist-pdf': { access: 'login', response: PdfJob, input: PdfInput },
  'GET /api/v2/sets/partslist-pdf/status/:jobId': { access: 'login', response: PdfState },
  'GET /api/v2/sets/partslist-pdf/download/:jobId': { access: 'login', kind: 'pdf' },
  'GET /api/v2/sets/partslist-pdf/stream/:jobId': { access: 'login', kind: 'stream', event: PdfState },
  'POST /api/v2/sets/add-stream': { access: 'login', kind: 'stream', input: NewSet },
  'GET /api/v2/sets/export/rebrickable': { access: 'login', clients: CALLERS.webFeature, kind: 'csv' },
  'POST /api/v2/sets/:setNumber/parts': {
    access: 'login',
    clients: CALLERS.webFeature,
    input: WITHOUT_BODY,
    response: PartsLoaded,
  },
} satisfies Record<string, Route>;
