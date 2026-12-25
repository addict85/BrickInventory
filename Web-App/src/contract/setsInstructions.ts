// The schemas of a set's building instructions: list, upload, PDF fetch and its state.
import { z } from 'zod';
import { LARGEST_ID } from '../infra/validate';
import { time, whole } from './base';
import { GenericResponse } from './shared';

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

/** Why a set has no automatic instructions: still searching, source unreachable, or none. A route of its
 * own, so the set detail stays the same for the app. */
export const InstructionFetch = z.looseObject({
  success: z.literal(true),
  state: z.enum(['none', 'pending', 'unreachable']),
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

export const InstructionUploaded = GenericResponse.extend({
  instruction: z.looseObject({ url: z.string(), description: z.string().nullable(), local_path: z.string() }),
});
