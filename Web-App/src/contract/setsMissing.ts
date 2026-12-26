// The schemas of what an owned set lacks: the build list stores it, the set detail counts it.
import { z } from 'zod';
import { CALLERS, type Route, whole } from './base';

/** Above the largest set in distinct parts; a list of this size stays below the JSON body limit. */
const MISSING_PARTS_MAX = 2000;
const MISSING_MINIFIGS_MAX = 500;

const number = z.string().trim().min(1).max(64);
const quantity = whole.min(1).max(100_000);

/** The list replaces the stored one; what it does not name is complete. */
export const MissingPartsInput = z.strictObject({
  /** Rebrickable's part number and colour id, as in the parts list. */
  parts: z
    .array(z.strictObject({ part_number: number, color_id: whole.min(0).max(999_999), quantity }))
    .max(MISSING_PARTS_MAX),
  minifigs: z.array(z.strictObject({ fig_number: number, quantity })).max(MISSING_MINIFIGS_MAX),
});

export const MissingPartsResponse = z.looseObject({
  success: z.boolean(),
  set_number: z.string(),
  /** false: the write scope does not hold the set, so nothing is stored and nothing can be. */
  owned: z.boolean(),
  /** Pieces and minifigures together. */
  missing_total: whole,
  parts: z.array(z.looseObject({ part_number: z.string(), color_id: whole, quantity: whole })),
  minifigs: z.array(z.looseObject({ fig_number: z.string(), quantity: whole })),
});

/** In a set's detail only: pieces one copy lacks (GET /sets/:setNumber/missing-parts), 0 when complete. */
export const MISSING_COUNT = { missing_parts: whole.optional() };

export const missingRoutes = {
  // `small`: one set's list, capped by MissingPartsInput.
  'GET /api/v2/sets/:setNumber/missing-parts': {
    access: 'login',
    clients: CALLERS.webFeature,
    small: true,
    response: MissingPartsResponse,
  },
  'PUT /api/v2/sets/:setNumber/missing-parts': {
    access: 'login',
    clients: CALLERS.webFeature,
    input: MissingPartsInput,
    response: MissingPartsResponse,
  },
} satisfies Record<string, Route>;
