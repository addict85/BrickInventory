/** The step-up of the account-takeover steps and of every step that creates lasting access
 * (token, QR access, passkey, household link), for session and app token alike (rule: checkStepUp). */
import type { Request, Response } from 'express';
import { routeFor } from '../../contract';
import { DomainError } from '../../infra/errorTexts';
import { accessOf, signedInUserId } from './login';
import type { AccountEdge } from '../area';
import { isAppToken } from './stepGuard';
import { takeOnboardingProof, type OnboardingStep } from './onboardingProof';

const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === '';

/** Only for routes with `stepUp`; contractRouter refuses a success that decided nothing.
 * `onboarding`: the route is that forced first-run step, so a fresh grant may stand in for the proof. */
export async function requireStepUp(
  d: AccountEdge,
  req: Request,
  res: Response,
  onboarding?: OnboardingStep,
): Promise<void> {
  const field = stepUpFields(res);
  const input = (req as Request & { input?: Record<string, string | number | object | null> }).input ?? {};
  const noProof = blank(input[field.password]) && blank(input[field.code ?? 'code']) && blank(input.passkey);
  if (onboarding && noProof && !isAppToken(req) && takeOnboardingProof(req, onboarding, d.account.clock.now())) {
    res.locals.stepUp = 'checked';
    return;
  }
  const r = await d.login.confirmThrottled(signedInUserId(req), accessOf(req), {
    kind: 'step_up',
    proof: { password: input[field.password], code: input[field.code ?? 'code'], passkey: input.passkey },
  });
  if (!r.ok) {
    const { kind, code, vars, stepUp, passkey } = r.refusal;
    throw new DomainError(kind, code, vars, { step_up: stepUp, ...(passkey ? { passkey: true } : {}) });
  }
  // Any fresh proof of an administrator's browser session also covers the next administrator steps.
  if (req.session?.userId && req.session.isAdmin) openAdminApproval(req, d.account.clock.now());
  res.locals.stepUp = 'checked';
}

const ADMIN_IDLE_MS = 5 * 60_000;
const ADMIN_AT_MOST_MS = 15 * 60_000;

/** The code that confirms a new second factor follows a step-up and is itself a fresh proof: the
 * administrator's next step need not wait for the authenticator's next code, as a used one is refused. */
export function approveAfterNewFactor(d: AccountEdge, req: Request): void {
  if (req.session?.userId && req.session.isAdmin) openAdminApproval(req, d.account.clock.now());
}

function openAdminApproval(req: Request, now: number): void {
  req.session.adminRelease = { until: now + ADMIN_IDLE_MS, max: now + ADMIN_AT_MOST_MS };
}

/** Administrator steps (accounts, roles, global settings) need a fresh proof, so a stolen admin cookie alone
 * hands out no rights. After a proof a short window in the server-side session spares a dialog at every
 * click of a series; it ends with logout. App tokens have no session and prove each step. */
export async function requireAdminStepUp(d: AccountEdge, req: Request, res: Response): Promise<void> {
  stepUpFields(res);
  const now = d.account.clock.now();
  const w = req.session?.userId ? req.session.adminRelease : undefined;
  if (w && now <= w.until) {
    w.until = Math.min(now + ADMIN_IDLE_MS, w.max);
    res.locals.stepUp = 'checked';
    return;
  }
  await requireStepUp(d, req, res);
  if (req.session?.userId) openAdminApproval(req, now);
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
