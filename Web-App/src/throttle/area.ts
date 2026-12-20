import { bindAll, buildArea, type Inspect } from '../infra/area';
import * as counter from './counter';
import { access, type ThrottleDependencies, type ThrottleContext } from './context';

export type { ThrottleDependencies, ThrottleContext } from './context';

/** Login attempts, balance lookups and source fetches count in rate_limit_attempts, the API
 * budget in api_budget; only this area may write them. */
export function createThrottle(a: ThrottleDependencies, inspect?: Inspect<ThrottleContext>) {
  return buildArea(
    a,
    access,
    (k: ThrottleContext) => ({
      ...bindAll(k, counter),
      hourlyState: k.counter.hourlyState,
      countHour: k.counter.countHour,
      claimApiBudget: k.apiBudget.claim,
    }),
    inspect,
  );
}

export type ThrottleServices = ReturnType<typeof createThrottle>;
