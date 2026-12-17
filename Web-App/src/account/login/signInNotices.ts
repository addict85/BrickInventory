/** New-device notices: the database writes them (migration 0151), the web process may only drop the
 * one of a device it recognises, and the jobs service sends the rest. */
import { log } from '../../infra/log';
import { inSystemContext } from '../../infra/accountContext';
import { reportError } from '../../infra/error';
import { lockToken } from '../accountLock';
import { sessionDigest } from '../session';
import type { AccountContext } from '../context';
import type { SignInNotice } from '../repository/signInNotices';

/** Long enough for confirm_known_device() of the same sign-in to drop the notice first. */
const NOTICE_WAIT_S = 120;
/** A mail that keeps failing is given up after a day; the admin log keeps the trace. */
const GIVE_UP_MS = 24 * 3_600_000;

type Outcome = 'sent' | 'no_mail' | 'failed';

/** After the session is saved: the database recognises the device or keeps the notice. */
export function confirmDevice(k: AccountContext, sessionId: string, secret: string): Promise<boolean> {
  return k.signIns.confirmKnownDevice(sessionDigest(sessionId), secret);
}

/** One mail per account and hour, with every new device since the last. */
export async function sendSignInNotices(k: AccountContext): Promise<number> {
  let mails = 0;
  for (const uid of await k.signIns.dueAccounts(NOTICE_WAIT_S)) {
    const notices = await k.signIns.claim(uid, NOTICE_WAIT_S);
    if (!notices.length) continue;
    const outcome = await mailNotices(k, uid, notices).catch((e: unknown): Outcome => {
      reportError('account:sign-in-notice', e);
      return 'failed';
    });
    log.info('[account] new_device', { event: 'new_device', account: uid, outcome });
    if (outcome === 'sent') mails++;
    else if (outcome === 'failed' && !givenUp(k, notices)) await k.signIns.release(notices.map(n => n.id));
    else await k.log.logEntry(uid, uid, 'new_device_unmailed', describe(notices));
  }
  return mails;
}

function givenUp(k: AccountContext, notices: SignInNotice[]): boolean {
  return notices.some(n => k.clock.now() - new Date(n.created_at).getTime() > GIVE_UP_MS);
}

function describe(notices: SignInNotice[]): string {
  return notices
    .map(n => `${n.kind === 'token' ? 'App' : 'Browser'} ${n.label ?? '-'} ${new Date(n.created_at).toISOString()}`)
    .join('; ');
}

// Language and address of the recipient are read in the system frame, as for every notice.
function mailNotices(k: AccountContext, uid: number, notices: SignInNotice[]): Promise<Outcome> {
  return inSystemContext('sign-in-notice', async (): Promise<Outcome> => {
    if (!(await k.mail.mailConfigured())) return 'no_mail';
    const profile = await k.accounts.profileRow(uid);
    if (!profile?.email) return 'no_mail';
    const lang = String(await k.settings.userValue(uid, 'language', 'de'));
    const entries = notices.map(n => ({ kind: n.kind, label: n.label, at: n.created_at }));
    const r = await k.mail.mailSignInNotice(profile.email, profile.username, entries, {
      lang,
      lockToken: lockToken(k, uid),
    });
    return r.success ? 'sent' : 'failed';
  });
}

export function cleanupSignInNotices(k: AccountContext): Promise<number> {
  return k.signIns.cleanup();
}
