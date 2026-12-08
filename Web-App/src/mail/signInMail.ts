/** "New sign-in to your account": one mail per account and hour, all new devices since the last one. */
import type { MailContext } from './context';
import { esc, emailTemplate, emailBtn, infoBox, mailTheme } from './template';
import { sendMail } from './transport';

export type SignInEntry = { kind: 'session' | 'token'; label: string | null; at: Date };

/** UTC with the zone named: the jobs service does not know where the owner lives. */
const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;

function entryLine(e: SignInEntry, en: boolean): string {
  const kind = e.kind === 'token' ? 'App' : 'Browser';
  const label = e.label ? (en ? ` “${e.label}”` : ` „${e.label}“`) : '';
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
  const en = o.lang === 'en';
  const base = k.config.appBaseUrl;
  const lock = base && o.lockToken ? `${base}/konto-sperren#token=${o.lockToken}` : null;
  const lines = entries.map(e => entryLine(e, en));
  const L = en
    ? {
        subject: 'BrickInventory Manager — New sign-in to your account',
        title: 'New sign-in',
        hello: 'Hello',
        said: entries.length > 1 ? 'new devices signed in to your account:' : 'a new device signed in to your account:',
        note: 'If this was you, there is nothing to do. If not, lock the account with the button and then set a new password via “Forgot password”.',
        button: 'This wasn’t me – lock the account',
      }
    : {
        subject: 'BrickInventory Manager — Neue Anmeldung bei deinem Konto',
        title: 'Neue Anmeldung',
        hello: 'Hallo',
        said:
          entries.length > 1
            ? 'bei deinem Konto haben sich neue Geräte angemeldet:'
            : 'bei deinem Konto hat sich ein neues Gerät angemeldet:',
        note: 'Warst du das, musst du nichts tun. Sonst sperre das Konto über den Button und setze danach über „Passwort vergessen“ ein neues Passwort.',
        button: 'Das war ich nicht – Konto sperren',
      };
  const text = `${L.hello} ${username},\n\n${L.said}\n${lines.map(z => `- ${z}`).join('\n')}\n${lock ? `\n${L.button}:\n${lock}\n` : ''}\n${L.note}\n\nBrickInventory Manager`;
  const html = `<p style="margin:0 0 8px">${L.hello} <strong>${esc(username)}</strong>,</p>
       <p style="margin:0 0 8px">${esc(L.said)}</p>
       <ul style="margin:0 0 16px">${lines.map(z => `<li>${esc(z)}</li>`).join('')}</ul>`;
  return sendMail(k, {
    to,
    subject: L.subject,
    text,
    ...(lock ? { link: lock } : {}),
    html: emailTemplate(
      L.title,
      L.subject,
      `${html}${lock ? emailBtn(lock, L.button, theme) : ''}${infoBox(L.note, theme)}`,
      theme,
    ),
  });
}
