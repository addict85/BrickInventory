import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import { ImagesPayload } from '../catalog';
import * as afterAcquisition from './afterAdd';
import type { SetsContext } from './context';

const ACCOUNT = z.number().int().positive();
const SET_NUMBER = z.string().min(1).max(64);

const ReworkPayload = z.object({
  set_number: SET_NUMBER,
  user_id: ACCOUNT,
  kind: z.enum(['zweit', 'neu', 'csv', 'ergaenzen']).optional(),
});

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    rework: typeof ReworkPayload;
  }
}

export function setsJobKinds(sk: SetsContext): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'rework',
      payload: ReworkPayload,
      run: (n, l) => afterAcquisition.runFollowUpSteps(sk, n.set_number, n.user_id, n.kind ?? 'neu', l),
    }),
    jobKind({
      kind: 'images',
      payload: ImagesPayload,
      run: async (n, l) => {
        if (n.only_images) await sk.catalogSync.loadSetImages(n.set_number);
        else await afterAcquisition.loadSetImages(sk, n.set_number, l);
      },
    }),
  ];
}
