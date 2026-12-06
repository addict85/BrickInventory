// Sending mail is a tool, not a route.

import type { MailContext } from './context';
import { baseUrl } from '../infra/baseUrl';
import { esc, emailTemplate, emailBtn, infoBox, DIVIDER, mailTheme } from './template';
import { sendMail, testSmtp } from './transport';
import { failDomain } from '../infra/errorTexts';
const setting = (k: MailContext, key: string) => k.settings.globalValue(key, '');

// Re-exported so callers and tests keep a single address.
export { MAIL_THEMES, mailTheme, emailTemplate } from './template';
export {
  reportSmtpLegacySetting,
  linkForConsole,
  maskAddress,
  isSingleRecipient,
  sendMail,
  testSmtp,
} from './transport';
export * from './accountMails';
export * from './alertMail';

/** Without a mail server there is no notice: the console does not reach the owner. */
export async function mailConfigured(k: MailContext): Promise<boolean> {
  return !!(await setting(k, 'smtp_host')) && !!(await setting(k, 'smtp_user'));
}

/** A link by mail only arrives with a mail server AND a public base URL; `incoming` holds values being saved right now. */
export async function mailReady(
  k: MailContext,
  incoming: { smtp_host?: unknown; smtp_user?: unknown } = {},
): Promise<boolean> {
  const value = async (n: 'smtp_host' | 'smtp_user') =>
    incoming[n] !== undefined ? String(incoming[n] ?? '') : await setting(k, n);
  return !!baseUrl() && !!(await value('smtp_host')) && !!(await value('smtp_user'));
}

export type AccountNotice =
  | 'passkey_added'
  | 'password_changed'
  | 'password_reset'
  | 'token_added'
  | 'qr_access_added'
  | 'second_factor_removed'
  | 'admin_appointed'
  | 'admin_factor_removed'
  | 'token_reused'
  | 'password_by_admin'
  | 'admin_password_set'
  | 'second_factor_enabled'
  | 'second_factor_disabled'
  | 'login_throttled'
  | 'login_daily_limit'
  | 'second_factor_locked'
  | 'confirmation_throttled'
  | 'settings_changed'
  | 'access_ended'
  | 'session_ended'
  | 'accesses_ended'
  | 'takeover_announced'
  | 'admin_takeover_announced'
  | 'admin_takeover_cancelled'
  | 'old_codes_expiry'
  | 'admin_action_performed'
  | 'admin_action_received'
  | 'login_release'
  | 'account_locked';

/** No secrets; a link only for cancelling or releasing, sent to the account itself. `household` names the accounts that see
 * this collection: an intruder could have added themselves there. */
/** What "forgot password" ended besides the password. */
export type ResetSideEffects = { household: string[]; invitations: number; address: string | null };

/** The one sentence about what happened to the account. */
type NoticeDetails = {
  resolved?: ResetSideEffects | undefined;
  passkey?: string;
  account?: string | undefined;
  actor?: string | undefined;
  what?: string | undefined;
  until?: string | undefined;
  /** Plain text of a link (cancelling an announcement, releasing a sign-in); only to the target. */
  cancelToken?: string | undefined;
  releaseToken?: string | undefined;
  /** "This wasn't me": locks the account (src/account/accountLock.ts). */
  lockToken?: string | undefined;
  address?: string | undefined;
};

/** What an administrator wants to change on another account, and from when (UTC, without the server's locale). */
function takeover(o: NoticeDetails, en: boolean): { what: string; until: string } {
  const kinds = (o.what ?? '').split(', ');
  const sentence: Record<string, [string, string]> = {
    password: ['ein neues Passwort setzen', 'set a new password'],
    second_factor: ['den zweiten Faktor entfernen', 'remove the second factor'],
    deactivate: ['das Konto deaktivieren', 'deactivate the account'],
    revoke_role: ['die Administratorrechte entziehen', 'revoke the administrator rights'],
    delete: ['das Konto löschen', 'delete the account'],
  };
  const what = kinds.map(a => (sentence[a] ?? ['', ''])[en ? 1 : 0]).join(en ? ' and ' : ' und ');
  return { what, until: o.until ? `${o.until.slice(0, 16).replace('T', ' ')} UTC` : '' };
}

