// Sending mail is a tool, not a route.

import type { MailContext } from './context';
import { esc, emailTemplate, emailBtn, infoBox, DIVIDER, mailTheme } from './template';
import { sendMail, testSmtp } from './transport';
import { failDomain } from '../infra/errorTexts';
import { mailTexts, type MailTexts } from './texts';
const setting = (k: MailContext, key: string) => k.settings.globalValue(key, '');

// Re-exported so callers and tests keep a single address.
export { MAIL_THEMES, mailTheme, emailTemplate } from './template';
export {
  reportSmtpLegacySetting,
  reportUnusableSender,
  linkForConsole,
  maskAddress,
  isSingleRecipient,
  sendMail,
  testSmtp,
} from './transport';
export * from './accountMails';
export * from './alertMail';
export * from './signInMail';
export * from './shareMail';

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
  return !!k.config.appBaseUrl && !!(await value('smtp_host')) && !!(await value('smtp_user'));
}

export type AccountNotice = keyof MailTexts['notice'];

/** No secrets; a link only for cancelling or releasing, sent to the account itself. `household` names the accounts that see
 * this collection: an intruder could have added themselves there. */
/** What "forgot password" ended besides the password. */
export type ResetSideEffects = {
  household: string[];
  invitations: number;
  address: string | null;
  /** Shares that were still active and were revoked with the other accesses. */
  shares?: number;
};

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
  loginApprovalToken?: string | undefined;
  /** "This wasn't me": locks the account (src/account/accountLock.ts). */
  lockToken?: string | undefined;
  address?: string | undefined;
};

/** What an administrator wants to change on another account, and from when (UTC, without the server's locale). */
function takeover(o: NoticeDetails, L: MailTexts): { what: string; until: string } {
  const what = (o.what ?? '')
    .split(', ')
    .map(a => L.takeoverWhat[a] ?? '')
    .join(L.and);
  return { what, until: o.until ? `${o.until.slice(0, 16).replace('T', ' ')} UTC` : '' };
}

/** The owner should see what an intruder might have created and what was removed. */
function sideEffectsSentence(g: ResetSideEffects | undefined, L: MailTexts): string {
  if (!g) return '';
  const parts: string[] = [];
  if (g.household.length) parts.push(L.sideEffects.household(g.household));
  if (g.address) parts.push(L.sideEffects.address(g.address));
  if (g.invitations) parts.push(L.sideEffects.invitations(g.invitations));
  if (g.shares) parts.push(L.sideEffects.shares(g.shares));
  return parts.length ? L.sideEffects.lead(parts.join('; ')) : '';
}

function noticeSentence(kind: AccountNotice, o: NoticeDetails, L: MailTexts): string {
  const u = takeover(o, L);
  return L.notice[kind]({
    actor: o.actor ?? '',
    account: o.account ?? '',
    passkey: o.passkey ?? '',
    what: u.what,
    until: u.until,
    address: o.address ?? '?',
    removed: sideEffectsSentence(o.resolved, L),
  });
}

/** Cancelling a takeover or releasing a blocked sign-in: only with a public base URL. */
function noticeLink(base: string | null, o: NoticeDetails, L: MailTexts): { url: string; button: string } | null {
  if (base && o.cancelToken)
    // German on purpose: page address (routes/pages.ts) in mails already sent
    return { url: `${base}/uebernahme-abbrechen#token=${o.cancelToken}`, button: L.noticeMail.cancelButton };
  if (base && o.loginApprovalToken)
    // German on purpose: page address (routes/pages.ts)
    return { url: `${base}/anmeldung-freigeben#token=${o.loginApprovalToken}`, button: L.noticeMail.releaseButton };
  if (base && o.lockToken) return { url: `${base}/konto-sperren#token=${o.lockToken}`, button: L.lockButton };
  return null;
}

export async function sendAccountNoticeMail(
  k: MailContext,
  to: string,
  username: string,
  kind: AccountNotice,
  o: NoticeDetails & { lang?: string; household?: string[] } = {},
) {
  const theme = await mailTheme(k);
  const L = mailTexts(o.lang);
  const said = noticeSentence(kind, o, L);
  const subject = L.noticeMail.subject;
  const household = o.household?.length ? L.noticeMail.household(o.household.join(', ')) : '';
  const note = L.noticeMail.note;
  const link = noticeLink(k.config.appBaseUrl, o, L);
  const text = `${L.hello} ${username},\n\n${said}\n${link ? `\n${link.url}\n` : ''}${household ? `\n${household}\n` : ''}\n${note}\n\n${L.signature}`;
  const html = `<p style="margin:0 0 8px">${L.hello} <strong>${esc(username)}</strong>,</p>
       <p style="margin:0 0 16px">${esc(said)}</p>${link ? emailBtn(link.url, link.button, theme) : ''}${household ? `<p style="margin:0 0 16px">${esc(household)}</p>` : ''}`;
  return sendMail(k, {
    to,
    subject,
    text,
    ...(link ? { link: link.url } : {}),
    html: emailTemplate(L.noticeMail.title, subject, `${html}${infoBox(note, theme)}`, theme, o.lang),
  });
}

// In the account's language, like all mails.
export async function sendPasswordResetMail(k: MailContext, to: string, token: string, baseUrl: string, lang = 'en') {
  const theme = await mailTheme(k);
  const url = `${baseUrl}/reset-password#token=${token}`;
  const L = mailTexts(lang).reset(url);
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
      lang,
    ),
  });
}

/** A rejection while checking the server throws; sending itself reports how it went. */
export async function sendSmtpTest(k: MailContext, to: string, lang = 'en') {
  const verify = await testSmtp(k);
  if ('code' in verify) failDomain('invalid', verify.code, 'vars' in verify ? verify.vars : undefined);
  const L = mailTexts(lang).smtpTest;
  const sent = await sendMail(k, { to, subject: L.subject, text: L.text, html: L.html });
  if (!sent.success && 'vars' in sent) failDomain('upstream', sent.code, sent.vars);
  if (!sent.success) failDomain('invalid', 'no_target_email');
  return sent;
}
