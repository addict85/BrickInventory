/** /api/v2/shares — the owner's read-only shares (src/shares). */
import { guardFor } from '../../src/account/http/inbox';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';

export function buildSharesRouter(d: Pick<Services, 'account' | 'shares'>) {
  const { requireToken } = guardFor(d.account);
  const router = contractRouter('/api/v2');

  router.endpoint('GET /api/v2/shares', requireToken, req => d.shares.listShares(req.apiUser.user_id));

  router.endpoint('POST /api/v2/shares', requireToken, async req => {
    const uid = req.apiUser.user_id;
    const me = req.apiUser.username ?? (await d.account.accountSummary(uid))?.username ?? '';
    return { share: await d.shares.createShare(uid, req.input, me) };
  });

  router.endpoint('POST /api/v2/shares/:id/extend', requireToken, async req => ({
    share: await d.shares.extendShare(req.apiUser.user_id, req.pathArgs.id, req.input.valid_days),
  }));

  router.endpoint('POST /api/v2/shares/:id/revoke', requireToken, async req => ({
    share: await d.shares.revokeShare(req.apiUser.user_id, req.pathArgs.id),
  }));

  router.endpoint('POST /api/v2/shares/:id/resend', requireToken, async req => ({
    share: await d.shares.resendShare(req.apiUser.user_id, req.pathArgs.id),
  }));
  return router;
}
