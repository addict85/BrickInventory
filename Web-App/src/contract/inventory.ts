import { z } from 'zod';
import { input } from './input';
import {
  type Route,
  time,
  Success,
  whole,
  stepUpProof,
  WITHOUT_BODY,
  IDENTIFIER,
  TEXT,
  CONDITION,
  query,
  queryField,
  CALLERS,
  added,
  NEXT_CURSOR,
  PAGE,
  KEYSET,
} from './base';
import { DEGRADED, AcquisitionReply } from './shared';
import { ENGLISH_TRASH_KINDS_FROM, TRASH_DELETE_STEP_UP_FROM } from './version';
/** One account or several, separated by commas (storage locations via the household). */
const STORAGE_ACCOUNTS = z.string().regex(/^[0-9,]{0,200}$/);

export { AcquisitionReply };

export const Acquisition = z.looseObject({
  id: z.number().int(),
  quantity: z.number().int(),
  purchase_price: z.number().nullable().optional(),
  unit_price: z.number().nullable().optional(),
  condition: z.string(),
  created_at: time.nullable(),
  owner_user_id: z.number().int(),
  price_estimated: z.boolean(),
  currency: z.string().nullable(),
  /** The price in the account's currency (rate of the purchase day); null without a price or without a rate. */
  account_price: z.number().nullable(),
});

export const AcquisitionTotals = z.looseObject({
  quantity: z.number().int(),
  /** Sum in `currency`; foreign currencies converted, not included without a rate. Missing without a price. */
  amount: z.number().optional(),
  /** Per piece, weighted by quantity over the priced rows; null without a price. */
  average_price: z.number().nullable(),
  priced_rows: z.number().int(),
  currency: z.string().optional(),
  without_rate: z.number().int().optional(),
});

export const AcquisitionsResponse = z.looseObject({
  success: z.boolean(),
  /** The asking account; missing if reading failed. */
  owner_user_id: z.number().int().optional(),
  acquisitions: z.array(Acquisition),
  totals: AcquisitionTotals,
  degraded: DEGRADED,
});

export const DeleteWithQuantityResponse = z.looseObject({
  success: z.boolean(),
  new_quantity: z.number().int().optional(),
  /** With its last purchase the part or figure itself went to the trash: the entries an undo restores. */
  trash: z.array(z.number().int()).optional(),
});

export const Storage = z.looseObject({
  minifigs: z.number().int().nullable(),
  location: z.string(),
  sets: z.number().int(),
  parts: z.number().int(),
});

export const StorageEntry = z.looseObject({
  id: z.number().int(),
  user_id: z.number().int(),
  name: z.string(),
});

export const StorageEntryResponse = z.looseObject({
  success: z.boolean(),
  location: StorageEntry.nullable(),
});

export const StorageResponse = z.looseObject({
  success: z.boolean(),
  storage: z.string().nullable().optional(),
  changed: z.number().int().optional(),
});

export const StorageDefaultResponse = z.looseObject({
  success: z.boolean(),
  preset: StorageEntry.nullable(),
});

export const StorageStockResponse = z.looseObject({
  success: z.boolean(),
  locations: z.array(StorageEntry),
  preset: StorageEntry.nullable(),
});

export const StoragesResponse = z.looseObject({
  success: z.boolean(),
  locations: z.array(Storage),
});

/** `teil`/`figur` are the stored kinds the released app compares; a client with X-App-Api >= 3 gets
 * `part`/`minifig` (ENGLISH_TRASH_KINDS_FROM). */
// compat: trash-kinds-old-app
// German on purpose: stored trash kinds, read by the released app
const TrashKind = z.enum(['set', 'teil', 'figur', 'part', 'minifig']).meta({
  description: 'below X-App-Api 3 the stored German kinds; from 3 on part and minifig instead',
});

