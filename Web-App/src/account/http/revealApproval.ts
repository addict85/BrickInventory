/** Revealing a voucher (PIN, PDF, export) needs a proof once, then stays open for a window: card numbers
 * with PIN are cash, so a stolen cookie or keyless app token alone must not read them, yet asking at
 * every card would train people to type their password into any dialog (docs/SECURITY-DESIGN.md, "Sign-in and session"). */
import type { Request, Response } from 'express';
import { familyFrom, APPROVAL_AT_MOST_S, APPROVAL_IDLE_S } from '../../devices';
import { DomainError } from '../../infra/errorTexts';
import { accessOf, signedInUserId } from './login';
import { isAppToken } from './stepGuard';
import type { AccountEdge } from '../area';

const IDLE_MS = APPROVAL_IDLE_S * 1000;
const AT_MOST_MS = APPROVAL_AT_MOST_S * 1000;
/** One notice per access and month: the first reveal is what an intruder cannot avoid. */
const NOTICE_WINDOW_MS = 30 * 86_400_000;

type Input = Record<string, string | number | object | null>;

/** The browser's window lives in the server-side session: it ends with logout and cannot be forged. */
function sessionWindowOpen(req: Request, now: number): boolean {
  const w = req.session?.voucherRelease;
  if (!w || now > w.until) return false;
  w.until = Math.min(now + IDLE_MS, w.max);
  return true;
}

/** Only for routes with `stepUp` and `step: 'voucher'`; the step guard at the entry ran before. */
export async function requireRevealApproval(
  d: AccountEdge,
  req: Request,
  res: Response,
  now = d.account.clock.now(),
): Promise<void> {
  const app = isAppToken(req);
  // For an app token the guard already slid a key-signed or proven window (stepApproval).
  if (app ? res.locals.stepApproval === 'approved' : sessionWindowOpen(req, now)) {
    res.locals.stepUp = 'checked';
    return;
  }
  const input = (req as Request & { input?: Input }).input ?? {};
  const uid = signedInUserId(req);
  const r = await d.login.confirmThrottled(uid, accessOf(req), {
    kind: 'step_up',
    proof: { password: input.password, code: input.code, passkey: input.passkey },
    passkeyAlone: true,
  });
  if (!r.ok) {
    const { kind, code, vars, stepUp, passkey } = r.refusal;
    throw new DomainError(kind, code, vars, { step_up: stepUp, ...(passkey ? { passkey: true } : {}) });
  }
  const f = familyFrom(req.apiUser);
  if (app && f) await d.login.openProvenApproval(f, 'voucher');
  else if (req.session?.userId) req.session.voucherRelease = { until: now + IDLE_MS, max: now + AT_MOST_MS };
  await noticeFirstReveal(d, req, uid);
  res.locals.stepUp = 'checked';
}

async function noticeFirstReveal(d: AccountEdge, req: Request, uid: number): Promise<void> {
  const seen = await d.account.countRequest('voucher-reveal', `${uid}:${accessOf(req)}`, NOTICE_WINDOW_MS);
  if (seen.count > 1) return;
  const label = req.session?.userId ? req.session.device : undefined;
  d.account.notifyInBackground(uid, 'voucher_revealed', label ?? (isAppToken(req) ? 'App' : 'Browser'));
}