/** The owner should see what an intruder might have created and what was removed. */
function sideEffectsSentence(g: ResetSideEffects | undefined, en: boolean): string {
  if (!g) return '';
  const parts: string[] = [];
  if (g.household.length)
    parts.push(
      en
        ? `the link to ${g.household.map(n => `“${n}”`).join(', ')} (these accounts could see your collection)`
        : `die Verknüpfung mit ${g.household.map(n => `„${n}“`).join(', ')} (diese Konten sahen deine Sammlung)`,
    );
  if (g.address)
    parts.push(
      en
        ? `the pending change of your email address to ${g.address}`
        : `die ausstehende Änderung deiner E-Mail-Adresse auf ${g.address}`,
    );
  if (g.invitations)
    parts.push(en ? `${g.invitations} open household invitation(s)` : `${g.invitations} offene Haushaltseinladung(en)`);
  if (!parts.length) return '';
  return en ? ` Also removed: ${parts.join('; ')}.` : ` Ausserdem aufgehoben: ${parts.join('; ')}.`;
}

function takeoverSentences(o: NoticeDetails, en: boolean) {
  const account = o.account ?? '';
  const actor = o.actor ?? '';
  const addressOr = o.address ?? '?';
  const u = takeover(o, en);
  return {
    takeover_announced: en
      ? `the administrator “${actor}” wants to ${u.what} for your account. This takes effect on ${u.until}. If you do not want this, sign in before then (signing out and in again is enough) or open the link below; the change is then dropped. If you asked for it yourself, you need not do anything.`
      : `der Administrator „${actor}“ will für dein Konto ${u.what}. Das gilt ab ${u.until}. Willst du das nicht, melde dich vorher an (ab- und wieder anmelden genügt) oder öffne den Link unten; dann entfällt die Änderung. Hast du selbst darum gebeten, musst du nichts tun.`,
    admin_takeover_announced: en
      ? `“${actor}” wants to ${u.what} for the account “${account}”, effective ${u.until} unless “${account}” signs in before then.`
      : `„${actor}“ will für das Konto „${account}“ ${u.what}, wirksam ab ${u.until}, wenn sich „${account}“ bis dahin nicht anmeldet.`,
    admin_takeover_cancelled: en
      ? `“${account}” signed in or cancelled by the link in the email; the announced change (${u.what}) is dropped.`
      : `„${account}“ hat sich angemeldet oder über den Link in der Mail abgebrochen; die angekündigte Änderung (${u.what}) entfällt.`,
    admin_action_performed: en
      ? `the announced change by the administrator “${actor}” took effect: ${u.what}.`
      : `die angekündigte Änderung des Administrators „${actor}“ ist wirksam: ${u.what}.`,
    admin_action_received: en
      ? `the change to the administrator account “${account}” announced by “${actor}” took effect: ${u.what}.`
      : `die von „${actor}“ angekündigte Änderung am Administratorkonto „${account}“ ist wirksam: ${u.what}.`,
    login_release: en
      ? `your account reached the limit of failed sign-in attempts. Signing in with the password from a new place (address ${addressOr}) is blocked for now. If that was you, open the link below: it allows signing in from that address again. If not, ignore this email.`
      : `für dein Konto ist die Grenze der Fehlversuche erreicht. Mit dem Passwort ist die Anmeldung von einem neuen Ort (Adresse ${addressOr}) vorerst gesperrt. Warst du das, öffne den Link unten: Er schaltet die Anmeldung von dieser Adresse wieder frei. Sonst ignoriere diese Mail.`,
    old_codes_expiry: en
      ? `you signed in with a recovery code from before 1 November 2026. Codes of that kind are only accepted until ${u.until}. Create new recovery codes under Menu → Account → Two-factor authentication.`
      : `du hast dich mit einem Wiederherstellungscode von vor dem 01.11.2026 angemeldet. Codes dieser Art gelten nur noch bis ${u.until}. Erzeuge unter Menü → Konto → Zweiter Faktor neue Wiederherstellungscodes.`,
  };
}

