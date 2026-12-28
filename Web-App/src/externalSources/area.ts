/** From an access arise quota, throttles and the clients that receive exactly these:
 * two sets of services in one process share neither keys nor intermediate states. */
import { bindAll, bound, buildContext, type Inspect } from '../infra/area';
import type { Database } from '../../db/database';
import * as brickset from './bricksetResubmission';
import * as apiQuotaService from './apiQuota';
import * as rateLimiter from './rateLimiter';
import { buildSources, type ClientsAccess, type Sources } from './sources';
import { access, type ExternalSourcesDependencies, type ExternalSourcesContext } from './context';

export type { ExternalSourcesDependencies, ExternalSourcesContext } from './context';

/** Read at call time, not at construction: a test replaces a client even after
 * the services already exist (test/helpers/sources.js testSources). */
function withFallback(real: Sources, overrides: Partial<Sources> | undefined): Sources {
  if (!overrides) return real;
  const from = {} as Sources;
  for (const n of Object.keys(real) as (keyof Sources)[])
    Object.defineProperty(from, n, { enumerable: true, get: () => (n in overrides ? overrides[n] : real[n]) });
  return from;
}

export function createExternalSources(a: ExternalSourcesDependencies, inspect?: Inspect<ExternalSourcesContext>) {
  const k: ExternalSourcesContext = buildContext(a, access);
  inspect?.(k);
  const throttle = rateLimiter.throttleRebrickable(k.apiTick, k.clock);
  const legoOn = () => a.config.legoComRequests;
  const quota = {
    quotaStatus: bound(k)(apiQuotaService.quotaOverview),
    ...bindAll(k, apiQuotaService, ['quotaFree', 'resetQuota']),
    quotaLimit: bound(k)(apiQuotaService.sourceLimit),
  };
  const clients: ClientsAccess = {
    key: async name => (await k.settings.globalValue(name)) || '',
    count: api => apiQuotaService.checkAndCountQuota(k, api),
    quotaStatus: api => quota.quotaStatus(api),
    throttle,
    ...bindAll(k, brickset, ['bricksetReserve', 'bricksetForgotten']),
  };
  const services = {
    /** The clients of this access; a test replaces individual ones via `overrides`. */
    sources: withFallback(
      buildSources(clients, legoOn, () => a.config.imageUserAgent),
      a.overrides,
    ),
    /** The operator's switch (.env) and the administrator's: callers refuse before they queue or throttle anything. */
    balanceLookupOn: async () => legoOn() && (await k.settings.globalSetting('gift_card_balance_lookup')),
    /** Scans of brickinstructions.com; not one of LEGO's hosts, so only the administrator's switch counts. */
    instructionScansOn: () => k.settings.globalSetting('brickinstructions_scans'),
    throttle,
    quotaStatus: quota.quotaStatus,
    quotaFree: quota.quotaFree,
    resetQuota: quota.resetQuota,
    quotaLimit: quota.quotaLimit,
    consumeRebrickableDaily: bound(k)(rateLimiter.consumeRebrickableDaily),
    /** The resubmission of the sets for which Brickset had no quota left. */
    brickset: {
      dueFrom: bound(k)(brickset.bricksetDueFrom),
      now: bound(k)(brickset.bricksetNow),
      prefer: bound(k)(brickset.bricksetPrefer),
      numbers: bound(k)(brickset.bricksetNumbers),
      waiting: bound(k)(brickset.bricksetWaiting),
    },
  };
  // Clients call outside and never belong in a transaction: their set stays
  // the same so that throttles and quota are not created anew per transaction.
  return Object.assign(services, { over: (_db: Database) => services });
}

export type ExternalSourcesServices = ReturnType<typeof createExternalSources>;
