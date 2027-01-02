/** Mails of read-only shares (src/shares): the invitation with the link and the code for a new device.
 * Neither passes `link` to the sender: the console output must not carry the token or the code. */
import { asLanguage, type Language } from '../infra/errorTexts';
import type { MailContext } from './context';
import { esc, emailTemplate, emailBtn, infoBox, mailTheme } from './template';
import { sendMail } from './transport';
import { mailTexts } from './texts';

export type ShareMail = { to: string; inviteeName: string; ownerName: string; lang: string };

/** The last day in the mail's language, in UTC: the server's zone says nothing about the invitee's. */
const DAY_FORM: Record<Language, string> = { de: 'de-CH', en: 'en-GB', fr: 'fr-CH', it: 'it-CH' };
const day = (d: Date, lang: string) =>
  new Intl.DateTimeFormat(DAY_FORM[asLanguage(lang)], { dateStyle: 'long', timeZone: 'UTC' }).format(d);

export async function sendShareInviteMail(
  k: MailContext,
  m: ShareMail & { url: string; views: string[]; expiresAt: Date },
) {
  const theme = await mailTheme(k);
  const T = mailTexts(m.lang);
  const L = T.share.invite;
  const views = m.views.map(v => T.share.views[v] ?? v).join(', ');
  const said = L.said(m.ownerName, views, day(m.expiresAt, m.lang));
  const text = `${T.hello} ${m.inviteeName},\n\n${said}\n\n${m.url}\n\n${L.note}\n\n${T.signature}`;
  const html = `<p style="margin:0 0 8px">${T.hello} <strong>${esc(m.inviteeName)}</strong>,</p>
       <p style="margin:0 0 16px">${esc(said)}</p>${emailBtn(m.url, L.button, theme, m.lang)}`;
  return sendMail(k, {
    to: m.to,
    subject: L.subject(m.ownerName),
    text,
    html: emailTemplate(L.title, L.subject(m.ownerName), `${html}${infoBox(esc(L.note), theme)}`, theme, m.lang),
  });
}

export async function sendShareCodeMail(k: MailContext, m: ShareMail & { code: string }) {
  const theme = await mailTheme(k);
  const T = mailTexts(m.lang);
  const L = T.share.code;
  const said = L.said(m.ownerName);
  const text = `${T.hello} ${m.inviteeName},\n\n${said}\n\n${m.code}\n\n${L.note}\n\n${T.signature}`;
  const html = `<p style="margin:0 0 8px">${T.hello} <strong>${esc(m.inviteeName)}</strong>,</p>
       <p style="margin:0 0 8px">${esc(said)}</p>
       <p style="margin:0 0 16px;font-size:28px;font-weight:700;letter-spacing:4px;font-family:monospace">${esc(m.code)}</p>`;
  return sendMail(k, {
    to: m.to,
    subject: L.subject,
    text,
    html: emailTemplate(L.title, L.subject, `${html}${infoBox(esc(L.note), theme)}`, theme, m.lang),
  });
}
