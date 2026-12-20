import { bindAll, bound, buildArea, type Inspect } from '../infra/area';
import * as service from './service';
import { access, type IdempotencyDependencies, type IdempotencyContext } from './context';

export type { IdempotencyDependencies, IdempotencyContext } from './context';

export function createIdempotency(a: IdempotencyDependencies, inspect?: Inspect<IdempotencyContext>) {
  return buildArea(
    a,
    access,
    (k: IdempotencyContext) => ({
      ...bindAll(k, service, [
        'deleteOldFingerprints',
        'reencryptResponses',
        'forgetAll',
        'cleanupIdempotency',
        'begin',
        'end',
        'release',
      ]),
      withEffectMark: bound(k)(service.withEffectMark),
    }),
    inspect,
  );
}

export type IdempotencyServices = ReturnType<typeof createIdempotency>;