export const TrashEntry = z.looseObject({
  id: whole,
  type: TrashKind,
  number: z.string(),
  color_id: whole.nullable(),
  /** English, as in the catalog, for the client to translate; empty without a colour. */
  color_name: z.string(),
  label: z.string().nullable(),
  count: whole,
  user_id: whole,
  deleted_at: time,
  purge_at: time,
});
export const Trash = z.looseObject({
  success: z.literal(true),
  entries: z.array(TrashEntry),
  /** How many entries the trash (or the search) has in all: without `cursor` at most the newest 500 come. */
  ...added({ total: whole }),
  ...NEXT_CURSOR,
});
export const Restored = z.looseObject({
  success: z.literal(true),
  type: TrashKind,
  number: z.string(),
  user_id: whole,
});
export const TrashEmptied = z.looseObject({ success: z.literal(true), removed: whole });
/** What «Rückgängig» of a CSV import took back: rows removed, quantities reduced, overwritten alerts restored. */
export const CsvImportUndone = z.looseObject({
  success: z.literal(true),
  removed: whole,
  reduced: whole,
  restored: whole,
});
/** What "empty inventory" put into the trash, with the identifiers for restoring. */
export const HoldingCleared = z.looseObject({
  success: z.literal(true),
  sets: whole,
  parts: whole,
  minifigs: whole,
  trash: z.array(whole),
});

/** The price is called purchase_price for sets, otherwise unit_price; the app sends both. */
const AcquisitionChange = z.strictObject({
  quantity: input.quantityOrNothing(1, 100_000),
  purchase_price: input.money('purchase_price'),
  unit_price: input.money('unit_price'),
  condition: CONDITION.nullable().optional(),
  date: TEXT(40).nullable().optional(),
  owner_user_id: IDENTIFIER.nullable().optional(),
  from_user_id: IDENTIFIER.nullable()
    .optional()
    .meta({ deprecated: true, description: 'not evaluated: the owner comes from the row' }),
});

/** The app's offline outbox, several waiting edits in one request (routes/api/outbox.ts). Each item is the single
 * request it stands for: method, path with query, body, If-Match and its own Idempotency-Key. */
