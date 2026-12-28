/** What happens after a successful check: issue token, change password, create QR access. The routes in routes/auth.ts
 * check, call and respond; session and cookie stay there, because they hang on the request. */
import * as K from '../accounts';
import {
  createToken,
  runtimeDays,
  tokenDays,
  tokenDetails,
  tokenLabel,
  tokenScope,
  QR_TTL_MS,
  createQrPairing,
  pairingCompareCode,
  pairingState,
} from '../deviceAuth';
import { notifyInBackground } from '../accountNotice';
import { hintWithoutBaseUrl, viaTls } from '../../infra/baseUrl';
import { tlsState } from '../../infra/tlsRoot';
import { leafFingerprint } from '../../infra/tlsLeaf';
import { failDomain } from '../../infra/errorTexts';
import { passwordLack } from '../credentials';
import { attempt, valueOr } from '../../infra/result';
import type { AccountContext } from '../context';

export type SignedIn = { id: number | string; username: string; is_admin: boolean; must_change_password?: boolean };
/** What the token should be called and how long it applies; the contract checks both login paths. */
export type TokenRequest = {
  label?: string | null | undefined;
  never_expires?: boolean | undefined;
  scope?: string | undefined;
};

/** The response after password or passkey. Without `withToken` the session carries it
 * (httpOnly cookie); a token would be readable by script in the browser. */
export async function loginResponse(
  k: AccountContext,
  user: SignedIn,
  wish: TokenRequest,
  withToken: boolean,
  ip: string | undefined,
) {
  const uid = Number(user.id);
  let token: string | null = null;
  if (withToken) {
    const permanent = wish.never_expires === true;
    // A token the database never saw would run into a 401 in the SSE channel.
    const fresh = await attempt(
      'login:token',
      createToken(k, uid, tokenLabel(wish.label, 'webapp-session'), permanent, null, {
        scope: tokenScope(wish.scope),
        ip,
      }),
    );
    token = valueOr(fresh, null);
    if (!token) failDomain('internal', 'token_not_issued');
    // No mail from here: the database reports the new token itself (sign_in_notices, migration 0151),
    // which this process cannot suppress; a second, immediate mail would only repeat it.
  }
  // Administrator rights are carried by the session and a token with scope `voll`, not `app`.
  const admin = user.is_admin && (!withToken || tokenScope(wish.scope) === 'voll');
  return {
    ...(token ? { token, token_info: await tokenDetails(k, token) } : {}),
    // With a sliding deadline nothing is unlimited.
    never_expires: false as const,
    user: {
      id: user.id,
      username: user.username,
      is_admin: user.is_admin,
      mustChangePassword: user.must_change_password,
      secondFactorRequired: await K.openFactorRequired(k, uid, admin),
    },
  };
}

/** A device access minted in the browser; the mail reports it to the owner. It never binds a request key
 * (no app deposits one), so its hard end is WEB_TOKEN_MAX_DAYS instead of the app's TOKEN_MAX_DAYS. */
export async function issueDeviceToken(
  k: AccountContext,
  uid: number,
  label: string | null | undefined,
  scope: unknown,
  ip: string | undefined,
) {
  const name = tokenLabel(label, 'Android App');
  const token = await createToken(k, uid, name, true, k.config.webTokenMaxDays, { scope: tokenScope(scope), ip });
  notifyInBackground(k, uid, 'token_added', name);
  return { token, label: name, token_info: await tokenDetails(k, token) };
}

/** Refuse instead of guessing without an address: a wrong address in the QR code would
 * only show up later in another network. */
export async function createQrAccess(k: AccountContext, uid: number, validity: unknown) {
  const basis = k.config.appBaseUrl;
  if (!basis) {
    hintWithoutBaseUrl('auth:qr', 'the QR code for linking the app cannot be created.');
    failDomain('unavailable', 'qr_without_base_url');
  }
  // The QR code says how long the access will run: the bound applies here already.
  const days = tokenDays(k, runtimeDays(validity));
  const { token, pairing } = await createQrPairing(k, uid, days);
  notifyInBackground(k, uid, 'qr_access_added');
  // `fp` only with TLS: the app pins the root of the internal CA with it. `leaf` names the
  // server's own certificate, which the app compares on first contact; also under a public CA.
  const ca = viaTls(basis) ? await tlsState(k.config.caCertificate) : null;
  const leaf = viaTls(basis) ? await leafFingerprint(basis, ca?.pem ?? null) : null;
  return {
    token,
    pairing,
    expires_in: QR_TTL_MS / 1000,
    token_days: days,
    url: basis,
    ...(ca ? { fp: ca.fp, cert_sha256: ca.cert_sha256 } : {}),
    ...(leaf ? { leaf } : {}),
  };
}

/** The web app's half of the comparison: the same `fp` the QR code carried, with the nonce the app shows.
 * Only for the account's own pairing; without an internal CA the code carries no `fp` and the app asks nothing. */
export async function pairingComparison(k: AccountContext, pairing: number, uid: number, nonce: string) {
  if (!(await pairingState(k, pairing, uid))) failDomain('not_found', 'not_found');
  const ca = viaTls(k.config.appBaseUrl) ? await tlsState(k.config.caCertificate) : null;
  if (!ca) failDomain('unavailable', 'qr_compare_unavailable');
  return { code: pairingCompareCode(ca.fp, nonce) };
}

/** The name from the table: with an app token there is no session that carries it. */
export async function changeOwnPasswordChecked(k: AccountContext, uid: number, fresh: string, revokePasskeys: boolean) {
  const account = await k.accounts.accountShort(uid);
  const lack = passwordLack(fresh, account?.username);
  if (lack) failDomain('invalid', lack);
  await K.changeOwnPassword(k, uid, fresh, { revokePasskeys });
  notifyInBackground(k, uid, 'password_changed');
  return account;
}
