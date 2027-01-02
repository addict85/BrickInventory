/** Visible is what the caller may write: the own account and, as main account, the sub-accounts. */
import type { Request, Response } from 'express';
import { accessGuards, requireStepUp, stepUpNotNeeded, isAppToken } from '../../src/account/http';
import { contractRouter } from '../../src/http/contractRouter';
import { appApiLevel } from '../../src/http/apiVersion';
import { TRASH_DELETE_STEP_UP_FROM } from '../../src/contract/version';
import { sunsetTime } from '../../src/contract/legacy';
import { kindForClient } from '../../src/inventory';
import type { Services } from '../../src/services';

export function buildTrashRouter(
  d: Pick<Services, 'account' | 'login' | 'accesses' | 'inventory' | 'inventoryTrash' | 'collection' | 'config'>,
) {
  const router = contractRouter('/api/v2', accessGuards(d));

  /** What these routes delete comes back only from a backup, so a stolen session or app token alone
   * must not suffice: every caller proves itself afresh. */
  const guardFinalDeletion = (req: Request, res: Response) => requireStepUp(d, req, res);

  // compat: trash-delete-without-step-up
  const OLD_APP_DELETES_UNTIL = sunsetTime('trash-delete-without-step-up');
  /** Released apps send one entry's deletion without a body and cannot answer the step-up; only they
   * keep the login alone, and only until the sunset, so the exception ends without an operator switch. */
  const guardEntryDeletion = async (req: Request, res: Response) => {
    const level = appApiLevel(req);
    const oldApp = isAppToken(req) && level !== null && level < TRASH_DELETE_STEP_UP_FROM;
    if (oldApp && d.account.clock.now() < OLD_APP_DELETES_UNTIL) stepUpNotNeeded(res);
    else await guardFinalDeletion(req, res);
  };

  router.endpoint('GET /api/v2/trash', async req => {
    const { entries, ...page } = await d.inventoryTrash.listTrash({ writer: req.apiUser.user_id }, req.queryArgs);
    return { entries: entries.map(e => kindForClient(e, appApiLevel(req))), ...page };
  });

  router.endpoint('POST /api/v2/trash/:id/restore', async req => {
    return kindForClient(
      await d.inventoryTrash.restore({ writer: req.apiUser.user_id }, req.pathArgs.id),
      appApiLevel(req),
    );
  });

  router.endpoint('DELETE /api/v2/trash/:id', async (req, res) => {
    await guardEntryDeletion(req, res);
    await d.inventoryTrash.deleteFinal({ writer: req.apiUser.user_id }, req.pathArgs.id);
    return {};
  });

  router.endpoint('DELETE /api/v2/inventory', async (req, res) => {
    await guardFinalDeletion(req, res);
    return await d.collection.deleteEverythingOwn(req.apiUser.user_id);
  });

  // Like a restore from the trash: it puts back what the account had, so no fresh proof.
  router.endpoint('POST /api/v2/imports/undo', async req => {
    return await d.collection.undoCsvImport(req.apiUser.user_id, req.input.import_id);
  });

  router.endpoint('DELETE /api/v2/trash', async (req, res) => {
    await guardFinalDeletion(req, res);
    return { removed: await d.inventoryTrash.emptyTrash({ writer: req.apiUser.user_id }) };
  });
  return router;
}
