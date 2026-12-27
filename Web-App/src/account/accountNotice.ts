/** The owner learns by mail when something about their accesses changes:
 * an intruder who sets a password or passkey would otherwise go unnoticed. */
import { log } from '../infra/log';
import type { ResetSideEffects, AccountNotice, MailServer } from '../mail';
import { logAndContinue, reportAndDeliver } from '../infra/error';
import { inSystemContext } from '../infra/accountContext';
import type { AccountContext } from './context';
import { lockToken } from './accountLock';

/** After these an intruder may hold the account or a lasting access to it (a token, passkey or QR
 * pairing outlives a password change): the mail carries "lock the account". */
const LOCK_LINK: ReadonlySet<AccountNotice> = new Set([
  'password_changed',
  'second_factor_disabled',
  'passkey_only_disabled',
  'token_added',
  'passkey_added',
  'qr_access_added',
  'voucher_revealed',
  'share_created',
  'share_extended',
]);

type Details = {
  name?: string | undefined;
  account?: string | undefined;
  actor?: string | undefined;
  what?: string | undefined;
  until?: string | undefined;
  resolved?: ResetSideEffects | undefined;
  cancelToken?: string | undefined;
  releaseToken?: string | undefined;
  address?: string | undefined;
};

// Also runs before login and for other accounts (all administrators): it therefore reads
// the recipient's language and household in the system frame.
function reportAccountChange(
  k: AccountContext,
  uid: number,
  kind: AccountNotice,
  details: Details = {},
  server?: MailServer,
): Promise<boolean> {
  return inSystemContext('account-notice', () => reportAccountChangeFor(k, uid, kind, details, server));
}

async function reportAccountChangeFor(
  kx: AccountContext,
  uid: number,
  kind: AccountNotice,
  details: Details,
  server?: MailServer,
): Promise<boolean> {
  const mail = server ? kx.mail.throughServer(server) : kx.mail;
  if (!(await mail.mailConfigured())) return false;
  const k = await kx.accounts.profileRow(uid);
  if (!k?.email) return false;
  const lang = (await kx.settings.foreignUserValue(uid, 'language')) ?? 'de';
  const household = await kx.household.parentNamesOf(uid);
  const r = await mail.mailAccountNotice(k.email, k.username, kind, {
    lang,
    household,
    ...(details.name ? { passkey: details.name } : {}),
    account: details.account,
    actor: details.actor,
    what: details.what,
    until: details.until,
    resolved: details.resolved,
    cancelToken: details.cancelToken,
    releaseToken: details.releaseToken,
    lockToken: LOCK_LINK.has(kind) ? lockToken(kx, uid) : undefined,
    address: details.address,
  });
  return r.success;
}

/** In the background: the response does not wait for the mail server, and an error does not undo the change. */
export function hintInBackground(
  k: AccountContext,
  uid: number,
  kind: AccountNotice,
  name?: string,
  details: Details = {},
): void {
  // A trace in the log even without a mail address; without name and label, which are typed freely.
  // Keys as in the login events, which monitoring reads.
  log.info(`[account] ${kind}`, { event: kind, account: uid });
  reportAccountChange(k, uid, kind, { ...details, name }).catch(logAndContinue(`account:notice-mail ${kind}`));
}

/** To all administrators: nobody should appoint an administrator or dismantle protection unnoticed.
 * `server`: through this mail server instead of the saved one. */
export function adminHintInBackground(
  k: AccountContext,
  kind: AccountNotice,
  details: Details,
  server?: MailServer,
): void {
  k.accounts
    .activeAdmin()
    .then(ids => Promise.all(ids.map(id => reportAccountChange(k, id, kind, details, server))))
    .catch(logAndContinue(`account:admin-notice ${kind}`));
}

/** After joining, the owner learns by mail whom they joined; in the background,
 * so the response does not wait for the mail server. */
export async function joinHousehold(k: AccountContext, uid: number, code: string) {
  const r = await k.household.redeemInvitation(uid, code);
  const me = await k.accounts.profileRow(uid);
  if (me?.email) {
    const language = await k.settings
      .userValue(uid, 'language', 'de')
      .catch(reportAndDeliver('settings:language', 'de'));
    void k.mail
      .mailHouseholdLinked(me.email, me.username, r.linked_to.username, String(language ?? 'de'), lockToken(k, uid))
      .catch(logAndContinue('household:notice-mail'));
  }
  return r;
}
