/** Settings for the keys, jobs for the Brickset resubmission. Separate from
 * area.ts so that a service knows its type without an import cycle. */
import { bindAll, type Context } from '../infra/area';
import type { Database } from '../../db/database';
import type { JobsServices, JobStateServices } from '../jobQueue';
import type { SettingsServices } from '../settings';
import * as apiQuota from './repository/apiQuota';
import * as apiTick from './repository/apiTick';
import type { Sources } from './sources';
import type { Clock } from '../infra/clock';

export interface ExternalSourcesDependencies {
  clock: Clock;
  db: Database;
  settings: SettingsServices;
  jobQueue: JobsServices;
  jobState: JobStateServices;
  /** False: no request to LEGO's hosts (config legoComRequests); omitted means on. Asked per call,
   * so a test can switch it on a running set of services. */
  legoComRequests?: (() => boolean) | undefined;
  /** The operator's own user agent for image requests (config imageUserAgent). */
  imageUserAgent?: (() => string | null) | undefined;
  /** What a test provides instead of the real clients; read at call time (area.ts). */
  spare?: Partial<Sources> | undefined;
}

export const access = (db: Database) => ({
  apiQuota: {
    ...bindAll(db, apiQuota),
  },
  apiTick: {
    ...bindAll(db, apiTick),
  },
});
export type ExternalSourcesContext = Context<ExternalSourcesDependencies, ReturnType<typeof access>>;
