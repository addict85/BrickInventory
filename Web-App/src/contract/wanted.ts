import { z } from 'zod';
import { input } from './input';
import {
  type Route,
  time,
  whole,
  WITHOUT_BODY,
  IDENTIFIER,
  TEXT,
  CONDITION,
  query,
  queryField,
  PAGE,
  PAGES_DETAIL,
  KEYSET,
  NEXT_CURSOR,
  CALLERS,
} from './base';
import { CsvImportResult, DEGRADED, GenericResponse } from './shared';

/** A hand correction to the wanted-list preview; the import matches `bl_id` against the entry at `index`. */
export const WantedCorrection = z.object({
  index: z.number().int().min(0),
  bl_id: z.string().max(64),
  kind: z.enum(['part', 'fig', 'set']),
  rb_id: z.string().max(64).nullish(),
  rb_color: z.number().int().nullish(),
  quantity: z.number().optional(),
  condition: z.string().max(16).nullish(),
  purchase_price: z.number().nullish(),
});

export const CurrentPrice = z.looseObject({
  condition: z.string(),
  avg_price: z.number().nullable().optional(),
  min_price: z.number().nullable().optional(),
  max_price: z.number().nullable().optional(),
  fetched_at: time.nullable().optional(),
});

export const CurrentByCondition = z.looseObject({
  N: CurrentPrice.nullable().optional(),
  U: CurrentPrice.nullable().optional(),
});

export const WantedItemAlert = z.looseObject({
  direction: z.string(),
  threshold: z.number(),
  triggered: z.boolean(),
});

export const WantedItem = z.looseObject({
  theme_id: z.number().int().nullable(),
  set_number: z.string(),
  condition: z.string(),
  created_at: time,
  user_id: z.number().int(),
  name: z.string().nullable(),
  year: z.number().int().nullable(),
  num_parts: z.number().int().nullable(),
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  market_price: z.number().nullable(),
  currency: z.string(),
  owned: z.boolean(),
  alarm: WantedItemAlert.nullable(),
  price_comparison_url: z.string().nullable(),
});

export const WantedListResponse = z.looseObject({
  success: z.boolean(),
  ...PAGES_DETAIL,
  item: z.array(WantedItem),
  ...NEXT_CURSOR,
});

export const WantedItemReply = z.looseObject({
  success: z.boolean(),
  was_new: z.boolean(),
  item: WantedItem.nullable(),
});

export const WantedItemOwnerReply = z.looseObject({
  success: z.boolean(),
  moved: z.boolean(),
  merged: z.boolean(),
  owner_user_id: z.number().int().nullable(),
});

export const WantedItemPricesResponse = z.looseObject({
  success: z.boolean(),
  set_number: z.string(),
  currency: z.string(),
  current: CurrentByCondition,
  degraded: DEGRADED,
});

export const WantedItemTakeoverResponse = z.looseObject({
  catalog_pending: z.boolean().optional(),
  name: z.string().nullable().optional(),
  success: z.boolean(),
  action: z.string().nullable(),
  set_number: z.string().nullable(),
});

/** Reading in a BrickLink wanted list; with `preview` without saving. */
export const WantedXmlResult = z.looseObject({
  success: z.literal(true),
  preview: z.boolean(),
  parsed: whole,
  created: whole,
  topped_up: whole,
  failed: whole,
  items: z.array(
    z.looseObject({
      kind: z.string(),
      bl_id: z.string(),
      quantity: whole,
      outcome: z.string(),
      bl_color: whole.nullable().optional(),
      rb_id: z.string().nullable().optional(),
      rb_color: whole.nullable().optional(),
      color_name: z.string().nullable().optional(),
      color_hex: z.string().nullable().optional(),
      confidence: z.enum(['mapped', 'same_number', 'catalog_match', 'rebrickable', 'corrected']).nullable().optional(),
      condition: z.string().nullable().optional(),
      max_price: z.number().nullable().optional(),
      name: z.string().nullable().optional(),
      name_guessed: z.boolean().optional(),
      image: z.string().nullable().optional(),
      reason: z.string().nullable().optional(),
      reason_code: z.enum(['number_unknown', 'color_unknown']).nullable().optional(),
    }),
  ),
  open: z.array(z.looseObject({ kind: z.string(), bl_id: z.string(), bl_color: whole.nullable().optional() })),
  foreign_types: z.record(z.string(), whole).optional(),
  without_number: whole.optional(),
  levels: z.record(z.string(), whole).optional(),
  color_pending: whole.optional(),
  default_condition: z.string().optional(),
  aborted: z.boolean().optional(),
  corrections: z.looseObject({ applied: whole, rejected: z.array(WantedCorrection) }).optional(),
  rebrickable: z
    .looseObject({
      asked: whole,
      found: whole,
      filter_ineffective: z.boolean(),
      aborted: z.enum(['quota', 'no_key', 'failure']).optional(),
    })
    .optional(),
});

export const WantedItemDeleted = GenericResponse.extend({ deleted: whole });

export const routes = {
  'GET /api/v2/wanted': {
    access: 'login',
    conditional: true,
    response: WantedListResponse,
    query: query({
      accounts: queryField.accounts,
      search: queryField.text(),
      condition: z.enum(['N', 'U', 'n', 'u', '']),
      sort: queryField.text(40),
      ...PAGE,
      ...KEYSET,
    }),
  },
  'GET /api/v2/wanted/:setNumber/prices': { access: 'login', small: true, response: WantedItemPricesResponse },
  'POST /api/v2/wanted': {
    access: 'login',
    input: z.strictObject({
      set_number: TEXT(40),
      condition: CONDITION.nullable().optional(),
      owner_user_id: IDENTIFIER.nullable().optional(),
    }),
    response: WantedItemReply,
  },
  'PUT /api/v2/wanted/:setNumber/:condition/owner': {
    access: 'login',
    input: z.strictObject({ owner_user_id: IDENTIFIER.nullable().optional(), new_owner: IDENTIFIER }),
    response: WantedItemOwnerReply,
  },
  'DELETE /api/v2/wanted/:setNumber/:condition': {
    access: 'login',
    input: WITHOUT_BODY,
    response: WantedItemDeleted,
    query: query({ owner_user_id: queryField.account }),
  },
  'POST /api/v2/wanted/:setNumber/:condition/take-over': {
    access: 'login',
    response: WantedItemTakeoverResponse,
    input: z.strictObject({
      quantity: input.pieceCount(),
      purchase_price: input.money('purchase_price'),
      condition: CONDITION.nullable().optional(),
      owner_user_id: IDENTIFIER.nullable().optional(),
      storage: TEXT().nullable().optional(),
    }),
  },
  'POST /api/v2/wanted/import/csv': {
    access: 'login',
    form: true,
    response: CsvImportResult,
    input: z.strictObject({ owner_user_id: queryField.account.optional() }),
  },
  'POST /api/v2/wanted-list/import/xml': {
    access: 'login',
    clients: CALLERS.webFeature,
    response: WantedXmlResult,
    form: true,
    input: z.strictObject({ corrections: z.string().max(5_000_000).optional() }),
    query: query({ write: queryField.toggle, rebrickable: queryField.toggle, stream: queryField.toggle }),
  },
} satisfies Record<string, Route>;
