/** Not strict: the payload survives deploys, a legacy field should not make an open job fail. */
import { z } from 'zod';
import { jobKind, type JobKindRegistration } from '../jobQueue';
import * as imageFollowUp from './imageFollowUp';
import * as reloadImages from './reloadImages';
import * as csvReconcile from './csvSync';
import * as revocationList from './revocationList';
import type { CatalogSyncContext } from './context';

const EMPTY = z.object({});

const CatalogSyncPayload = z.object({ onStart: z.boolean().optional() });

declare module '../jobQueue/jobs' {
  interface JobPayloads {
    images_reload: typeof EMPTY;
    csv_sync: typeof CatalogSyncPayload;
    image_followup: typeof EMPTY;
    revocation_list: typeof EMPTY;
  }
}

export const CATALOG_SYNC_TIME_OF_DAY = { setting: 'job_time_csv_sync', preset: '03:00' } as const;

/** Exclusive are kinds that spare a remote side or swap tables. */
export function catalogSyncJobKinds(k: CatalogSyncContext, importProcess: string): JobKindRegistration[] {
  return [
    jobKind({
      kind: 'images_reload',
      payload: EMPTY,
      run: async (_n, l) => {
        await reloadImages.redownloadMissingImages(k, l);
      },
      exclusive: true,
      crossAccount: 'missing images of all inventories',
    }),
    jobKind({
      kind: 'csv_sync',
      payload: CatalogSyncPayload,
      run: (n, l) => csvReconcile.csvReconcile(k, n, l, importProcess),
      exclusive: true,
      crossAccount: 'BrickLink numbers of the parts of all accounts',
      schedule: { daily: CATALOG_SYNC_TIME_OF_DAY },
    }),
    jobKind({
      kind: 'image_followup',
      payload: EMPTY,
      run: (_n, l) => imageFollowUp.imageFollowUp(k, l),
      exclusive: true,
      crossAccount: 'images of all inventories',
      schedule: { minutes: { preset: 60 } },
    }),
    jobKind({
      kind: 'revocation_list',
      payload: EMPTY,
      run: (_n, l) => revocationList.loadRevocationList(k, l),
      schedule: { minutes: { preset: 6 * 60 } },
    }),
  ];
}