function ownAccessSentences(o: NoticeDetails, en: boolean) {
  const passkey = o.passkey ?? '';
  return {
    passkey_added: en
      ? `a new passkey (“${passkey}”) was added to your account.`
      : `deinem Konto wurde ein neuer Passkey („${passkey}“) hinzugefügt.`,
    password_changed: en ? 'the password of your account was changed.' : 'das Passwort deines Kontos wurde geändert.',
    password_reset:
      (en
        ? 'the password of your account was reset by email. All sign-ins, app tokens and passkeys were ended.'
        : 'das Passwort deines Kontos wurde per E-Mail zurückgesetzt. Alle Anmeldungen, App-Zugänge und Passkeys wurden beendet.') +
      sideEffectsSentence(o.resolved, en),
    token_added: en
      ? `a new app token (“${passkey}”) was created for your account.`
      : `für dein Konto wurde ein neuer App-Zugang („${passkey}“) erzeugt.`,
    qr_access_added: en
      ? 'a QR code to sign in the app was created for your account.'
      : 'für dein Konto wurde ein QR-Code zur Anmeldung der App erzeugt.',
  };
}

function adminAccessSentences(o: NoticeDetails, en: boolean) {
  const account = o.account ?? '';
  const actor = o.actor ?? '';
  return {
    second_factor_removed: en
      ? `the administrator “${actor}” removed the second factor of your account.`
      : `der Administrator „${actor}“ hat den zweiten Faktor deines Kontos entfernt.`,
    admin_appointed: en
      ? `“${actor}” made the account “${account}” an administrator.`
      : `„${actor}“ hat das Konto „${account}“ zum Administrator gemacht.`,
    admin_factor_removed: en
      ? `“${actor}” removed the second factor of the account “${account}”.`
      : `„${actor}“ hat den zweiten Faktor des Kontos „${account}“ entfernt.`,
    password_by_admin: en
      ? `the administrator “${actor}” set a new password for your account. All sign-ins and app tokens were ended.`
      : `der Administrator „${actor}“ hat ein neues Passwort für dein Konto gesetzt. Alle Anmeldungen und App-Zugänge wurden beendet.`,
    admin_password_set: en
      ? `“${actor}” set a new password for the account “${account}”.`
      : `„${actor}“ hat ein neues Passwort für das Konto „${account}“ gesetzt.`,
  };
}

