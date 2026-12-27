/** Not strict: the payload survives deploys, a legacy field should not make an open job fail. */
import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import { bricksetJobKind } from '../externalSources';
import * as loadInstruction from './loadInstruction';
import * as bricksetFollowUp from './bricksetFollowUp';
import { buildInstructionPdf } from './instructions';
import * as pdfGeneration from './pdf/pdfGeneration';
import type { InstructionsContext } from './context';
import { LANGUAGES } from '../infra/errorTexts';

const SET_NUMBER = z.string().min(1).max(64);

const PdfPart = z.object({
  part_number: z.string(),
  bl_part_number: z.string().nullish(),
  part_name: z.string().nullish(),
  color_id: z.number().int().nullish(),
  color_name: z.string().nullish(),
  color_hex: z.string().nullish(),
  quantity: z.union([z.number(), z.string()]).nullish(),
  is_fig: z.union([z.boolean(), z.number()]).nullish(),
  image_url: z.string().nullish(),
  image_local: z.string().nullish(),
});

const PdfPayload = z.object({
  job_id: z.string().min(1),
  user_id: z.number().int().positive(),
  sets: z.array(z.object({ set_number: z.string(), name: z.string().nullish() })),
  parts: z.array(PdfPart),
  /** The language of the request that ordered it; missing in jobs from before. */
  language: z.enum(LANGUAGES).optional(),
});
const InstructionPayload = z.object({ set_number: SET_NUMBER, nur_ausweichquelle: z.boolean().optional() });
const ImagePdfPayload = z.object({
  set_number: SET_NUMBER,
  base_url: z.string().max(300).startsWith('https://lego.brickinstructions.com/'),
  page_url: z.string().max(300).startsWith('https://lego.brickinstructions.com/'),
});

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    pdf: typeof PdfPayload;
    instructions: typeof InstructionPayload;
    instruction_pdf: typeof ImagePdfPayload;
  }
}

/** Exclusive are kinds that spare a remote side. */
export function instructionJobKinds(k: InstructionsContext): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'pdf',
      payload: PdfPayload,
      run: (n, l) => pdfGeneration.createPdf(k, n, l),
      givenUp: (n, error) => pdfGeneration.pdfGivenUp(n, error),
      interactive: true,
      discardPayload: true,
    }),
    jobKind({
      kind: 'instructions',
      payload: InstructionPayload,
      run: (n, l) => loadInstruction.loadInstruction(k, n, l),
      exclusive: true,
    }),
    // Exclusive like `instructions`: both fetch from small sites that block parallel bursts.
    jobKind({
      kind: 'instruction_pdf',
      payload: ImagePdfPayload,
      run: (n, l) => buildInstructionPdf(k, n, l),
      exclusive: true,
    }),
    bricksetJobKind((n, l) => bricksetFollowUp.bricksetFollowUp(k, n, l)),
  ];
}
