/** Profile of the own account: name, username and address. A new address only applies
 * after the link; the mails go through the mail area. */
import crypto from 'node:crypto';
import { mailBasisUrl } from '../infra/baseUrl';
import { failDomain } from '../infra/errorTexts';
import { attempts, valueOr } from '../infra/result';
import { inSystemContext } from '../infra/accountContext';
import { tokenDigest } from './deviceToken';
import { accountThrottled } from './targetThrottle';
import { withAccessEnd } from './accessEnd';
import { endAccesses } from './accounts';
import { hintInBackground } from './accountNotice';
import type { Account as AccountRow } from './repository/accounts';
import type { AccountContext } from './context';

type Account = AccountRow;
export interface ProfileInput {
  username?: string | undefined;
  email?: string | null | undefined;
  first_name?: string | null | undefined;
  last_name?: string | null | undefined;
}

export function emailWillChange(user: Account, email: string | null | undefined): email is string {
  return !!email && email.toLowerCase() !== String(user.email || '').toLowerCase();
}

/** A login is enough (owner's decision); the mail to the old address carries the way back.
 * A new address only applies after its link; until then the old one applies, the new one occupies nothing. */
export async function changeProfile(
  k: AccountContext,
  user: Account,
  e: ProfileInput,
): Promise<{ emailChanged: boolean; emailSent?: boolean }> {
  const nameNew = !!e.username && e.username.toLowerCase() !== String(user.username || '').toLowerCase();
  const newEmail = emailWillChange(user, e.email);
  if (nameNew || newEmail) {
    // Every availability check reveals whether an account exists; registration hides that.
    const tooOften = await accountThrottled(k, 'profil-vergabe', user.id, 10, 60 * 60 * 1000);
    if (tooOften) failDomain('too_many', 'too_many_requests', { minutes: tooOften.waitMin });
    if (nameNew && e.username && (await k.accounts.nameTaken(e.username, user.id)))
      failDomain('invalid', 'username_taken');
  }
  const fields: Record<string, unknown> = {};
  if (e.first_name !== undefined) fields.first_name = e.first_name || null;
  if (e.last_name !== undefined) fields.last_name = e.last_name || null;
  const save = async () => {
    if (e.username) await k.accounts.changeUsernames(user.id, e.username);
    await k.accounts.changeNames(user.id, fields);
  };
  if (!newEmail) {
    await save();
    return { emailChanged: false };
  }
  const email = String(e.email);
  const token = crypto.randomBytes(32).toString('hex');
  const revert = crypto.randomBytes(32).toString('hex');
  await k.accounts.rememberEmailNew(user.id, email, tokenDigest(token), new Date(k.clock.now() + DAY_MS), {
    hash: tokenDigest(revert),
    until: new Date(k.clock.now() + REVERT_DAYS * DAY_MS),
  });
  await save();
  return { emailChanged: true, emailSent: await addressMails(k, user, email, token, revert) };
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Longer than the new address's link: the owner may read the old mailbox only days later. */
const REVERT_DAYS = 7;

/** „Das war ich nicht“, without login: whoever changed the address holds a session, so every access ends. */
export async function revertEmailChange(k: AccountContext, token: string): Promise<boolean> {
  const uid = await withAccessEnd(
    k,
    (id: number | null) => id,
    async t => {
      const id = token ? await t.accounts.takeBackEmail(tokenDigest(token)) : null;
      if (id) await endAccesses(t, id);
      return id;
    },
  );
  if (uid) hintInBackground(k, uid, 'accesses_ended');
  return uid !== null;
}

/** Language of the account, not the default. Taken answers like free, otherwise
 * addresses could be probed; the owner gets a notice instead of the link. */
async function addressMails(
  k: AccountContext,
  user: Account,
  email: string,
  token: string,
  revert: string,
): Promise<boolean> {
  // Also that of the owner of an address, another account: in the system frame.
  const language = async (uid: number) =>
    String(
      valueOr(
        await attempts(
          'anmeldung:sprache',
          inSystemContext('adressmail', () => k.settings.userValue(uid, 'language', 'de')),
        ),
        'de',
      ),
    );
  const lang = await language(user.id);
  const basis = mailBasisUrl();
  let sent = false;
  const holder = await k.accounts.accountWithEmail(email);
  if (holder && holder.id !== user.id) {
    if (basis)
      sent = valueOr(
        await attempts(
          'anmeldung:versuchsmail',
          k.mail.mailRegistrationAttempt(holder.email, await language(holder.id), 'adresse'),
        ),
        { success: false },
      ).success;
  } else if (basis) {
    sent = valueOr(
      await attempts('anmeldung:bestaetigungsmail', k.mail.mailVerification(email, token, basis, lang, 'adresse')),
      { success: false },
    ).success;
  }
  // The old address learns about it — if it was not the owner, they notice that way.
  if (user.email)
    await attempts(
      'anmeldung:hinweis-alte-adresse',
      k.mail.mailEmailChanged(
        user.email,
        user.username,
        email,
        lang,
        basis ? `${basis}/email-nicht-ich#token=${revert}` : null,
      ),
    );
  return sent;
}