function securitySentences(o: NoticeDetails, en: boolean) {
  const account = o.account ?? '';
  const actor = o.actor ?? '';
  const passkey = o.passkey ?? '';
  return {
    second_factor_enabled: en
      ? 'a second factor (authenticator app) was set up for your account. All other sign-ins and app tokens were ended.'
      : 'für dein Konto wurde ein zweiter Faktor (Authenticator-App) eingerichtet. Alle anderen Anmeldungen und App-Zugänge wurden beendet.',
    second_factor_disabled: en
      ? 'the second factor of your account was turned off.'
      : 'der zweite Faktor deines Kontos wurde abgeschaltet.',
    account_locked:
      (en
        ? 'your account was locked via the link in a notice mail: all sign-ins, app tokens and passkeys were ended and the password no longer works. Set a new password via “Forgot password”.'
        : 'dein Konto wurde über den Link in einer Hinweis-Mail gesperrt: Alle Anmeldungen, App-Zugänge und Passkeys sind beendet, das Passwort gilt nicht mehr. Setze über „Passwort vergessen“ ein neues.') +
      sideEffectsSentence(o.resolved, en),
    login_throttled: en
      ? 'there were several failed sign-in attempts for your account; further attempts are slowed down for now.'
      : 'für dein Konto gab es mehrere fehlgeschlagene Anmeldeversuche; weitere Versuche werden vorerst gebremst.',
    login_daily_limit: en
      ? 'there were 50 failed sign-in attempts for your account within 24 hours. For now, signing in with the password only works together with the second factor; a passkey or “Forgot password” work as before. Change your password if it may be known.'
      : 'für dein Konto gab es 50 fehlgeschlagene Anmeldeversuche in 24 Stunden. Mit dem Passwort geht die Anmeldung vorerst nur zusammen mit dem zweiten Faktor; Passkey und „Passwort vergessen“ gehen wie bisher. Ändere dein Passwort, falls es bekannt sein könnte.',
    second_factor_locked: en
      ? 'someone entered the right password for your account but many wrong codes of the second factor. For up to 24 hours, sign-in only works with a recovery code or a passkey. Change your password: it is probably known.'
      : 'für dein Konto wurde das richtige Passwort, aber vielfach ein falscher Code des zweiten Faktors eingegeben. Bis zu 24 Stunden geht die Anmeldung nur mit einem Wiederherstellungscode oder Passkey. Ändere dein Passwort: Es ist vermutlich bekannt.',
    confirmation_throttled: en
      ? 'in a signed-in session or app of your account, the password or code was entered wrongly several times when confirming; further attempts are slowed down for now.'
      : 'in einer angemeldeten Sitzung oder App deines Kontos wurde beim Bestätigen mehrmals ein falsches Passwort oder ein falscher Code eingegeben; weitere Versuche werden vorerst gebremst.',
    settings_changed: en
      ? `“${actor}” changed security-relevant settings: ${account}.`
      : `„${actor}“ hat sicherheitsrelevante Einstellungen geändert: ${account}.`,
    access_ended: en
      ? `the app token “${passkey}” of your account was signed out from another device.`
      : `der App-Zugang „${passkey}“ deines Kontos wurde von einem anderen Gerät aus abgemeldet.`,
    session_ended: en
      ? `the browser sign-in “${passkey || 'Browser'}” of your account was signed out from another device.`
      : `die Browser-Anmeldung „${passkey || 'Browser'}“ deines Kontos wurde von einem anderen Gerät aus abgemeldet.`,
    accesses_ended: en
      ? 'all other sign-ins and app tokens of your account were ended.'
      : 'alle anderen Anmeldungen und App-Zugänge deines Kontos wurden beendet.',
    token_reused: en
      ? `an already replaced app token (“${passkey}”) was used again, so someone has a copy. All tokens of that device were ended; sign in to the app again.`
      : `ein schon ersetzter App-Zugang („${passkey}“) wurde erneut benutzt, jemand hat also eine Kopie. Alle Zugänge dieses Geräts sind beendet; melde die App neu an.`,
  };
}

function noticeSentence(kind: AccountNotice, o: NoticeDetails, en: boolean): string {
  const sentences: Record<AccountNotice, string> = {
    ...takeoverSentences(o, en),
    ...ownAccessSentences(o, en),
    ...adminAccessSentences(o, en),
    ...securitySentences(o, en),
  };
  return sentences[kind];
}

/** Cancelling a takeover or releasing a blocked sign-in: only with a public base URL. */
function noticeLink(o: NoticeDetails, en: boolean): { url: string; button: string } | null {
  const base = baseUrl();
  if (base && o.cancelToken)
    return {
      url: `${base}/uebernahme-abbrechen#token=${o.cancelToken}`,
      button: en ? 'Cancel the change' : 'Änderung abbrechen',
    };
  if (base && o.releaseToken)
    return {
      url: `${base}/anmeldung-freigeben#token=${o.releaseToken}`,
      button: en ? 'Allow this sign-in' : 'Anmeldung freigeben',
    };
  if (base && o.lockToken)
    return {
      url: `${base}/konto-sperren#token=${o.lockToken}`,
      button: en ? 'This wasn’t me – lock the account' : 'Das war ich nicht – Konto sperren',
    };
  return null;
}

function householdLine(household: string[] | undefined, en: boolean): string {
  if (!household?.length) return '';
  return en
    ? `These accounts can see and change your collection: ${household.join(', ')}.`
    : `Diese Konten sehen und ändern deine Sammlung: ${household.join(', ')}.`;
}

