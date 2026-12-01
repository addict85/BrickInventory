/** The forced first-run chain (start password → own password → second factor) counts the login
 * or password change it just did as the step-up proof of the next forced step: asking for the
 * password a minute after typing it proves nothing new. Narrow on purpose: browser session only,
 * one named step, used once, five minutes (docs/SICHERHEIT.md "Step-up"). */
import type { Request } from 'express';

export const ONBOARDING_GRACE_MS = 5 * 60_000;
export type OnboardingStep = 'password_change' | 'second_factor_setup';

export function grantOnboardingProof(req: Request, step: OnboardingStep, now = Date.now()): void {
  if (req.session?.userId) req.session.onboardingProof = { step, until: now + ONBOARDING_GRACE_MS };
}

/** True once for the granted step within its window; a grant for another step stays untouched. */
export function takeOnboardingProof(req: Request, step: OnboardingStep, now = Date.now()): boolean {
  const g = req.session?.onboardingProof;
  if (!g || g.step !== step) return false;
  delete req.session.onboardingProof;
  return now <= g.until;
}
