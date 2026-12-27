// Deadlines of browser sessions: an unattended browser must not stay signed in indefinitely.
import { type AppConfig, DEFAULT } from '../../infra/config';
import type { Clock } from '../../infra/clock';

/** @internal only tests read it */
export const IDLE_DEFAULT_MIN = DEFAULT.sessionIdleMin;

export const sessionIdleMs = (config: Pick<AppConfig, 'sessionIdleMin'>) => config.sessionIdleMin * 60_000;

/** In seconds for the session store; computed once instead of in two places. */
export const sessionIdleSec = (config: Pick<AppConfig, 'sessionIdleMin'>) => Math.round(sessionIdleMs(config) / 1000);

// The idle deadline slides: whoever works daily would otherwise stay
// logged in forever. The maximum duration counts from login.
const sessionMaxMs = (config: Pick<AppConfig, 'sessionMaxHours'>) => config.sessionMaxHours * 3_600_000;

export interface SessionDeadlines {
  maxMs: number;
  adminMaxMs: number;
  adminIdleMs: number;
}

/** Admins never longer than everyone else, even if someone sets the general deadlines shorter. */
export const sessionDeadlines = (
  config: Pick<AppConfig, 'sessionMaxHours' | 'sessionIdleMin' | 'sessionAdminMaxHours' | 'sessionAdminIdleMin'>,
): SessionDeadlines => ({
  maxMs: sessionMaxMs(config),
  adminMaxMs: Math.min(config.sessionAdminMaxHours, config.sessionMaxHours) * 3_600_000,
  adminIdleMs: Math.min(config.sessionAdminIdleMin, config.sessionIdleMin) * 60_000,
});

type SessionWithDeadline = {
  userId?: number;
  isAdmin?: boolean;
  signedInAt?: number;
  lastlyAt?: number;
  destroy(f: (e?: unknown) => void): void;
};

/** The idleness of admins is measured by the session itself (the store knows one deadline for all),
 * written at most once per minute, otherwise every request would save the session anew. */
export function sessionMaxDuration(f: SessionDeadlines, clock: Clock) {
  return (req: { session?: SessionWithDeadline }, _res: unknown, next: (e?: unknown) => void) => {
    const s = req.session;
    if (!s?.userId) return next();
    if (expired(s, f, clock.now())) return s.destroy((e?: unknown) => next(e));
    next();
  };
}

/** Stamps a session seen for the first time; @returns whether one of its deadlines has passed. */
function expired(s: SessionWithDeadline, f: SessionDeadlines, now: number): boolean {
  const admin = s.isAdmin === true;
  if (typeof s.signedInAt !== 'number') s.signedInAt = now;
  if (admin && typeof s.lastlyAt !== 'number') s.lastlyAt = now;
  if (now - s.signedInAt > (admin ? f.adminMaxMs : f.maxMs)) return true;
  if (!admin) return false;
  const lastUsed = s.lastlyAt ?? now;
  if (now - lastUsed > f.adminIdleMs) return true;
  if (now - lastUsed >= Math.min(60_000, f.adminIdleMs / 4)) s.lastlyAt = now;
  return false;
}
