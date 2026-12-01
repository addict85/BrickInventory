/** The step-up of the account-takeover steps and of every step that creates lasting access
 * (token, QR access, passkey, household link), for session and app token alike (rule: checkStepUp). */
import type { Request, Response } from 'express';
import { routeFor } from '../../contract';
import { DomainError } from '../../infra/errorTexts';
import { accessOf, signedInUserId } from './login';
import type { AccountServices } from '../area';

/** Only for routes with `stepUp`; contractRouter refuses a success that decided nothing. */
export async function requireStepUp(account: AccountServices, req: Request, res: Response): Promise<void> {
  const field = stepUpFields(res);
  const input = (req as Request & { input?: Record<string, string | number | object | null> }).input ?? {};
  const r = await account.confirmThrottled(signedInUserId(req), accessOf(req), {
    kind: 'step_up',
    proof: { password: input[field.password], code: input[field.code ?? 'code'], passkey: input.passkey },
  });
  if (!r.ok) {
    const { kind, code, vars, stepUp, passkey } = r.refusal;
    throw new DomainError(kind, code, vars, { step_up: stepUp, ...(passkey ? { passkey: true } : {}) });
  }
  res.locals.stepUp = 'checked';
}

export function stepUpNotNeeded(res: Response): void {
  stepUpFields(res);
  res.locals.stepUp = 'not_needed';
}

function stepUpFields(res: Response): { password: string; code?: string } {
  const key = String(res.locals.contractKey ?? '');
  const fields = routeFor(key)?.stepUp;
  if (!fields) throw new Error(`${key} checks a step-up without \`stepUp\` in the contract`);
  return fields;
}
