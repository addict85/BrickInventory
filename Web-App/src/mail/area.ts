/** The mail factory: every mail reads SMTP and theme from the settings carried by the
 * context at send time, so no module needs the process. */
import { bindAll, bound, type Inspect } from '../infra/area';
import type { Database } from '../../db/database';
import * as mailer from './mailer';
import type { SettingsServices } from '../settings';
import type { MailDependencies, MailContext } from './context';

export type { MailDependencies, MailContext } from './context';

/** The `smtp_*` settings of a mail server that is not, or no longer, the saved one. */
export type MailServer = Record<string, string>;

export function createMail(a: MailDependencies, inspect?: Inspect<MailContext>) {
  const k: MailContext = { settings: a.settings, config: a.config, clock: a.clock };
  inspect?.(k);
  const services = {
    buildAlertMail: bound(k)(mailer.buildAlertMail),
    ...bindAll(k, mailer, ['mailReady', 'mailConfigured']),
    reportSmtpLegacySetting: bound(k)(mailer.reportSmtpLegacySetting),
    reportUnusableSender: bound(k)(mailer.reportUnusableSender),
    mailUsernameTaken: bound(k)(mailer.sendUsernameTakenMail),
    mailEmailChanged: bound(k)(mailer.sendEmailChangedMail),
    mailHouseholdLinked: bound(k)(mailer.sendHouseholdLinkedMail),
    mailAccountNotice: bound(k)(mailer.sendAccountNoticeMail),
    mailSignInNotice: bound(k)(mailer.sendSignInNoticeMail),
    sendMail: bound(k)(mailer.sendMail),
    mailPasswordReset: bound(k)(mailer.sendPasswordResetMail),
    mailRegistrationAttempt: bound(k)(mailer.sendRegistrationAttemptMail),
    mailVerification: bound(k)(mailer.sendVerificationMail),
    sendSmtpTest: bound(k)(mailer.sendSmtpTest),
    mailShareInvite: bound(k)(mailer.sendShareInviteMail),
    mailShareCode: bound(k)(mailer.sendShareCodeMail),
  };
  // No access of its own: inside a transaction the sender reads the settings through it.
  return Object.assign(services, {
    over: (db: Database): typeof services => createMail({ ...a, settings: a.settings.over(db) }),
    throughServer: (server: MailServer): typeof services =>
      createMail({
        ...a,
        settings: {
          ...a.settings,
          globalValue: ((key: string, fallback?: string) =>
            Object.hasOwn(server, key)
              ? Promise.resolve(server[key])
              : a.settings.globalValue(key, fallback as string)) as SettingsServices['globalValue'],
        },
      }),
  });
}

export type MailServices = ReturnType<typeof createMail>;
