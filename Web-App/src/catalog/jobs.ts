/** Not strict: the payload survives deploys, a legacy field should not make an open job fail. */
import { z } from 'zod';

/** Queued by the catalog sync and by the sets; executed by the sets (src/sets/jobKinds.ts). */
export const ImagesPayload = z.object({ set_number: z.string().min(1).max(64), only_images: z.boolean().optional() });

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    images: typeof ImagesPayload;
  }
}
