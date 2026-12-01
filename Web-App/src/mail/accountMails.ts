/** Mails around signing up and the address: confirmation, address change, a repeated or
 * taken registration, a household link. Split from mailer.ts so each file stays one topic. */
import type { MailContext } from './context';
import { esc, emailTemplate, emailBtn, infoBox, DIVIDER, mailTheme } from './template';
import { sendMail } from './transport';
import { baseUrl } from '../infra/baseUrl';

/** No name: the address is unconfirmed, and both name and username are chosen by whoever
 * registers — a greeting built from them would carry foreign text into a server mail.
 * If several registrations name the address, `multiple` points to the confirmation page. */
export async function sendVerificationMail(
  k: MailContext,
  to: string,
  token: string,
  baseUrl: string,
  lang = 'de',
  kind: 'registrierung' | 'adresse' = 'registrierung',
  multiple = false,
) {
  // Load at send time: the theme may have changed between two mails.
  const theme = await mailTheme(k);
  const url = `${baseUrl}/verify#token=${token}`;
  const isAddressChange = kind === 'adresse';
  const L =
    lang === 'en'
      ? {
          subject: 'BrickInventory Manager — Confirm your email',
          text: `Hello,\n\nplease confirm your email address:\n${url}\n\nThe link is valid for 24 hours.\n\nBrickInventory Manager`,
          title: 'Confirm email',
          preheader: 'Please confirm your email address.',
          greetHtml: `<p style="margin:0 0 8px">Hello,</p>
       <p style="margin:0 0 20px">${
         isAddressChange
           ? 'this address is to become the new email address of a BrickInventory Manager account. It only takes effect once you confirm it.'
           : 'welcome to BrickInventory Manager! Please confirm your email address to activate your account.'
       }</p>`,
          btn: '✓  Confirm email',
          multiple:
            'Several sign-ups name this address. Before confirming, the page shows the username this link belongs to: confirm only if it is yours.',
          note: `<p style="margin:0;font-size:13px;color:#6b7280">
         The link is valid for <strong>24 hours</strong>.<br>
         ${isAddressChange ? 'If you did not request this, ignore this email; nothing changes.' : 'If you did not sign up, you can safely ignore this email.'}
       </p>`,
        }
      : {
          subject: 'BrickInventory Manager — E-Mail bestätigen',
          text: `Hallo,\n\nbitte bestätige deine E-Mail-Adresse:\n${url}\n\nDer Link ist 24 Stunden gültig.\n\nBrickInventory Manager`,
          title: 'E-Mail bestätigen',
          preheader: 'Bitte bestätige deine E-Mail-Adresse.',
          greetHtml: `<p style="margin:0 0 8px">Hallo,</p>
       <p style="margin:0 0 20px">${
         isAddressChange
           ? 'diese Adresse soll die neue E-Mail-Adresse eines Kontos bei BrickInventory Manager werden. Sie gilt erst, wenn du sie bestätigst.'
           : 'willkommen bei BrickInventory Manager! Bitte bestätige deine E-Mail-Adresse um dein Konto zu aktivieren.'
       }</p>`,
          btn: '✓  E-Mail bestätigen',
          multiple:
            'Mehrere Registrierungen nennen diese Adresse. Vor dem Bestätigen zeigt die Seite den Benutzernamen, zu dem dieser Link gehört: Bestätige nur, wenn es deiner ist.',
          note: `<p style="margin:0;font-size:13px;color:#6b7280">
         Der Link ist <strong>24 Stunden</strong> gültig.<br>
         ${isAddressChange ? 'Hast du das nicht veranlasst, ignoriere diese E-Mail; es ändert sich nichts.' : 'Falls du dich nicht registriert hast, kannst du diese E-Mail ignorieren.'}
       </p>`,
        };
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
       ${emailBtn(url, L.btn, theme)}
       ${DIVIDER}
       ${L.note}`,
      theme,
    ),
  });
}

export async function sendEmailChangedMail(
  k: MailContext,
  to: string,
  username: string,
  newAddress: string,
  lang = 'de',
  notMeUrl: string | null = null,
) {
  const theme = await mailTheme(k);
  const en = lang === 'en';
  const L = en
    ? {
        subject: 'BrickInventory Manager — New email address requested',
        title: 'Email address change requested',
        said: `a change of your account's email address to ${newAddress} was requested. It takes effect once it is confirmed there; until then this address stays.`,
        saidHtml: `a change of your account's email address to <strong>${esc(newAddress)}</strong> was requested. It takes effect once it is confirmed there; until then this address stays.`,
        button: 'This was not me',
        note: notMeUrl
          ? 'If this was not you, use the button: it takes the change back and signs out every device. Then change your password.'
          : 'If this was not you, sign in and change your password — or ask the administrator.',
        hello: 'Hello',
      }
    : {
        subject: 'BrickInventory Manager — Neue E-Mail-Adresse beantragt',
        title: 'Neue E-Mail-Adresse beantragt',
        said: `für dein Konto wurde die E-Mail-Adresse ${newAddress} beantragt. Sie gilt erst, wenn sie dort bestätigt ist; bis dahin bleibt diese Adresse eingetragen.`,
        saidHtml: `für dein Konto wurde die E-Mail-Adresse <strong>${esc(newAddress)}</strong> beantragt. Sie gilt erst, wenn sie dort bestätigt ist; bis dahin bleibt diese Adresse eingetragen.`,
        button: 'Das war ich nicht',
        note: notMeUrl
          ? 'Warst du das nicht, nimm die Änderung mit dem Knopf zurück: Er meldet auch alle Geräte ab. Ändere danach dein Passwort.'
          : 'Warst du das nicht, melde dich an und ändere dein Passwort — oder wende dich an den Administrator.',
        hello: 'Hallo',
      };
  const text = `${L.hello} ${username},\n\n${L.said}\n${notMeUrl ? `\n${L.button}: ${notMeUrl}\n` : ''}\n${L.note}\n\nBrickInventory Manager`;
  const html = `<p style="margin:0 0 8px">${L.hello} <strong>${esc(username)}</strong>,</p>
       <p style="margin:0 0 16px">${L.saidHtml}</p>${notMeUrl ? emailBtn(notMeUrl, L.button, theme) : ''}`;
  return sendMail(k, {
    to,
    subject: L.subject,
    text,
    ...(notMeUrl ? { link: notMeUrl } : {}),
    html: emailTemplate(L.title, L.subject, `${html}${infoBox(L.note, theme)}`, theme),
  });
}

