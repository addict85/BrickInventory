/** In the forced first-run chain the login or password change just made proves the next step: asking
 * for the password a minute later proves nothing. Browser session, one named step, once, five minutes. */
import type { Request } from 'express';

const ONBOARDING_GRACE_MS = 5 * 60_000;
export type OnboardingStep = 'password_change' | 'second_factor_setup';

export function grantOnboardingProof(req: Request, step: OnboardingStep, now: number): void {
  if (req.session?.userId) req.session.onboardingProof = { step, until: now + ONBOARDING_GRACE_MS };
}

/** True once for the granted step within its window; a grant for another step stays untouched. */
export function takeOnboardingProof(req: Request, step: OnboardingStep, now: number): boolean {
  const g = req.session?.onboardingProof;
  if (!g || g.step !== step) return false;
  delete req.session.onboardingProof;
  return now <= g.until;
}
