/** The own second factor (src/factors/secondFactor.ts). Setting up, turning off and new recovery
 * codes are takeover steps: each needs a fresh step-up proof (src/account/http/stepUp.ts). */
import { guardFor } from '../../src/account/http/inbox';
import { signedInUserId, accessOf, secondFactorRequired } from '../../src/account/http/login';
import { requireStepUp } from '../../src/account/http/stepUp';
import { contractRouter } from '../../src/http/contractRouter';
import type { Services } from '../../src/services';
import { failDomain } from '../../src/infra/errorTexts';

export function buildSecondFactorRouter(d: Pick<Services, 'account' | 'factors'>) {
  const { requireLoginOrToken } = guardFor(d.account);
  const router = contractRouter('/api/v2/auth');
  const requireLogin = requireLoginOrToken;

  router.endpoint('GET /api/v2/auth/second-factor', requireLogin, async req => {
    return { ...(await d.factors.status(signedInUserId(req))) };
  });

  router.endpoint('POST /api/v2/auth/second-factor/setup', requireLogin, async (req, res) => {
    const uid = signedInUserId(req);
    if (await d.factors.isActive(uid)) failDomain('conflict', 'second_factor_already_active');
    const forced = await secondFactorRequired(d.account, req);
    await requireStepUp(d.account, req, res, forced ? 'second_factor_setup' : undefined);
    const secret = await d.factors.beginSetup(uid);
    if (!secret) failDomain('conflict', 'second_factor_already_active');
    const u = await d.account.accountShortOf(uid);
    return { secret, otpauth: d.factors.otpauthFor(secret, u?.username ?? String(uid)) };
  });

  // Also with an app token (the Android app sets it up that way): whoever has the token
  // could just as well change the password; requiring a session would protect nothing.
  router.endpoint('POST /api/v2/auth/second-factor/confirm', requireLogin, async req => {
    const uid = signedInUserId(req);
    const r = await d.account.confirmThrottled(uid, accessOf(req), { kind: 'setup', code: req.input.code });
    if (!r.ok) failDomain(r.refusal.kind, r.refusal.code, r.refusal.vars);
    const codes = r.codes;
    const header = String(req.headers.authorization || '');
    const { version } = await d.account.sessions.endOther(uid, {
      session: req.session?.userId ? req.sessionID : null,
      token: header.startsWith('Bearer ') ? header.slice(7) : null,
      accesses: true,
    });
    if (req.session?.userId) req.session.sitzungsVersion = version;
    d.account.hintInBackground(uid, 'second_factor_enabled');
    return { codes };
  });

  router.endpoint('POST /api/v2/auth/second-factor/disable', requireLogin, async (req, res) => {
    const uid = signedInUserId(req);
    if (!(await d.factors.isActive(uid))) failDomain('conflict', 'second_factor_not_active');
    await requireStepUp(d.account, req, res);
    await d.factors.disable(uid);
    d.account.hintInBackground(uid, 'second_factor_disabled');
    return {};
  });

  router.endpoint('POST /api/v2/auth/second-factor/codes', requireLogin, async (req, res) => {
    const uid = signedInUserId(req);
    if (!(await d.factors.isActive(uid))) failDomain('conflict', 'second_factor_not_active');
    await requireStepUp(d.account, req, res);
    return { codes: await d.factors.renewCodes(uid) };
  });
  return router;
}