/** Registration answers a taken address like a new one; this is how its owner finds out. */
export async function sendRegistrationAttemptMail(
  k: MailContext,
  to: string,
  lang = 'de',
  reason: 'registrierung' | 'adresse' = 'registrierung',
) {
  const theme = await mailTheme(k);
  const L =
    reason === 'adresse'
      ? lang === 'en'
        ? {
            subject: 'BrickInventory Manager — Your email address in another account',
            title: 'Email address entered elsewhere',
            text: `Hello,\n\nsomeone tried to change the email address of another account to yours. Your account keeps it; nothing was changed.\n\nBrickInventory Manager`,
            html: `<p style="margin:0 0 8px">Hello,</p>
       <p style="margin:0 0 16px">someone tried to change the email address of another account to yours. Your account keeps it; nothing was changed.</p>`,
            note: 'You do not need to do anything.',
          }
        : {
            subject: 'BrickInventory Manager — Deine E-Mail-Adresse in einem anderen Konto',
            title: 'Adresse anderswo eingetragen',
            text: `Hallo,\n\njemand hat versucht, die E-Mail-Adresse eines anderen Kontos auf deine zu ändern. Dein Konto behält sie; geändert wurde nichts.\n\nBrickInventory Manager`,
            html: `<p style="margin:0 0 8px">Hallo,</p>
       <p style="margin:0 0 16px">jemand hat versucht, die E-Mail-Adresse eines anderen Kontos auf deine zu ändern. Dein Konto behält sie; geändert wurde nichts.</p>`,
            note: 'Du musst nichts tun.',
          }
      : lang === 'en'
        ? {
            subject: 'BrickInventory Manager — Registration with your email address',
            title: 'Registration attempt',
            text: `Hello,\n\nsomeone tried to register a new account with your email address. You already have an account; nothing was changed.\n\nIf you forgot your password, use “Forgot password” on the sign-in page.\n\nBrickInventory Manager`,
            html: `<p style="margin:0 0 8px">Hello,</p>
       <p style="margin:0 0 16px">someone tried to register a new account with your email address. You already have an account; nothing was changed.</p>`,
            note: 'If you forgot your password, use “Forgot password” on the sign-in page.',
          }
        : {
            subject: 'BrickInventory Manager — Registrierung mit deiner E-Mail-Adresse',
            title: 'Registrierungsversuch',
            text: `Hallo,\n\njemand hat versucht, mit deiner E-Mail-Adresse ein neues Konto anzulegen. Du hast schon eines; geändert wurde nichts.\n\nHast du dein Passwort vergessen, nutze „Passwort vergessen“ auf der Anmeldeseite.\n\nBrickInventory Manager`,
            html: `<p style="margin:0 0 8px">Hallo,</p>
       <p style="margin:0 0 16px">jemand hat versucht, mit deiner E-Mail-Adresse ein neues Konto anzulegen. Du hast schon eines; geändert wurde nichts.</p>`,
            note: 'Hast du dein Passwort vergessen, nutze „Passwort vergessen“ auf der Anmeldeseite.',
          };
  return sendMail(k, {
    to,
    subject: L.subject,
    text: L.text,
    html: emailTemplate(L.title, L.subject, `${L.html}${infoBox(L.note, theme)}`, theme),
  });
}

