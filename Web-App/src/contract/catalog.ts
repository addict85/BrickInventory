import { z } from 'zod';
import { type Route, query, queryField, PAGE, outdated } from './base';
import { BrickLinkRef } from './shared';

export const CatalogTheme = z.looseObject({
  id: z.number().int(),
  name: z.string(),
  set_count: z.number().int(),
});

export const CatalogYearCount = z.looseObject({
  year: z.number().int(),
  n: z.number().int(),
});

export const CatalogMetaResponse = z.looseObject({
  success: z.boolean(),
  themes: z.array(CatalogTheme),
  year_min: z.number().int().nullable(),
  year_max: z.number().int().nullable(),
  year_counts: z.array(CatalogYearCount),
});

export const CatalogSetDetail = z.looseObject({
  set_number: z.string(),
  name: z.string().nullable(),
  year: z.number().int().nullable(),
  theme_id: z.number().int().nullable(),
  theme_name: z.string().nullable(),
  num_parts: z.number().int().nullable(),
  image_url: z.string().nullable(),
  image_local: z.string().nullable().optional(),
  minifigs: z.number().int(),
  owned: z.boolean(),
  owned_quantity: z.number().int(),
  bricklink: BrickLinkRef.nullable(),
  price_comparison_url: z.string().nullable(),
});

export const CatalogSetDetailResponse = z.looseObject({
  success: z.boolean(),
  set: CatalogSetDetail.nullable(),
});

export const CatalogSetItem = z.looseObject({
  set_number: z.string(),
  name: z.string().nullable(),
  year: z.number().int().nullable(),
  theme_id: z.number().int().nullable(),
  theme_name: z.string().nullable(),
  num_parts: z.number().int().nullable(),
  image_url: z.string().nullable(),
  image_local: z.string().nullable(),
  owned: z.boolean(),
  owned_quantity: z.number().int(),
});

export const CatalogSetsResponse = z.looseObject({
  success: z.boolean(),
  total: z.number().int(),
  page: z.number().int(),
  page_size: z.number().int(),
  pages: z.number().int(),
  sets: z.array(CatalogSetItem),
  /** Only with `cursor` in the query: the next page's cursor, null on the last page. */
  next_cursor: z.string().nullable().optional(),
});

export const YearCount = z.looseObject({
  year: z.number().int().nullable(),
  n: z.number().int(),
});

export const CatalogYearDistributionResponse = z.looseObject({
  success: z.boolean(),
  years: z.array(YearCount),
});

/** BrickLink references per set number of the request. */
export const BricklinkLinks = z.looseObject({ success: z.literal(true), links: z.record(z.string(), BrickLinkRef) });

export const routes = {
  'GET /api/v2/catalog/meta': { access: 'login', small: true, response: CatalogMetaResponse },
  'GET /api/v2/catalog/sets': {
    access: 'login',
    response: CatalogSetsResponse,
    query: query({
      q: queryField.text(),
      theme_id: queryField.numberOrEmpty,
      year_from: queryField.numberOrEmpty,
      year_to: queryField.numberOrEmpty,
      sort: queryField.text(40),
      ...PAGE,
      // compat: contract-outdated-fields
      limit: outdated(queryField.number(), 'page_size'),
      /** Keyset pages: empty for the first page, then next_cursor of the previous one. */
      cursor: queryField.text(2000),
      /** With a cursor: count again instead of carrying the first page's total. */
      with_total: queryField.toggle,
    }),
  },
  'GET /api/v2/catalog/sets/:setNumber': { access: 'login', response: CatalogSetDetailResponse },
  'GET /api/v2/catalog/year-distribution': {
    access: 'login',
    small: true,
    response: CatalogYearDistributionResponse,
    query: query({ q: queryField.text(), theme_id: queryField.numberOrEmpty, sort: queryField.text(40) }),
  },
  'GET /api/v2/catalog/bricklink': {
    access: 'login',
    response: BricklinkLinks,
    query: query({ sets: queryField.text(4000) }),
    deprecated: 'No client calls it: every set row carries its `bricklink` link. Dropped with API version 3.',
    // compat: catalog-bricklink-route
    legacy: { entry: 'catalog-bricklink-route' },
  },
} satisfies Record<string, Route>;
