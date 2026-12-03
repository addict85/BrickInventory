import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import { processImageDemand } from './imageDemandRun';
import type { ImagesContext } from './context';

const EMPTY = z.object({});

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    image_demand: typeof EMPTY;
  }
}

export function imagesJobKinds(k: ImagesContext): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'image_demand',
      payload: EMPTY,
      run: (_n, l) => processImageDemand(k, l),
      exclusive: true,
      crossAccount: 'image demand of all inventories',
    }),
  ];
}