/** Registration answers a taken name like a success; only the given address learns
 * that it already exists. Without the name itself: whoever registers chooses it,
 * and the address is unconfirmed. */
export async function sendUsernameTakenMail(k: MailContext, to: string, lang = 'de', base = '') {
  const theme = await mailTheme(k);
  const L =
    lang === 'en'
      ? {
          subject: 'BrickInventory Manager — Username already taken',
          title: 'Username taken',
          text: `Hello,

someone tried to register an account with this email address under a username that already exists; no account was created.

If this was you, register again with a different username: ${base}

BrickInventory Manager`,
          html: `<p style="margin:0 0 16px">someone tried to register an account with this email address under a username that already exists; no account was created.</p>`,
          note: 'If this was you, register again with a different username.',
        }
      : {
          subject: 'BrickInventory Manager — Benutzername schon vergeben',
          title: 'Benutzername vergeben',
          text: `Hallo,

mit dieser E-Mail-Adresse wollte jemand ein Konto unter einem Benutzernamen anlegen, den es schon gibt; angelegt wurde nichts.

Warst du das, registriere dich mit einem anderen Benutzernamen: ${base}

BrickInventory Manager`,
          html: `<p style="margin:0 0 16px">mit dieser E-Mail-Adresse wollte jemand ein Konto unter einem Benutzernamen anlegen, den es schon gibt; angelegt wurde nichts.</p>`,
          note: 'Warst du das, registriere dich mit einem anderen Benutzernamen.',
        };
  return sendMail(k, {
    to,
    subject: L.subject,
    text: L.text,
    ...(base ? { link: base } : {}),
    html: emailTemplate(L.title, L.subject, `${L.html}${infoBox(L.note, theme)}`, theme),
  });
}

/** The main account reads the collection afterwards; someone who only captured a
 * session must not be able to set this up unnoticed. */
export async function sendHouseholdLinkedMail(
  k: MailContext,
  to: string,
  username: string,
  mainAccount: string,
  lang = 'de',
  lockToken?: string,
) {
  const theme = await mailTheme(k);
  const base = baseUrl();
  const lock = base && lockToken ? `${base}/konto-sperren#token=${lockToken}` : null;
  const L =
    lang === 'en'
      ? {
          subject: 'BrickInventory Manager — Your account joined a household',
          title: 'Household linked',
          text: `Hello ${username},\n\nyour account is now a sub-account of ${mainAccount}. That account can see and change your collection.\n\nIf this was not you, sign in, change your password and leave the household under Menu → Household — or ask the administrator.\n\nBrickInventory Manager`,
          html: `<p style="margin:0 0 8px">Hello <strong>${esc(username)}</strong>,</p>
       <p style="margin:0 0 16px">your account is now a sub-account of <strong>${esc(mainAccount)}</strong>. That account can see and change your collection.</p>`,
          note: 'If this was not you, sign in, change your password and leave the household under Menu → Household — or ask the administrator.',
        }
      : {
          subject: 'BrickInventory Manager — Dein Konto ist einem Haushalt beigetreten',
          title: 'Haushalt verknüpft',
          text: `Hallo ${username},\n\ndein Konto ist jetzt Unterkonto von ${mainAccount}. Dieses Konto sieht und ändert deine Sammlung.\n\nWarst du das nicht, melde dich an, ändere dein Passwort und verlasse den Haushalt unter Menü → Haushalt — oder wende dich an den Administrator.\n\nBrickInventory Manager`,
          html: `<p style="margin:0 0 8px">Hallo <strong>${esc(username)}</strong>,</p>
       <p style="margin:0 0 16px">dein Konto ist jetzt Unterkonto von <strong>${esc(mainAccount)}</strong>. Dieses Konto sieht und ändert deine Sammlung.</p>`,
          note: 'Warst du das nicht, melde dich an, ändere dein Passwort und verlasse den Haushalt unter Menü → Haushalt — oder wende dich an den Administrator.',
        };
  // The link goes in the text after the first paragraph, before the advice.
  const button = lang === 'en' ? 'This wasn’t me – lock the account' : 'Das war ich nicht – Konto sperren';
  const paragraphs = L.text.split('\n\n');
  if (lock) paragraphs.splice(2, 0, `${button}:\n${lock}`);
  return sendMail(k, {
    to,
    subject: L.subject,
    text: paragraphs.join('\n\n'),
    ...(lock ? { link: lock } : {}),
    html: emailTemplate(
      L.title,
      L.subject,
      `${L.html}${lock ? emailBtn(lock, button, theme) : ''}${infoBox(L.note, theme)}`,
      theme,
    ),
  });
}
