import { BcryptOverload } from './bcryptLimit';
import { passwordFits } from './passwordHash';
import {
  confirmationLocked,
  confirmationFailed,
  confirmationSucceeded,
  reportLoginEvent,
  type Brake,
} from './loginLimiter';
import type { ErrorKind, ErrorCode } from '../infra/errorTexts';
import { accountThrottled } from './targetThrottle';
import { hintInBackground } from './accountNotice';
import type { AccountContext } from './context';

/** Domain, not HTTP: the HTTP layer chooses the status (src/http/errorKind.ts). */
export type ConfirmationRejection = {
  kind: ErrorKind;
  code: ErrorCode;
  vars?: Record<string, string | number>;
  passkey?: boolean;
  stepUp?: 'password' | 'second_factor';
};
type Field = string | number | object | null | undefined;
export type StepUpProof = { password?: Field; code?: Field; passkey?: Field };

const blank = (w: Field) => w === undefined || w === null || String(w).trim() === '';

async function braked(
  k: AccountContext,
  kind: Brake,
  uid: number,
  method: string,
  check: () => Promise<boolean>,
  refusal: ErrorCode,
): Promise<ConfirmationRejection | null> {
  const locked = await confirmationLocked(k, kind, uid, method);
  if (locked) {
    reportLoginEvent('bestaetigung_gesperrt', { account: uid, kind, method });
    return { kind: 'too_many', ...locked };
  }
  if (!(await check())) {
    reportLoginEvent('bestaetigung_fehlgeschlagen', { account: uid, kind, method });
    // Whoever guesses in a running session has captured an access: the owner learns about it (1×/day).
    if (await confirmationFailed(k, kind, uid, method)) {
      reportLoginEvent('confirmation_throttled', { account: uid, kind, method });
      if (!(await accountThrottled(k, 'bestaetigung-hinweis', uid, 1, 86_400_000)))
        hintInBackground(k, uid, 'confirmation_throttled');
    }
    return { kind: 'invalid', code: refusal };
  }
  await confirmationSucceeded(k, kind, uid, method);
  return null;
}

/** Confirming the setup also checks a code; without a brake
 * it could be guessed any number of times in a taken-over session.
 * @returns the recovery codes or the rejection */
export async function confirmSetupThrottled(
  k: AccountContext,
  uid: number,
  method: string,
  code: string | number | null | undefined,
): Promise<string[] | ConfirmationRejection> {
  let codes: string[] | null = null;
  const refusal = await braked(
    k,
    'faktor',
    uid,
    method,
    async () => {
      codes = await k.factors.confirmSetup(uid, String(code ?? ''));
      return !!codes;
    },
    'second_factor_wrong',
  );
  return refusal ?? codes ?? { kind: 'invalid', code: 'second_factor_wrong' };
}

/** With an active factor only the factor: a phished login already gave the password away.
 * Each proof is consumed (TOTP step, recovery code, challenge), so no window stays open. */
export async function checkStepUp(
  k: AccountContext,
  uid: number,
  method: string,
  proof: StepUpProof,
): Promise<ConfirmationRejection | null> {
  if (await k.factors.isActive(uid)) {
    const passkey = (await k.factors.hasPasskeys(uid)) ? { passkey: true } : {};
    const tagged = (r: ConfirmationRejection | null) => r && { ...r, stepUp: 'second_factor' as const, ...passkey };
    if (blank(proof.code) && blank(proof.passkey)) return tagged({ kind: 'invalid', code: 'second_factor_required' });
    const viaPasskey = !blank(proof.passkey);
    return tagged(
      await braked(
        k,
        'faktor',
        uid,
        method,
        async () =>
          viaPasskey
            ? (await k.factors.verifyAuthentication(proof.passkey, 'second_factor', uid)) === uid
            : !!(await k.factors.checkCode(uid, proof.code as string)),
        viaPasskey ? 'passkey_invalid' : 'second_factor_wrong',
      ),
    );
  }
  const password = typeof proof.password === 'string' ? proof.password : '';
  if (!password) return { kind: 'invalid', code: 'current_password_required', stepUp: 'password' };
  const r = await braked(
    k,
    'passwort',
    uid,
    method,
    async () => {
      const u = await k.accesses.passwordHash(uid);
      return !!u && (await passwordFits(password, u.password_hash));
    },
    'current_password_wrong',
  ).catch((e: unknown) => {
    if (e instanceof BcryptOverload) return { kind: 'unavailable', code: 'server_busy' } as ConfirmationRejection;
    throw e;
  });
  return r && { ...r, stepUp: 'password' };
}

/** Both braked confirmations behind one service: the setup code and the step-up proof. */
export type ConfirmationAsk =
  | { kind: 'setup'; code: string | number | null | undefined }
  | { kind: 'step_up'; proof: StepUpProof };
export async function confirmThrottled(
  k: AccountContext,
  uid: number,
  method: string,
  ask: ConfirmationAsk,
): Promise<{ ok: true; codes: string[] } | { ok: false; refusal: ConfirmationRejection }> {
  if (ask.kind === 'step_up') {
    const refusal = await checkStepUp(k, uid, method, ask.proof);
    return refusal ? { ok: false, refusal } : { ok: true, codes: [] };
  }
  const r = await confirmSetupThrottled(k, uid, method, ask.code);
  return Array.isArray(r) ? { ok: true, codes: r } : { ok: false, refusal: r };
}
