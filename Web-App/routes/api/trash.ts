/** Visible is what the caller may write: the own account and, as main account, the sub-accounts. */
import type { Request, Response } from 'express';
import { guardFor } from '../../src/account/http/inbox';
import { requireStepUp, stepUpNotNeeded } from '../../src/account/http/stepUp';
import { isAppToken } from '../../src/account/http/stepGuard';
import { contractRouter } from '../../src/http/contractRouter';
import { appApiLevel } from '../../src/http/apiVersion';
import { kindForClient } from '../../src/inventory';
import type { Services } from '../../src/services';

export function buildTrashRouter(
  d: Pick<Services, 'account' | 'login' | 'accesses' | 'inventory' | 'collection' | 'config'>,
) {
  const { requireToken } = guardFor(d);
  const router = contractRouter('/api/v2');

  /** Wiping everything at once can only be undone from a backup, so a stolen session must not
   * suffice. App tokens keep the login alone until APP_DELETION_STEP_UP_FROM: released apps send
   * these requests without a body and could not answer the step-up yet. */
  const guardMassDeletion = async (req: Request, res: Response) => {
    const from = d.config.appDeletionStepUpFrom;
    if (isAppToken(req) && (!from || d.account.clock.now() < from.getTime())) stepUpNotNeeded(res);
    else await requireStepUp(d, req, res);
  };

  router.endpoint('GET /api/v2/trash', requireToken, async req => {
    const entries = await d.inventory.listTrash({ writer: req.apiUser.user_id });
    return { entries: entries.map(e => kindForClient(e, appApiLevel(req))) };
  });

  router.endpoint('POST /api/v2/trash/:id/restore', requireToken, async req => {
    return kindForClient(await d.inventory.restore({ writer: req.apiUser.user_id }, req.pathArgs.id), appApiLevel(req));
  });

  // Irreversible, but a login is enough: the client asks "are you sure?" before.
  router.endpoint('DELETE /api/v2/trash/:id', requireToken, async req => {
    await d.inventory.deleteFinal({ writer: req.apiUser.user_id }, req.pathArgs.id);
    return {};
  });

  router.endpoint('DELETE /api/v2/inventory', requireToken, async (req, res) => {
    await guardMassDeletion(req, res);
    return await d.collection.deleteEverythingOwn(req.apiUser.user_id);
  });

  router.endpoint('DELETE /api/v2/trash', requireToken, async (req, res) => {
    await guardMassDeletion(req, res);
    return { removed: await d.inventory.emptyTrash({ writer: req.apiUser.user_id }) };
  });
  return router;
}
