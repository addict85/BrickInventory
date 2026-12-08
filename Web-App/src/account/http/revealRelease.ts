/** Revealing a voucher (PIN, PDF, export) needs a proof once, then stays open for a window: card numbers
 * with PIN are cash, so a stolen cookie or keyless app token alone must not read them, yet asking at
 * every card would train people to type their password into any dialog (docs/SICHERHEIT.md "Gutscheine"). */
import type { Request, Response } from 'express';
import { familyFrom, RELEASE_AT_MOST_S, RELEASE_IDLE_S } from '../../devices';
import { DomainError } from '../../infra/errorTexts';
import { accessOf, signedInUserId } from './login';
import { isAppToken } from './stepGuard';
import type { AccountServices } from '../area';

const IDLE_MS = RELEASE_IDLE_S * 1000;
const AT_MOST_MS = RELEASE_AT_MOST_S * 1000;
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

/** Only for routes with `stepUp` and `step: 'voucher'`; the step guard at the inbox ran before. */
export async function requireRevealRelease(
  account: AccountServices,
  req: Request,
  res: Response,
  now = account.clock.now(),
): Promise<void> {
  const app = isAppToken(req);
  // For an app token the guard already slid a key-signed or proven window (stepRelease).
  if (app ? res.locals.stepRelease === 'released' : sessionWindowOpen(req, now)) {
    res.locals.stepUp = 'checked';
    return;
  }
  const input = (req as Request & { input?: Input }).input ?? {};
  const uid = signedInUserId(req);
  const r = await account.confirmThrottled(uid, accessOf(req), {
    kind: 'step_up',
    proof: { password: input.password, code: input.code, passkey: input.passkey },
    passkeyAlone: true,
  });
  if (!r.ok) {
    const { kind, code, vars, stepUp, passkey } = r.refusal;
    throw new DomainError(kind, code, vars, { step_up: stepUp, ...(passkey ? { passkey: true } : {}) });
  }
  const f = familyFrom(req.apiUser);
  if (app && f) await account.openProvenRelease(f, 'voucher');
  else if (req.session?.userId) req.session.voucherRelease = { until: now + IDLE_MS, max: now + AT_MOST_MS };
  await noticeFirstReveal(account, req, uid);
  res.locals.stepUp = 'checked';
}

async function noticeFirstReveal(account: AccountServices, req: Request, uid: number): Promise<void> {
  const seen = await account.countRequest('voucher-reveal', `${uid}:${accessOf(req)}`, NOTICE_WINDOW_MS);
  if (seen.count > 1) return;
  const label = req.session?.userId ? req.session.device : undefined;
  account.hintInBackground(uid, 'voucher_revealed', label ?? (isAppToken(req) ? 'App' : 'Browser'));
}
