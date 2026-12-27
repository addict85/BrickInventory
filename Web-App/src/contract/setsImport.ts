/** The CSV import of sets and taking the last one back. */
import { z } from 'zod';
import { type Route, whole, WITHOUT_BODY, query, queryField, CALLERS } from './base';
import { GenericResponse } from './shared';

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

export const importRoutes = {
  'POST /api/v2/sets/import/csv': {
    access: 'login',
    form: true,
    response: SetCsvImportStarted,
    query: query({ check: queryField.toggle }),
  },
  'POST /api/v2/sets/import/csv/undo': {
    access: 'login',
    clients: CALLERS.webFeature,
    input: WITHOUT_BODY,
    response: SetCsvImportUndone,
  },
} satisfies Record<string, Route>;
