import { viewOf, guardFor } from '../../src/account/http/inbox';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';

export function buildMiscRouter(d: Pick<Services, 'account' | 'login' | 'accesses' | 'inventory'>) {
  const { requireToken } = guardFor(d);
  const router = contractRouter('/api/v2');

  router.endpoint('GET /api/v2/stats', requireToken, async req => {
    return { stats: await d.inventory.inventoryMetrics(viewOf(req)) };
  });
  return router;
}
