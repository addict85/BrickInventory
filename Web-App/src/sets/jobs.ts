import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import { ImagesPayload } from '../catalog';
import * as afterAcquisition from './afterAdd';
import type { SetsContext } from './context';

const ACCOUNT = z.number().int().positive();
const SET_NUMBER = z.string().min(1).max(64);

/** Jobs enqueued by an earlier version may still wait under 'ergaenzen', a second word for 'neu'. */
const REWORK_KIND = z.preprocess(v => (v === 'ergaenzen' ? 'neu' : v), z.enum(['zweit', 'neu', 'csv']));

const ReworkPayload = z.object({
  set_number: SET_NUMBER,
  user_id: ACCOUNT,
  kind: REWORK_KIND.optional(),
});

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    rework: typeof ReworkPayload;
  }
}

export function setsJobKinds(k: SetsContext): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'rework',
      payload: ReworkPayload,
      run: (n, l) => afterAcquisition.runFollowUpSteps(k, n.set_number, n.user_id, n.kind ?? 'neu', l),
    }),
    jobKind({
      kind: 'images',
      payload: ImagesPayload,
      run: async (n, l) => {
        if (n.only_images) await k.catalogSync.loadSetImages(n.set_number);
        else await afterAcquisition.loadSetImages(k, n.set_number, l);
      },
    }),
  ];
}