export async function sendAccountNoticeMail(
  k: MailContext,
  to: string,
  username: string,
  kind: AccountNotice,
  o: NoticeDetails & { lang?: string; household?: string[] } = {},
) {
  const theme = await mailTheme(k);
  const en = o.lang === 'en';
  const said = noticeSentence(kind, o, en);
  const subject = en
    ? 'BrickInventory Manager — Change to your account'
    : 'BrickInventory Manager — Änderung an deinem Konto';
  const household = householdLine(o.household, en);
  const note = en
    ? 'If this was not you, reset your password via “Forgot password”, check Menu → Account and Menu → Household — or ask the administrator.'
    : 'Warst du das nicht, setze dein Passwort über „Passwort vergessen“ zurück und prüfe Menü → Konto und Menü → Haushalt — oder wende dich an den Administrator.';
  const hello = en ? 'Hello' : 'Hallo';
  const link = noticeLink(o, en);
  const text = `${hello} ${username},\n\n${said}\n${link ? `\n${link.url}\n` : ''}${household ? `\n${household}\n` : ''}\n${note}\n\nBrickInventory Manager`;
  const html = `<p style="margin:0 0 8px">${hello} <strong>${esc(username)}</strong>,</p>
       <p style="margin:0 0 16px">${esc(said)}</p>${link ? emailBtn(link.url, link.button, theme) : ''}${household ? `<p style="margin:0 0 16px">${esc(household)}</p>` : ''}`;
  return sendMail(k, {
    to,
    subject,
    text,
    ...(link ? { link: link.url } : {}),
    html: emailTemplate(en ? 'Account changed' : 'Konto geändert', subject, `${html}${infoBox(note, theme)}`, theme),
  });
}

// In the account's language, like all mails.
export async function sendPasswordResetMail(k: MailContext, to: string, token: string, baseUrl: string, lang = 'de') {
  const theme = await mailTheme(k);
  const url = `${baseUrl}/reset-password#token=${token}`;
  const de = lang !== 'en';
  const L = de
    ? {
        subject: 'BrickInventory Manager — Passwort zurücksetzen',
        text: `Hallo,\n\nPasswort zurücksetzen:\n${url}\n\nGültig 1 Stunde.\n\nBrickInventory Manager`,
        title: 'Passwort zurücksetzen',
        preheader: 'Setze dein Passwort für BrickInventory Manager zurück.',
        greetHtml: `<p style="margin:0 0 8px">Hallo,</p>
       <p style="margin:0 0 20px">du hast eine Passwort-Rücksetzung angefordert. Klicke auf den Button um ein neues Passwort zu setzen.</p>`,
        btn: '🔑  Passwort zurücksetzen',
        box: 'Der Link ist <strong>1 Stunde</strong> gültig und kann nur einmal verwendet werden.',
        note: `Falls du keine Rücksetzung angefordert hast, kannst du diese E-Mail ignorieren.<br>
           Dein Passwort bleibt unverändert.`,
      }
    : {
        subject: 'BrickInventory Manager — Reset your password',
        text: `Hello,\n\nReset your password:\n${url}\n\nValid for 1 hour.\n\nBrickInventory Manager`,
        title: 'Reset password',
        preheader: 'Reset your BrickInventory Manager password.',
        greetHtml: `<p style="margin:0 0 8px">Hello,</p>
       <p style="margin:0 0 20px">you asked to reset your password. Click the button to choose a new one.</p>`,
        btn: '🔑  Reset password',
        box: 'The link is valid for <strong>1 hour</strong> and can only be used once.',
        note: `If you did not ask for a reset, you can safely ignore this email.<br>
           Your password stays unchanged.`,
      };
  return sendMail(k, {
    to,
    subject: L.subject,
    text: L.text,
    link: url,
    html: emailTemplate(
      L.title,
      L.preheader,
      `${L.greetHtml}
       ${emailBtn(url, L.btn, theme)}
       ${infoBox(L.box, theme)}
       ${DIVIDER}
       <p style="margin:0;font-size:13px;color:#6b7280">${L.note}</p>`,
      theme,
    ),
  });
}

/** A rejection while checking the server throws; sending itself reports how it went. */
export async function sendSmtpTest(k: MailContext, to: string) {
  const verify = await testSmtp(k);
  if ('code' in verify) failDomain('invalid', verify.code, 'vars' in verify ? verify.vars : undefined);
  return sendMail(k, {
    to,
    subject: 'BrickInventory Manager — SMTP Test',
    text: 'Diese E-Mail bestätigt, dass deine SMTP-Konfiguration korrekt funktioniert.',
    html: '<div style="font-family:Arial,sans-serif;padding:20px"><h2>✅ SMTP-Test erfolgreich</h2><p>Deine SMTP-Konfiguration funktioniert korrekt.</p></div>',
  });
}
