import { viewOf, accessGuards } from '../../src/account/http/inbox';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';

export function buildMiscRouter(d: Pick<Services, 'account' | 'login' | 'accesses' | 'inventory'>) {
  const router = contractRouter('/api/v2', accessGuards(d));

  router.endpoint('GET /api/v2/stats', async req => {
    return { stats: await d.inventory.inventoryMetrics(viewOf(req)) };
  });
  return router;
}