const OutboxBatchRequest = z.strictObject({
  items: z
    .array(
      z.strictObject({
        // The rule of the Idempotency-Key header (src/idempotency/service.ts KEY_PATTERN).
        key: z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/),
        method: z.enum(['POST', 'PUT', 'DELETE']),
        path: z
          .string()
          .max(600)
          .regex(/^\/api\/v2\/[^#]*$/),
        body: z.record(z.string(), z.unknown()).optional(),
        if_match: z.string().max(40).optional(),
      }),
    )
    .min(1)
    .max(50),
});

/** One result per item, in the order sent: the status and body the single request would have answered. */
export const OutboxBatchResponse = z.looseObject({
  success: z.literal(true),
  results: z.array(
    z.looseObject({
      key: z.string(),
      status: z.number().int(),
      body: z.unknown(),
    }),
  ),
});

export const routes = {
  'POST /api/v2/outbox/batch': {
    access: 'login',
    clients: CALLERS.appDevice,
    input: OutboxBatchRequest,
    response: OutboxBatchResponse,
  },
  'GET /api/v2/sets/:setNumber/acquisitions': {
    access: 'login',
    small: true,
    response: AcquisitionsResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'GET /api/v2/parts/:partNumber/:colorId/acquisitions': {
    access: 'login',
    small: true,
    response: AcquisitionsResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'GET /api/v2/minifigs/:figNumber/acquisitions': {
    access: 'login',
    small: true,
    response: AcquisitionsResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'GET /api/v2/storage/locations': {
    access: 'login',
    small: true,
    response: StorageStockResponse,
    query: query({
      owner: STORAGE_ACCOUNTS,
      accounts: queryField.accounts.meta({
        deprecated: true,
        description: 'not evaluated: the list follows the permission',
      }),
    }),
  },
  'GET /api/v2/storage': {
    access: 'login',
    small: true,
    response: StoragesResponse,
    query: query({ accounts: queryField.accounts }),
  },
  'PUT /api/v2/minifigs/:figNumber/storage': {
    access: 'login',
    input: z.strictObject({ storage: TEXT().nullable().optional() }),
    response: StorageResponse,
  },
  'PUT /api/v2/sets/:setNumber/acquisitions/:id': {
    access: 'login',
    response: AcquisitionReply,
    input: AcquisitionChange,
  },
  'DELETE /api/v2/sets/:setNumber/acquisitions/:id': {
    access: 'login',
    input: WITHOUT_BODY,
    response: AcquisitionReply,
  },
  'PUT /api/v2/parts/:partNumber/:colorId/acquisitions/:id': {
    access: 'login',
    response: AcquisitionReply,
    input: AcquisitionChange,
  },
  'DELETE /api/v2/parts/:partNumber/:colorId/acquisitions/:id': {
    access: 'login',
    input: WITHOUT_BODY,
    response: DeleteWithQuantityResponse,
  },
  'PUT /api/v2/minifigs/:figNumber/acquisitions/:id': {
    access: 'login',
    response: AcquisitionReply,
    input: AcquisitionChange,
  },
  'DELETE /api/v2/minifigs/:figNumber/acquisitions/:id': {
    access: 'login',
    input: WITHOUT_BODY,
    response: DeleteWithQuantityResponse,
  },
  'PUT /api/v2/sets/:setNumber/storage': {
    access: 'login',
    input: z.strictObject({ storage: TEXT().nullable().optional() }),
    response: StorageResponse,
  },
  'PUT /api/v2/parts/:partNumber/:colorId/storage': {
    access: 'login',
    input: z.strictObject({ storage: TEXT().nullable().optional() }),
    response: StorageResponse,
  },
  'POST /api/v2/storage/locations': {
    access: 'login',
    input: z.strictObject({ name: TEXT().optional(), owner: IDENTIFIER.optional() }),
    response: StorageEntryResponse,
    query: query({ owner: STORAGE_ACCOUNTS }),
  },
  'PUT /api/v2/storage/locations/:id': {
    access: 'login',
    input: z.strictObject({ name: TEXT().optional(), owner: IDENTIFIER.optional() }),
    response: StorageEntryResponse,
    query: query({ owner: STORAGE_ACCOUNTS }),
  },
  'DELETE /api/v2/storage/locations/:id': {
    access: 'login',
    input: WITHOUT_BODY,
    response: StorageResponse,
    query: query({ owner: STORAGE_ACCOUNTS }),
  },
  'PUT /api/v2/storage/default': {
    access: 'login',
    input: z.strictObject({ id: IDENTIFIER.nullable().optional() }),
    response: StorageDefaultResponse,
  },
  'GET /api/v2/trash': {
    access: 'login',
    response: Trash,
    query: query({ search: queryField.text(), ...PAGE, ...KEYSET }),
    // compat: trash-kinds-old-app
    legacy: { entry: 'trash-kinds-old-app', appBelow: ENGLISH_TRASH_KINDS_FROM },
  },
  'POST /api/v2/trash/:id/restore': { access: 'login', input: WITHOUT_BODY, response: Restored },
  'DELETE /api/v2/trash/:id': {
    access: 'login',
    response: Success,
    ...stepUpProof(),
    // compat: trash-delete-without-step-up
    legacy: { entry: 'trash-delete-without-step-up', appBelow: TRASH_DELETE_STEP_UP_FROM },
  },
  'DELETE /api/v2/trash': { access: 'login', response: TrashEmptied, ...stepUpProof() },
  'DELETE /api/v2/inventory': { access: 'login', response: HoldingCleared, ...stepUpProof() },
  // `import_id` comes with the response of the import (parts, minifigures, wishlist, price alerts).
  'POST /api/v2/imports/undo': {
    access: 'login',
    clients: CALLERS.webFeature,
    input: z.strictObject({ import_id: z.string().regex(/^\d{1,20}$/) }),
    response: CsvImportUndone,
  },
} satisfies Record<string, Route>;
