import { failDomain } from '../../infra/errorTexts';
import { emailValid } from '../../infra/validate';
import type { ManagementContext } from '../context';

/** Stored key: values already in the database keep their German names, only code is English. */
const SETUP_DONE = 'einrichtung_erledigt';
const BRICKLINK_KEYS = [
  'bricklink_consumer_key',
  'bricklink_consumer_secret',
  'bricklink_token',
  'bricklink_token_secret',
];

/** Open as long as the administrator has not completed it AND something is missing:
 * a configured installation never sees the wizard. */
export async function setupWizard(k: ManagementContext, uid: number) {
  const present = async (key: string) => !!(await k.settings.globalValue(key));
  const password = await k.account.passwordSwitchDue(uid);
  const sources = {
    rebrickable: await present('rebrickable_api_key'),
    brickset: await present('brickset_api_key'),
    bricklink: (await Promise.all(BRICKLINK_KEYS.map(present))).every(Boolean),
  };
  const done = await present(SETUP_DONE);
  return { open: !done && (password || !sources.rebrickable), change_password: password, sources };
}

export async function completeSetup(k: ManagementContext): Promise<void> {
  await k.settings.setGlobalValue(SETUP_DONE, '1');
}

/** Throttled per administrator: otherwise the mail server would be a relay to any address
 * for a captured administrator session. Without a recipient the administrator's own address. */
export async function smtpTest(k: ManagementContext, uid: number, recipient: string | undefined, lang: string) {
  const tooOften = await k.account.accountThrottled('smtp-test', uid, 10, 60 * 60 * 1000);
  if (tooOften) failDomain('too_many', 'too_many_requests', { minutes: tooOften.waitMin });
  const to = (recipient ?? '').trim() || (await k.account.profile(uid))?.email || '';
  if (!emailValid(to)) failDomain('invalid', 'no_target_email');
  return k.mail.sendSmtpTest(to, lang);
}
