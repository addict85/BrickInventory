/** The price alert mail: numbers and words in the recipient's language, rendered through the
 * shared template so it carries the theme. */
import type { MailContext } from './context';
import { baseUrl, hintWithoutBaseUrl } from '../infra/baseUrl';
import { esc, emailTemplate, emailBtn, infoBox, DIVIDER, mailTheme } from './template';

// Through emailTemplate() like the other mails, so it carries the theme.
export interface AlertMailData {
  username: string;
  /** The RECIPIENT's language, not the server's. */
  lang: string;
  setNumber: string;
  /** If missing, the mail shows the number. */
  setName?: string | null;
  condition: string;
  direction: 'below' | 'above';
  threshold: number;
  price: number;
  currency: string;
}

/** Market price and threshold side by side in large type — the only question of this mail.
 * A table instead of flex because of Outlook. */
function alertNumbers(theme: Awaited<ReturnType<typeof mailTheme>>, de: boolean, price: string, threshold: string) {
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin:0 0 20px;table-layout:fixed">
    <tr>
      <td width="44%" style="width:44%;background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;
                 padding:14px 16px;font-family:Arial,Helvetica,sans-serif">
        <div style="font-size:12px;color:#6b7280;margin-bottom:4px">${de ? 'Marktpreis' : 'Market price'}</div>
        <div style="font-size:22px;font-weight:700;color:${theme.primary}">${esc(price)}</div>
      </td>
      <td width="12%" style="width:12%;font-size:0;line-height:0">&nbsp;</td>
      <td width="44%" style="width:44%;background:${theme.bg};border:1px solid ${theme.border};border-radius:8px;
                 padding:14px 16px;font-family:Arial,Helvetica,sans-serif">
        <div style="font-size:12px;color:#6b7280;margin-bottom:4px">${de ? 'Deine Schwelle' : 'Your threshold'}</div>
        <div style="font-size:22px;font-weight:700;color:${theme.text}">${esc(threshold)}</div>
      </td>
    </tr>
  </table>`;
}

// Without APP_BASE_URL the mail says why the button is missing.
function alertWords(d: AlertMailData, de: boolean): { condition: string; direction: string } {
  const used = d.condition === 'U',
    below = d.direction === 'below';
  if (de) return { condition: used ? 'gebraucht' : 'neu', direction: below ? 'unter' : 'über' };
  return { condition: used ? 'used' : 'new', direction: below ? 'below' : 'above' };
}

/** The link is OPTIONAL: the price run has no request; without APP_BASE_URL
 * the mail goes out without a button instead of pointing at a guessed host. */
function alertUrl(setNumber: string): string {
  const base = baseUrl();
  if (!base)
    hintWithoutBaseUrl(
      'mailer',
      'die Preisalarm-Mail geht OHNE den Knopf „Set ansehen" hinaus. Der Preislauf hat keine Anfrage, aus der sich der Host ableiten liesse; ohne die Variable gaebe es nur einen geratenen Link.',
    );
  return base ? `${base}/?set=${encodeURIComponent(setNumber)}` : '';
}

export async function buildAlertMail(
  k: MailContext,
  d: AlertMailData,
): Promise<{ subject: string; text: string; html: string; link?: string }> {
  const theme = await mailTheme(k);
  const de = d.lang !== 'en';
  const money = (n: number) => `${d.currency} ${n.toFixed(2)}`;
  const { condition, direction } = alertWords(d, de);
  const title = d.setName || d.setNumber;
  const url = alertUrl(d.setNumber);

  const subject = de
    ? `Preisalarm: ${d.setNumber} liegt ${direction} ${money(d.threshold)}`
    : `Price alert: ${d.setNumber} is ${direction} ${money(d.threshold)}`;

  // The plain text goes along as text/plain; some clients show only that.
  const text = de
    ? `Hallo ${d.username},\n\n` +
      `der Marktpreis für ${d.setNumber} (${condition}) liegt bei ${money(d.price)} ` +
      `und damit ${direction} deiner Schwelle von ${money(d.threshold)}.\n\n` +
      `Diese Meldung kommt einmal je Übergang: Erst wenn der Preis wieder auf ` +
      `die andere Seite wechselt, kann sie erneut ausgelöst werden.\n`
    : `Hi ${d.username},\n\n` +
      `the market price for ${d.setNumber} (${condition}) is ${money(d.price)}, ` +
      `which is ${direction} your threshold of ${money(d.threshold)}.\n\n` +
      `You get this once per crossing: it can only trigger again after the ` +
      `price has moved back to the other side.\n`;

  const numbers = alertNumbers(theme, de, money(d.price), money(d.threshold));

  const intro = de
    ? `<p style="margin:0 0 8px">Hallo <strong>${esc(d.username)}</strong>,</p>
       <p style="margin:0 0 20px">der Marktpreis für <strong>${esc(title)}</strong>
          (${esc(d.setNumber)}, ${esc(condition)}) liegt <strong>${esc(direction)}</strong> deiner Schwelle.</p>`
    : `<p style="margin:0 0 8px">Hi <strong>${esc(d.username)}</strong>,</p>
       <p style="margin:0 0 20px">the market price for <strong>${esc(title)}</strong>
          (${esc(d.setNumber)}, ${esc(condition)}) is <strong>${esc(direction)}</strong> your threshold.</p>`;

  const notice = de
    ? 'Diese Meldung kommt <strong>einmal je Übergang</strong>. Erst wenn der Preis wieder auf die andere Seite wechselt, kann sie erneut ausgelöst werden.'
    : 'You get this <strong>once per crossing</strong>. It can only trigger again after the price has moved back to the other side.';

  return {
    subject,
    text,
    ...(url ? { link: url } : {}),
    html: emailTemplate(
      de ? 'Preisalarm' : 'Price alert',
      de
        ? `${d.setNumber} liegt ${direction} ${money(d.threshold)}.`
        : `${d.setNumber} is ${direction} ${money(d.threshold)}.`,
      `${intro}
       ${numbers}
       ${url ? emailBtn(url, de ? '🔔  Set ansehen' : '🔔  View set', theme) : ''}
       ${infoBox(notice, theme)}
       ${DIVIDER}
       <p style="margin:0;font-size:13px;color:#6b7280">
         ${
           de
             ? 'Du bekommst diese Mail, weil du für dieses Set einen Preisalarm gesetzt hast.'
             : 'You receive this email because you set a price alert for this set.'
         }
       </p>`,
      theme,
    ),
  };
}

/** First the connection, then a probe to `to`; subject and text belong to sending, not to the route. */
