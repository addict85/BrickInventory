/** POST /api/v2/outbox/batch — the app's offline outbox in one request instead of one per waiting edit. Each item
 * runs as the single request it stands for: the same contract checks, handler, If-Match and Idempotency-Key. */
import { accessGuards } from '../../src/account/http';
import { claimMore } from '../../src/http/apiThrottle';
import { contractRouter, type ContractRequest } from '../../src/http/contractRouter';
import { runBatch } from '../../src/idempotency/http';
import type { Key } from '../../src/contract';
import type { Services } from '../../src/services';

/** The routes the outbox sends; a batch dispatches only these, any other path is refused per item. */
const OUTBOX_ROUTES = [
  'POST /api/v2/sets',
  'PUT /api/v2/sets/:setNumber',
  'PUT /api/v2/sets/:setNumber/missing-parts',
  'POST /api/v2/wanted',
  'DELETE /api/v2/wanted/:setNumber/:condition',
  'POST /api/v2/parts',
  'PUT /api/v2/parts/:partNumber/:colorId',
  'DELETE /api/v2/parts/:partNumber/:colorId',
  'POST /api/v2/minifigs',
  'PUT /api/v2/minifigs/:figNumber',
  'DELETE /api/v2/minifigs/:figNumber',
] as const satisfies readonly Key[];
type OutboxKey = (typeof OUTBOX_ROUTES)[number];

/** Each handler as its router registers it; index.ts hands them over, so routes do not import each other. */
type OutboxOperations = { [K in OutboxKey]: (req: ContractRequest<K>) => Promise<object> };

export function buildOutboxRouter(
  d: Pick<Services, 'idempotency' | 'account' | 'login' | 'accesses' | 'throttle' | 'clock'>,
  operations: OutboxOperations,
) {
  const router = contractRouter('/api/v2', accessGuards(d));
  router.endpoint('POST /api/v2/outbox/batch', async (req, res) => {
    await claimMore(d.throttle, d.clock, req.apiUser.user_id, res, req.input.items.length - 1);
    return { results: await runBatch(d.idempotency, req, operations) };
  });
  return router;
}
