/** "New sign-in to your account": one mail per account and hour, all new devices since the last one. */
import type { MailContext } from './context';
import { esc, emailTemplate, emailBtn, infoBox, mailTheme } from './template';
import { sendMail } from './transport';
import { mailTexts, type MailTexts } from './texts';

export type SignInEntry = { kind: 'session' | 'token'; label: string | null; at: Date };

/** UTC with the zone named: the jobs service does not know where the owner lives. */
const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

function entryLine(e: SignInEntry, L: MailTexts): string {
  const kind = e.kind === 'token' ? 'App' : 'Browser';
  const label = e.label ? L.signIn.label(e.label) : '';
  return `${kind}${label} — ${utc(new Date(e.at))}`;
}

export async function sendSignInNoticeMail(
  k: MailContext,
  to: string,
  username: string,
  entries: SignInEntry[],
  o: { lang?: string; lockToken?: string | undefined } = {},
) {
  const theme = await mailTheme(k);
  const T = mailTexts(o.lang);
  const base = k.config.appBaseUrl;
  const lock = base && o.lockToken ? `${base}/konto-sperren#token=${o.lockToken}` : null;
  const lines = entries.map(e => entryLine(e, T));
  const L = { ...T.signIn, hello: T.hello, said: T.signIn.said(entries.length > 1), button: T.lockButton };
  const text = `${L.hello} ${username},\n\n${L.said}\n${lines.map(line => `- ${line}`).join('\n')}\n${lock ? `\n${L.button}:\n${lock}\n` : ''}\n${L.note}\n\nBrickInventory Manager`;
  const html = `<p style="margin:0 0 8px">${L.hello} <strong>${esc(username)}</strong>,</p>
       <p style="margin:0 0 8px">${esc(L.said)}</p>
       <ul style="margin:0 0 16px">${lines.map(line => `<li>${esc(line)}</li>`).join('')}</ul>`;
  return sendMail(k, {
    to,
    subject: L.subject,
    text,
    ...(lock ? { link: lock } : {}),
    html: emailTemplate(
      L.title,
      L.subject,
      `${html}${lock ? emailBtn(lock, L.button, theme, o.lang) : ''}${infoBox(L.note, theme)}`,
      theme,
      o.lang,
    ),
  });
}
