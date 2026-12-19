/** Logging in by QR code; the app picks up its token once the web session confirms (src/account/deviceAuth/qrPairing.ts). */
import { accessGuards, signedInUserId, ipThrottle, perSession, requireStepUp } from '../../src/account/http';
import { contractRouter } from '../../src/http/contractRouter';
import { assertLoginAllowed, devicesNameContentValid, reportLogin, QR_TTL_MS } from '../../src/account';
import type { Services } from '../../src/services';
import { failDomain, notFound } from '../../src/infra/errorTexts';

/** The account must still be allowed to log in at the report and at the pickup. */
async function signInMay(d: Pick<Services, 'account' | 'login' | 'accesses'>, uid: number): Promise<boolean> {
  const user = await d.account.accountDetail(uid);
  return !!user && !assertLoginAllowed(user);
}

/** No session: it would carry the account's full rights past scope `app`. */
async function qrPickedUp(
  d: Pick<Services, 'account' | 'login' | 'accesses'>,
  user: { id: number; username: string },
  token: string,
  nonce?: string | null,
) {
  return {
    success: true,
    waiting: false,
    token,
    username: user.username,
    user: { id: user.id, username: user.username },
    token_info: await d.login.tokenDetails(token),
    ...(nonce ? { key_nonce: nonce } : {}),
  } as const;
}

export function buildQrRouter(d: Pick<Services, 'account' | 'login' | 'accesses' | 'accountAdmin'>) {
  const router = contractRouter('/api/v2/auth', accessGuards(d));

  // The QR code only carries a one-time nonce (SHA-256 in qr_login_tokens),
  // no secret of the account; the flow is described in src/account/deviceAuth/qrPairing.ts.
  // POST, because the route creates a nonce; a GET could be triggered from foreign pages.
  router.endpoint('POST /api/v2/auth/qr-token', async (req, res) => {
    // Like /token-create: a QR code opens a new, long-lived device access, so only from the
    // browser session and with a fresh proof; a stolen session alone must not pair a device.
    if (!perSession(req)) failDomain('forbidden', 'session_only');
    await requireStepUp(d, req, res);
    // The lifetime is chosen by the signed-in session, not by the anonymous /qr-login.
    return await d.login.createQrAccess(signedInUserId(req), req.input.validity);
  });

  // Throttled, because the endpoint writes to the database without login.
  router.endpoint('POST /api/v2/auth/qr-login', ipThrottle(d, 'qr-login', 30, 60 * 60 * 1000), async req => {
    const { token, label } = req.input;
    if (!token?.startsWith('bim:')) failDomain('invalid', 'token_invalid');
    if (!devicesNameContentValid(label)) failDomain('invalid', 'device_name_invalid');
    const m = await d.login.reportDevice(token, label, req.ip);
    if (!m || !(await signInMay(d, m.uid))) failDomain('not_signed_in', 'token_invalid');
    return { waiting: true, pickup: m.pickup, code: m.code, expires_in: QR_TTL_MS / 1000 } as const;
  });

  // The app asks every few seconds until the web session confirms or rejects.
  // With `preview` only the account is in the response afterwards; the token comes with the app's yes.
  router.endpoint(
    'POST /api/v2/auth/qr-login/collect',
    ipThrottle(d, 'qr-abholen', 600, 60 * 60 * 1000),
    async (req, res) => {
      if (!req.input.pickup) failDomain('invalid', 'token_invalid');
      const a = await d.login.fetchQrToken(
        req.input.pickup,
        req.ip,
        uid => signInMay(d, uid),
        req.input.preview === true,
      );
      if (a.state === 'waiting') return { waiting: true } as const;
      const user = await d.account.accountSummary(a.uid);
      if (!user) failDomain('not_signed_in', 'token_invalid');
      if (a.state === 'ready') return { waiting: false, preview: true, username: user.username } as const;
      reportLogin({ ip: req.ip, account: user.id, method: 'qr' });
      // A login like with password or passkey: the QR code was only available to a signed-in session.
      await d.accountAdmin.cancelTakeovers(user.id);
      res.json(await qrPickedUp(d, user, a.token, a.keyNonce));
    },
  );

  router.endpoint('POST /api/v2/auth/qr-login/discard', ipThrottle(d, 'qr-abholen', 600, 60 * 60 * 1000), async req => {
    if (!req.input.pickup) failDomain('invalid', 'token_invalid');
    if (!(await d.login.discardPickup(req.input.pickup))) failDomain('not_signed_in', 'token_invalid');
    return {};
  });

  router.endpoint('GET /api/v2/auth/qr-pairing/:id', async req => {
    if (!perSession(req)) failDomain('forbidden', 'session_only');
    const s = await d.login.pairingState(req.pathArgs.id, signedInUserId(req));
    if (!s) notFound();
    return { ...s };
  });

  router.endpoint('POST /api/v2/auth/qr-pairing/:id/confirm', async req => {
    if (!perSession(req)) failDomain('forbidden', 'session_only');
    const uid = signedInUserId(req);
    await d.login.confirmPairing(req.pathArgs.id, uid, req.input.code);
    // The new token is reported by the database (sign_in_notices), not by this process.
    await d.login.pairingState(req.pathArgs.id, uid);
    return {};
  });

  // The app shows a nonce and a code; this route gives the web app its code for the same nonce.
  router.endpoint('POST /api/v2/auth/qr-pairing/:id/compare-code', async req => {
    if (!perSession(req)) failDomain('forbidden', 'session_only');
    return await d.login.pairingComparison(req.pathArgs.id, signedInUserId(req), req.input.nonce);
  });

  router.endpoint('POST /api/v2/auth/qr-pairing/:id/reject', async req => {
    if (!perSession(req)) failDomain('forbidden', 'session_only');
    if (!(await d.login.rejectPairing(req.pathArgs.id, signedInUserId(req)))) notFound();
    return {};
  });
  return router;
}
