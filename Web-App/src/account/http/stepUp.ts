/** The step-up of the four account-takeover steps, for session and app token alike (rule: checkStepUp). */
import type { Request, Response } from 'express';
import { routeFor } from '../../contract';
import { DomainError } from '../../infra/errorTexts';
import { accessOf, signedInUserId } from './login';
import type { AccountServices } from '../area';
import { isAppToken } from './stepGuard';
import { takeOnboardingProof, type OnboardingStep } from './onboardingProof';

const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === '';

/** Only for routes with `stepUp`; contractRouter refuses a success that decided nothing.
 * `onboarding`: the route is that forced first-run step, so a fresh grant may stand in for the proof. */
export async function requireStepUp(
  account: AccountServices,
  req: Request,
  res: Response,
  onboarding?: OnboardingStep,
): Promise<void> {
  const field = stepUpField(res);
  const input = (req as Request & { input?: Record<string, string | number | object | null> }).input ?? {};
  const noProof = blank(input[field]) && blank(input.code) && blank(input.passkey);
  if (onboarding && noProof && !isAppToken(req) && takeOnboardingProof(req, onboarding)) {
    res.locals.stepUp = 'checked';
    return;
  }
  const r = await account.confirmThrottled(signedInUserId(req), accessOf(req), {
    kind: 'step_up',
    proof: { password: input[field], code: input.code, passkey: input.passkey },
  });
  if (!r.ok) {
    const { kind, code, vars, stepUp, passkey } = r.refusal;
    throw new DomainError(kind, code, vars, { step_up: stepUp, ...(passkey ? { passkey: true } : {}) });
  }
  res.locals.stepUp = 'checked';
}

export function stepUpNotNeeded(res: Response): void {
  stepUpField(res);
  res.locals.stepUp = 'not_needed';
}

function stepUpField(res: Response): string {
  const key = String(res.locals.contractKey ?? '');
  const field = routeFor(key)?.stepUp?.password;
  if (!field) throw new Error(`${key} checks a step-up without \`stepUp\` in the contract`);
  return field;
}
