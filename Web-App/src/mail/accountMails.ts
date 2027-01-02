/** Mails around signing up and the address: confirmation, address change, a repeated or
 * taken registration, a household link. Split from mailer.ts so each file stays one topic. */
import type { MailContext } from './context';
import { esc, emailTemplate, emailBtn, infoBox, DIVIDER, mailTheme } from './template';
import { sendMail } from './transport';
import { mailTexts } from './texts';

/** No name: the address is unconfirmed, and both name and username are chosen by whoever
 * registers — a greeting built from them would carry foreign text into a server mail.
 * If several registrations name the address, `multiple` points to the confirmation page. */
export async function sendVerificationMail(
  k: MailContext,
  to: string,
  token: string,
  baseUrl: string,
  lang = 'en',
  kind: 'registration' | 'address' = 'registration',
  multiple = false,
) {
  // Load at send time: the theme may have changed between two mails.
  const theme = await mailTheme(k);
  const url = `${baseUrl}/verify#token=${token}`;
  const isAddressChange = kind === 'address';
  const L = mailTexts(lang).verification(url, isAddressChange);
  const notice = multiple && !isAddressChange;
  return sendMail(k, {
    to,
    subject: L.subject,
    text: notice ? L.text.replace('\n\n', `\n\n${L.multiple}\n\n`) : L.text,
    link: url,
    html: emailTemplate(
      L.title,
      L.preheader,
      `${L.greetHtml}
       ${notice ? `<p style="margin:0 0 20px"><strong>${L.multiple}</strong></p>` : ''}
       ${emailBtn(url, L.btn, theme, lang)}
       ${DIVIDER}
       ${L.note}`,
      theme,
      lang,
    ),
  });
}

export async function sendEmailChangedMail(
  k: MailContext,
  to: string,
  username: string,
  newAddress: string,
  lang = 'en',
  notMeUrl: string | null = null,
) {
  const theme = await mailTheme(k);
  const T = mailTexts(lang);
  const L = { ...T.emailChanged(newAddress, esc(newAddress), !!notMeUrl), hello: T.hello };
  const text = `${L.hello} ${username},\n\n${L.said}\n${notMeUrl ? `\n${L.button}: ${notMeUrl}\n` : ''}\n${L.note}\n\nBrickInventory Manager`;
  const html = `<p style="margin:0 0 8px">${L.hello} <strong>${esc(username)}</strong>,</p>
       <p style="margin:0 0 16px">${L.saidHtml}</p>${notMeUrl ? emailBtn(notMeUrl, L.button, theme, lang) : ''}`;
  return sendMail(k, {
    to,
    subject: L.subject,
    text,
    ...(notMeUrl ? { link: notMeUrl } : {}),
    html: emailTemplate(L.title, L.subject, `${html}${infoBox(L.note, theme)}`, theme, lang),
  });
}

/** Registration answers a taken address like a new one; this is how its owner finds out. */
export async function sendRegistrationAttemptMail(
  k: MailContext,
  to: string,
  lang = 'en',
  reason: 'registration' | 'address' = 'registration',
) {
  const theme = await mailTheme(k);
  const T = mailTexts(lang);
  const R = T.registrationAttempt[reason];
  const L = {
    ...R,
    text: `${T.hello},\n\n${R.said}\n\n${R.noteInText ? `${R.note}\n\n` : ''}${T.signature}`,
    html: `<p style="margin:0 0 8px">${T.hello},</p>
       <p style="margin:0 0 16px">${R.said}</p>`,
  };
  return sendMail(k, {
    to,
    subject: L.subject,
    text: L.text,
    html: emailTemplate(L.title, L.subject, `${L.html}${infoBox(L.note, theme)}`, theme, lang),
  });
}

/** Registration answers a taken name like a success; only the given address learns
 * that it already exists. Without the name itself: whoever registers chooses it,
 * and the address is unconfirmed. */
export async function sendUsernameTakenMail(k: MailContext, to: string, lang = 'en', base = '') {
  const theme = await mailTheme(k);
  const T = mailTexts(lang);
  const U = T.usernameTaken;
  const L = {
    ...U,
    text: `${T.hello},\n\n${U.said}\n\n${U.retry(base)}\n\n${T.signature}`,
    html: `<p style="margin:0 0 16px">${U.said}</p>`,
  };
  return sendMail(k, {
    to,
    subject: L.subject,
    text: L.text,
    ...(base ? { link: base } : {}),
    html: emailTemplate(L.title, L.subject, `${L.html}${infoBox(L.note, theme)}`, theme, lang),
  });
}

/** The main account reads the collection afterwards; someone who only captured a
 * session must not be able to set this up unnoticed. */
export async function sendHouseholdLinkedMail(
  k: MailContext,
  to: string,
  username: string,
  mainAccount: string,
  lang = 'en',
  lockToken?: string,
) {
  const theme = await mailTheme(k);
  const base = k.config.appBaseUrl;
  const lock = base && lockToken ? `${base}/konto-sperren#token=${lockToken}` : null;
  const T = mailTexts(lang);
  const H = T.householdLinked;
  const L = {
    ...H,
    text: `${T.hello} ${username},\n\n${H.said(mainAccount)}\n\n${H.note}\n\n${T.signature}`,
    html: `<p style="margin:0 0 8px">${T.hello} <strong>${esc(username)}</strong>,</p>
       <p style="margin:0 0 16px">${H.said(`<strong>${esc(mainAccount)}</strong>`)}</p>`,
  };
  // The way back for whoever joined on purpose: the household page with "Unlink".
  const household = base ? `${base}/#/household` : null;
  // The links go in the text after the first paragraph, before the advice.
  const button = T.lockButton;
  const paragraphs = L.text.split('\n\n');
  if (lock) paragraphs.splice(2, 0, `${button}:\n${lock}`);
  if (household) paragraphs.splice(2, 0, `${H.leave}:\n${household}`);
  return sendMail(k, {
    to,
    subject: L.subject,
    text: paragraphs.join('\n\n'),
    ...(lock ? { link: lock } : {}),
    html: emailTemplate(
      L.title,
      L.subject,
      `${L.html}${household ? `<p style="margin:0 0 16px"><a href="${esc(household)}">${esc(H.leave)}</a></p>` : ''}${lock ? emailBtn(lock, button, theme, lang) : ''}${infoBox(L.note, theme)}`,
      theme,
      lang,
    ),
  });
}
