/** Startup state and health: without login (compose.yaml) and mounted before the
 * other /api/v2 routes; asked already during startup. They answer without the `success` envelope
 * (their contract shapes have none): docker, monitoring and the start skeleton read them as they are. */
import { attempts, valueOr } from '../src/infra/result';
import { DomainError } from '../src/infra/errorTexts';
import { requestUserId, isAdmin } from '../src/account/http/login';
import { publicStartState } from '../src/jobQueue';
import { contractRouter } from '../src/http/contractRouter';
import { accessGuards } from '../src/account/http/inbox';
import { appRelease } from '../src/infra/appVersion';
import type { Services } from '../src/services';

export function buildHealthRouter(d: Pick<Services, 'jobQueue' | 'account' | 'management'>) {
  const router = contractRouter('/api/v2', accessGuards(d.account));

  router.endpoint('GET /api/v2/startup-status', async (req, res) => {
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    const signedIn = !!valueOr(await attempts('startup-status:login', requestUserId(d.account, req)), null);
    res.json(publicStartState(await d.jobQueue.currentStartState(), signedIn));
  });

  // live = process, ready = database.
  router.endpoint('GET /api/v2/health/live', (_req, res) => {
    res.json({ status: 'ok' });
  });
  router.endpoint('GET /api/v2/health/ready', async (_req, res) => {
    if (!(await d.management.databaseReady()))
      throw new DomainError('unavailable', 'database_unreachable', undefined, { status: 'unavailable' });
    res.json({ status: 'ok' });
  });
  // If the database is stuck, the report stays reachable — only without details.
  // Deliberately without step guard: the details carry nothing secret, and a
  // monitoring asks with a token without a device key.
  router.endpoint('GET /api/v2/health', async (req, res) => {
    const admin = !!valueOr(await attempts('health:login', requestUserId(d.account, req)), null) && isAdmin(req);
    res.json({ ...(await d.management.healthReport(admin)), release: appRelease() });
  });
  return router;
}
